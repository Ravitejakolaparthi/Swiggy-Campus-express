import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import app from "../dist/server/index.js";
test("Shared campus lunch workflow", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "campus-e2e-"));
  const file = join(folder, "workflow.sqlite");
  const postgres = process.env.TEST_ENGINE === "pg";
  let engine;
  async function reopen() {
    if (postgres) {
      const { PGlite } = await import("@electric-sql/pglite");
      engine = new PGlite(file);
      await engine.exec(
        (await import("../scripts/postgres.mjs")).migration +
          " SET search_path TO campus,pg_catalog;",
      );
    } else {
      engine = new DatabaseSync(file);
      engine.exec("PRAGMA foreign_keys=ON");
    }
  }
  await reopen();
  if (!postgres) engine.exec(readFileSync("drizzle/0000_campus.sql", "utf8"));
  const DB = postgres
    ? (await import("../scripts/postgres.mjs")).adapter(
        (s, a) => engine.query(s, a),
        (fn) => engine.transaction((tx) => fn((s, a) => tx.query(s, a))),
      )
    : local();
  function local() {
    function prepare(s, a = []) {
      return {
        bind(...v) {
          return prepare(s, v);
        },
        async first() {
          return engine.prepare(s).get(...a);
        },
        async all() {
          return { results: engine.prepare(s).all(...a) };
        },
        run() {
          return engine.prepare(s).run(...a);
        },
      };
    }
    const DB = {
      prepare,
      async batch(q) {
        engine.exec("BEGIN IMMEDIATE");
        try {
          q.forEach((x) => x.run());
          engine.exec("COMMIT");
        } catch (e) {
          engine.exec("ROLLBACK");
          throw e;
        }
      },
    };
    return DB;
  }
  const users = {};
  const defaultClock = "2026-12-15T06:00:00.000Z"; // 11:30 AM IST (pre-cutoff for early/lunch/late/evening)
  async function call(path, role, body, clockIso = defaultClock) {
    const headers = {
      "content-type": "application/json",
      cookie: users[role] || "",
    };
    const response = await app.fetch(
      new Request("http://campus.test/api/" + path, {
        method: body ? "POST" : "GET",
        headers,
        body: body ? JSON.stringify(body) : undefined,
      }),
      { DB, CLOCK: clockIso },
    );
    const data = await response.json();
    return {
      data,
      status: response.status,
      cookie: response.headers.get("Set-Cookie")?.split(";")[0],
    };
  }
  async function ok(path, role, body, clockIso) {
    const r = await call(path, role, body, clockIso);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  }
  async function prepareAndPack(role, orderId, clockIso) {
    const ov = await ok("canteen/overview", role, null, clockIso);
    const ord = ov.orders.find((o) => o.id === orderId);
    assert.ok(ord, "Order found in canteen overview");
    for (const l of ord.lines) {
      await ok(
        "canteen/dish-step",
        role,
        {
          menuId: l.menu_id,
          slot: ord.slot_id,
          date: ord.service_date,
          action: "prepare",
          orders: [ord.id],
        },
        clockIso,
      );
    }
    return await ok(
      "canteen/pack-packet",
      role,
      { order: ord.id, packAll: true },
      clockIso,
    );
  }
  t.after(async () => {
    await engine.close();
    rmSync(folder, { recursive: true, force: true });
  });
  for (const role of [
    "student",
    "canteen",
    "delivery",
    "admin",
    "outside-a",
    "outside-b",
    "court",
  ])
    await t.test("Login as " + role, async () => {
      const r = await call("login", null, {
        email: role + "@campus.demo",
        password: "Campus2026!",
      });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      users[role] = r.cookie;
      assert.equal((await ok("session", role)).user.id, role);
    });
  const cat = await ok("catalog");
  await t.test(
    "Assistant keeps refinements separate from topic changes",
    async () => {
      const ask = (message, context = [], previousItems = []) =>
        ok("student/assistant", "student", { message, context, previousItems });
      for (const text of [
        "hey",
        "???",
        "asdkjf",
        "recommend something",
        "how much is it",
        "what is the weather?",
      ]) {
        const a = await ask(text);
        assert.equal(a.items.length, 0, text);
        assert.ok(a.message.length > 10);
      }
      assert.match(
        (await ask("How can I cancel my order?")).message,
        /Cancel order/,
      );
      const first = await ask("vegetarian lunch under ₹180", [
        "where is my order?",
      ]);
      assert.ok(first.items.length);
      const ids = first.items.map((m) => m.id);
      const second = await ask(
        "make it for two",
        ["vegetarian lunch under ₹180"],
        ids,
      );
      assert.equal(second.quantity, 2);
      assert.ok(
        second.items.length &&
          second.items.every((m) => m.veg && m.price * 2 <= 180),
      );
      const extra = await ask(
        "what else?",
        ["vegetarian lunch under ₹180"],
        ids,
      );
      assert.ok(extra.items.every((m) => !ids.includes(m.id) && m.veg));
      assert.ok(
        (
          await ask("which is cheapest?", ["vegetarian lunch under ₹180"], ids)
        ).message.includes("₹"),
      );
      const bakery = await ask("Show cakes and puffs from Bakery");
      assert.ok(
        bakery.items.some((m) => /Puff/.test(m.name)) &&
          bakery.items.some((m) => /Cake/.test(m.name)),
      );
      const changed = await ask("chicken biryani", ["Show Bakery items"]);
      assert.ok(
        changed.items.length &&
          changed.items.every((m) => /Chicken Biryani/i.test(m.name)),
      );
      assert.match((await ask("my balance", ["show me rice"])).message, /₹/);
      assert.equal((await ask("reset")).reset, true);
    },
  );
  await t.test(
    "Gemini request stays scoped and invalid responses fall back locally",
    async (t) => {
      const model = async (
        message = "I would like a vegetarian lunch under ₹100",
      ) => {
        const response = await app.fetch(
          new Request("http://campus.test/api/student/assistant", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              cookie: users.student,
            },
            body: JSON.stringify({ message }),
          }),
          { DB, GEMINI_API_KEY: "mock-key" },
        );
        return response.json();
      };
      let body;
      const mocked = t.mock.method(globalThis, "fetch", async (url, init) => {
        body = JSON.parse(init.body);
        assert.match(url, /generativelanguage/);
        return Response.json({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    function: {
                      name: "handle_campus_request",
                      arguments: JSON.stringify({
                        topic: "menu",
                        veg: "nonveg",
                        budget: 1000,
                        reply: "Fake price",
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      });
      const absent = await model("is lemon tea there?");
      assert.match(absent.message, /^No, lemon tea/);
      assert.equal(absent.items.length, 0);
      assert.match(
        (await model("is masala tea there?")).message,
        /^Yes, Masala Tea is ₹15/,
      );
      assert.match(
        (await model("how much is masala tea?")).message,
        /^Masala Tea is ₹15/,
      );
      assert.match(
        (await model("do you have lemon tea?")).message,
        /^No, lemon tea/,
      );
      assert.equal(mocked.mock.callCount(), 0);
      const a = await model();
      assert.match(a.mode, /Gemini/);
      assert.ok(
        a.items.length && a.items.every((m) => m.veg && m.price <= 100),
      );
      assert.ok(!a.message.includes("Fake price"));
      assert.ok(!JSON.stringify(body).includes("student@campus.demo"));
      mocked.mock.mockImplementation(
        async () => new Response("", { status: 429 }),
      );
      assert.match((await model()).mode, /fallback/);
      mocked.mock.restore();
    },
  );
  const late = cat.slots.find((x) => x.id === "late");
  const form = {
    items: [
      { id: "rice", qty: 2 },
      { id: "meals", qty: 1 },
    ],
    college: "aditya",
    building: "ratan-tata",
    point: "ratan-tata-p",
    slot: "late",
    date: late.date,
    total: 235,
    confirmed: true,
    requestKey: randomUUID(),
  };
  const view = (r) => ok(r + "/overview", r);
  let order, secret, batch;
  await t.test(
    "All 20 independent seed orders aggregate by dish and building",
    async () => {
      const k = await view("canteen");
      assert.equal(k.orders.filter((x) => x.status === 0).length, 20);
      assert.deepEqual(
        Object.fromEntries(k.dishes.map((x) => [x.name, x.quantity])),
        { "Veg Meals": 8, "Fried Rice": 6, Noodles: 6 },
      );
      assert.deepEqual(k.dishes.find((x) => x.id === "rice").buildings, {
        "Cotton Bhavan": 3,
        "K. L. Rao Bhavan": 2,
        "Bill Gates Bhavan": 1,
      });
      assert(k.forecasts.length > 0);
      assert(!k.forecasts.some((f) => "quantity" in f));
    },
  );
  await t.test(
    "Menu search and grounded assistant respect budget, quantity and diet",
    async () => {
      assert(cat.menu.filter((m) => m.price < 100).length >= 4);
      const a = await ok("student/assistant", "student", {
        message:
          "Suggest vegetarian lunch for two under ₹160 near K. L. Rao Bhavan",
      });
      assert(a.items.length);
      assert(a.items.every((m) => m.veg && m.price * 2 <= 160 && m.stock >= 2));
      assert.equal(a.building, "kl-rao");
      assert.equal(a.quantity, 2);
      const beforeClaim = await view("student");
      assert.equal(beforeClaim.pass.balance, 0);
      assert.equal(beforeClaim.firstPassClaimed, false);
      const claim = await ok("student/pass", "student", { mode: "first" });
      assert.equal(claim.paid, 1000);
      assert.equal(claim.credited, 1200);
      assert.equal(claim.bonus, 200);
      const afterClaim = await view("student");
      assert.equal(afterClaim.firstPassClaimed, true);
      assert.equal(afterClaim.pass.balance, 1200);
      assert.equal(
        (await call("student/pass", "student", { mode: "first" })).status,
        409,
      );
    },
  );
  await t.test(
    "Explicit payment and current price required; insufficient balance rolls back",
    async () => {
      for (const bad of [
        { confirmed: false },
        { total: 1 },
        { items: [{ id: "rice", qty: 20 }], total: 1500 },
      ])
        assert(
          (await call("student/checkout", "student", { ...form, ...bad }))
            .status >= 400,
        );
      assert.equal((await view("student")).pass.balance, 1200);
    },
  );
  await t.test(
    "Checkout atomically reserves stock, debits pass and deduplicates retries",
    async () => {
      const placed = await Promise.all([
        ok("student/checkout", "student", form),
        ok("student/checkout", "student", form),
      ]);
      order = placed[0].id;
      assert.equal(order, placed[1].id);
      const s = await view("student");
      assert.equal(s.pass.balance, 965);
      assert.equal(s.orders.length, 1);
      assert.equal(s.orders[0].packets.length, 3);
      assert.equal(s.ledger.filter((l) => l.order_id === order).length, 1);
      secret = s.orders[0].secret;
      batch = s.orders[0].batch_id;
      assert.equal(
        (await ok("catalog")).menu.find((m) => m.id === "rice").stock,
        cat.menu.find((m) => m.id === "rice").stock - 2,
      );
    },
  );
  await t.test(
    "Kitchen, delivery and admin reflect the new student order",
    async () => {
      assert.equal(
        (await view("canteen")).dishes.find((d) => d.id === "rice").quantity,
        8,
      );
      assert.equal(
        (await view("delivery")).batches.find((b) => b.id === batch).packets,
        3,
      );
      const a = await view("admin");
      assert.equal(
        a.buildings.find((b) => b.building === "Ratan Tata Bhavan").orders,
        1,
      );
      assert(!JSON.stringify(a).includes(order));
      assert(!JSON.stringify(a).includes(secret));
    },
  );
  await t.test(
    "Cancellation refunds, restores inventory and updates group totals",
    async () => {
      const x = await ok("student/checkout", "student", {
        ...form,
        items: [{ id: "rice", qty: 1 }],
        total: 75,
        requestKey: randomUUID(),
      });
      await ok("student/cancel", "student", { order: x.id });
      assert.equal((await view("student")).pass.balance, 965);
      assert.equal(
        (await view("canteen")).dishes.find((d) => d.id === "rice").quantity,
        8,
      );
      const repeat = await ok("student/cancel", "student", { order: x.id });
      assert.equal(repeat.alreadyCancelled, true);
      assert.equal(repeat.status, -1);
      assert.equal((await view("student")).pass.balance, 965);
      assert.equal(
        (await view("canteen")).dishes.find((d) => d.id === "rice").quantity,
        8,
      );
    },
  );
  await t.test("RBAC and student ownership enforced", async () => {
    assert.equal((await call("admin/overview", "student")).status, 403);
    assert.equal((await call("student/overview", "admin")).status, 403);
    assert.equal((await call("canteen/overview", null)).status, 401);
    assert(
      (await call("canteen/step", "outside-a", { order, from: 0 })).status >=
        400,
    );
  });
  await t.test(
    "Kitchen progression is persisted; early departure and reused packets rejected",
    async () => {
      await prepareAndPack("canteen", order);
      assert.equal(
        (await view("student")).orders.find((o) => o.id === order).status,
        2,
      );
      const b = (await view("delivery")).batches.find((b) => b.id === batch);
      assert(!JSON.stringify(b).includes(secret));
      for (const [i, p] of b.orders[0].packets.entries()) {
        if (i === 1)
          assert(
            (await call("delivery/route", "delivery", { batch, from: 3 }))
              .status >= 400,
          );
        await ok("delivery/packet", "delivery", { order, code: p.code });
        assert(
          (await call("delivery/packet", "delivery", { order, code: p.code }))
            .status >= 400,
        );
      }
    },
  );
  await t.test(
    "Route arrival, ready notification and one-time QR handover",
    async () => {
      for (const from of [3, 4, 5]) {
        await ok("delivery/route", "delivery", { batch, from });
        assert.equal(
          (await view("student")).orders.find((o) => o.id === order).status,
          from + 1,
        );
      }
      assert(
        (await view("student")).notifications.some((n) => n.order_id === order),
      );
      assert(
        (await call("delivery/handoff", "delivery", { order, code: "wrong" }))
          .status >= 400,
      );
      await ok("delivery/handoff", "delivery", {
        order,
        code: order + "/" + secret,
      });
      assert(
        (await call("delivery/handoff", "delivery", { order, code: secret }))
          .status >= 400,
      );
      assert.equal((await view("admin")).completed, 1);
    },
  );
  await t.test(
    "Persisted order, pass and session survive database reopen",
    async () => {
      await engine.close();
      await reopen();
      const s = await view("student");
      assert.equal(s.pass.balance, 965);
      assert.equal(s.orders.find((o) => o.id === order).status, 7);
      assert.equal(s.orders.find((o) => o.id === order).events.length, 8);
    },
  );
  await t.test(
    "Stock toggle, menu CRUD, support and outside handover",
    async () => {
      const data = {
        name: "Trial snack",
        category: "Snacks",
        veg: true,
        price: 20,
        stock: 1,
        prep: 3,
        enabled: true,
        slots: ["late"],
        image: "/images/sandwich.jpg",
      };
      await ok("canteen/menu", "outside-a", data);
      let menu = (await ok("catalog")).menu;
      const item = menu.find((m) => m.name === data.name);
      await ok("canteen/menu", "outside-a", {
        ...data,
        id: item.id,
        price: 25,
      });
      const x = await ok("student/checkout", "student", {
        ...form,
        requestKey: randomUUID(),
        point: "kl-rao-p",
        building: "kl-rao",
        items: [{ id: item.id, qty: 1 }],
        total: 25,
      });
      assert.equal(
        (await ok("catalog")).menu.find((m) => m.id === item.id).stock,
        0,
      );
      await ok("canteen/menu", "outside-a", { action: "delete", id: item.id });
      assert(!(await ok("catalog")).menu.some((m) => m.id === item.id));
      await prepareAndPack("outside-a", x.id);
      const o = (await view("student")).orders.find((o) => o.id === x.id);
      assert(
        (
          await call("delivery/packet", "delivery", {
            order: x.id,
            code: o.packets[0].code,
          })
        ).status >= 400,
      );
      await ok("delivery/packet", "delivery", {
        order: x.id,
        code: o.packets[0].code,
        fromPartner: "Gate visitor A",
      });
      await ok("student/support", "student", {
        order,
        message: "Missing cutlery",
      });
      assert.equal((await view("admin")).issues, 1);
    },
  );
  await t.test(
    "Capacity and deadline checks leave wallet, order and stock untouched",
    async () => {
      const before = await view("student"),
        stock = (await ok("catalog")).menu.find((m) => m.id === "rice").stock;
      for (const [table, id] of [
        ["points", "ratan-tata-p"],
        ["vendors", "main"],
      ]) {
        const old = (
          await DB.prepare("SELECT capacity FROM " + table + " WHERE id=?")
            .bind(id)
            .first()
        ).capacity;
        try {
          await DB.prepare("UPDATE " + table + " SET capacity=1 WHERE id=?")
            .bind(id)
            .run();
          assert.equal(
            (
              await call("student/checkout", "student", {
                ...form,
                requestKey: randomUUID(),
              })
            ).status,
            409,
          );
        } finally {
          await DB.prepare("UPDATE " + table + " SET capacity=? WHERE id=?")
            .bind(old, id)
            .run();
        }
      }
      assert.equal(
        (
          await call("student/checkout", "student", {
            ...form,
            date: "2001-01-01",
            requestKey: randomUUID(),
          })
        ).status,
        400,
      );
      assert.equal((await view("student")).orders.length, before.orders.length);
      assert.equal((await view("student")).pass.balance, before.pass.balance);
      assert.equal(
        (await ok("catalog")).menu.find((m) => m.id === "rice").stock,
        stock,
      );
    },
  );
  await t.test(
    "Safe order modification via replaceOrder updates order/stock/pass atomically and preserves original on failure",
    async () => {
      const before = (await view("student")).pass.balance;
      const x = await ok("student/checkout", "student", {
        ...form,
        items: [{ id: "rice", qty: 1 }],
        total: 75,
        requestKey: randomUUID(),
      });
      // Failed modification (insufficient balance / bad price) must preserve original order & balance
      const badEdit = await call("student/checkout", "student", {
        ...form,
        replaceOrder: x.id,
        items: [{ id: "meals", qty: 2 }],
        total: 999,
        requestKey: randomUUID(),
      });
      assert.equal(badEdit.status, 409);
      assert.equal(
        (await view("student")).orders.find((o) => o.id === x.id).status,
        0,
      );
      // Successful modification (₹75 -> ₹170)
      const goodEdit = await ok("student/checkout", "student", {
        ...form,
        replaceOrder: x.id,
        items: [{ id: "meals", qty: 2 }],
        total: 170,
        building: "bill-gates",
        point: "bill-gates-p",
        requestKey: randomUUID(),
      });
      const sAfter = await view("student");
      assert.equal(sAfter.orders.find((o) => o.id === x.id).status, -1);
      assert.equal(sAfter.orders.find((o) => o.id === goodEdit.id).status, 0);
      assert.equal(sAfter.pass.balance, before - 170);
      await ok("student/cancel", "student", { order: goodEdit.id });
      assert.equal((await view("student")).pass.balance, before);

      // Expired slot cutoff enforcement (11:30 AM IST -> morning slot cutoff 10:10 AM is expired)
      const expiredAttempt = await call("student/checkout", "student", {
        ...form,
        slot: "morning",
        items: [{ id: "rice", qty: 1 }],
        total: 75,
        requestKey: randomUUID(),
      });
      assert.equal(expiredAttempt.status, 409);
    },
  );
  await t.test("Collected Dosa earns exactly one ₹5 reward", async () => {
    const balance = (await view("student")).pass.balance;
    const x = await ok("student/checkout", "student", {
      ...form,
      requestKey: randomUUID(),
      items: [{ id: "dosa", qty: 1 }],
      total: 55,
    });
    const o = (await view("student")).orders.find((o) => o.id === x.id);
    await prepareAndPack("court", o.id);
    await ok("delivery/packet", "delivery", {
      order: o.id,
      code: o.packets[0].code,
    });
    for (const from of [3, 4, 5])
      await ok("delivery/route", "delivery", { batch: o.batch_id, from });
    await ok("delivery/handoff", "delivery", { order: o.id, code: o.secret });
    assert.equal((await view("student")).pass.balance, balance - 50);
    assert.equal(
      (await view("student")).ledger.filter(
        (l) => l.order_id === o.id && l.amount === 5,
      ).length,
      1,
    );
  });
  await t.test(
    "Swiggy fallback uses the stored campus menu; unavailable rice gets alternatives",
    async () => {
      const x = await ok("student/discover", "student", {
        query: "fried rice",
      });
      assert.equal(x.source, "campus");
      assert.equal(x.items[0].price, 75);
      await DB.prepare(
        "UPDATE menu SET enabled=0 WHERE name LIKE '%Fried Rice%'",
      ).run();
      try {
        const a = await ok("student/assistant", "student", {
          message: "Fried Rice under ₹100 near K. L. Rao Bhavan",
        });
        assert(a.message.includes("alternatives"));
        assert(a.items.every((i) => i.id !== "rice" && i.price <= 100));
      } finally {
        await DB.prepare(
          "UPDATE menu SET enabled=1 WHERE name LIKE '%Fried Rice%'",
        ).run();
      }
    },
  );
  await t.test(
    "20 students, 20 packet checks, 3 destinations and an authorized recovery route",
    async () => {
      const waiting = (await view("canteen")).orders.filter(
        (o) =>
          o.status === 0 &&
          o.reference.startsWith("student") &&
          o.reference !== "student",
      );
      assert.equal(waiting.length, 20);
      for (const o of waiting) {
        await prepareAndPack("canteen", o.id);
        if (o === waiting[0]) {
          await ok("delivery/packet", "delivery", {
            order: o.id,
            code: o.packets[0].code,
          });
          assert.equal(
            (
              await call("delivery/route", "delivery", {
                batch: o.batch_id,
                from: 3,
              })
            ).status,
            409,
          );
          await ok("admin/exception", "admin", {
            batch: o.batch_id,
            reason: "Unverified packets need a second pickup.",
          });
        } else
          await ok("delivery/packet", "delivery", {
            order: o.id,
            code: o.packets[0].code,
          });
      }
      const ids = new Set(waiting.map((o) => o.id));
      const routes = (await view("delivery")).batches.filter((b) =>
        b.orders.some((o) => ids.has(o.id)),
      );
      assert.equal(routes.length, 4);
      for (const b of routes)
        for (const from of [3, 4, 5])
          await ok("delivery/route", "delivery", { batch: b.id, from });
      for (const item of waiting) {
        const account = item.reference;
        const auth = await call("login", null, {
          email: account + "@campus.demo",
          password: "Campus2026!",
        });
        users[account] = auth.cookie;
        const student = await ok("student/overview", account);
        const o = student.orders.find((o) => o.id === item.id);
        assert.equal(o.status, 6);
        assert(student.notifications.some((n) => n.order_id === o.id));
        await ok("delivery/handoff", "delivery", {
          order: o.id,
          code: o.id + "/" + o.secret,
        });
      }
      assert.equal((await view("canteen")).dishes.length, 0);
      assert.equal((await view("admin")).completed, 22);
    },
  );
  await t.test(
    "Online payment orders bypass Campus Pass balance and do not credit pass on cancel",
    async () => {
      const before = await view("student");
      const riceStock = (await ok("catalog")).menu.find(
        (m) => m.id === "rice",
      ).stock;
      const placed = await ok("student/checkout", "student", {
        ...form,
        items: [{ id: "rice", qty: 4 }],
        total: 300,
        paymentMethod: "online",
        requestKey: randomUUID(),
      });
      const afterOrder = await view("student");
      assert.equal(afterOrder.pass.balance, before.pass.balance);
      const orderRow = afterOrder.orders.find((o) => o.id === placed.id);
      assert.equal(orderRow.payment_method, "online");
      assert.equal(
        (await ok("catalog")).menu.find((m) => m.id === "rice").stock,
        riceStock - 4,
      );
      const c1 = await ok("student/cancel", "student", {
        order: placed.id,
        reason: "Ordered by mistake",
      });
      assert.equal(c1.payment_status, "refund_pending");
      const c2 = await ok("student/cancel", "student", { order: placed.id });
      assert.equal(c2.alreadyCancelled, true);
      const afterCancel = await view("student");
      assert.equal(afterCancel.pass.balance, before.pass.balance);
      const cancelledRow = afterCancel.orders.find((o) => o.id === placed.id);
      assert.equal(cancelledRow.status, -1);
      assert.equal(cancelledRow.payment_status, "refund_pending");
      assert.equal(cancelledRow.cancelled_by, "student");
      assert.equal(cancelledRow.cancel_reason, "Ordered by mistake");
      assert.equal(
        (await ok("catalog")).menu.find((m) => m.id === "rice").stock,
        riceStock,
      );
    },
  );
  await t.test(
    "Student Pass top-up recharge credits the pass balance",
    async () => {
      const before = await view("student");
      const topup = await ok("student/pass", "student", {
        mode: "topup",
        amount: 500,
        channel: "card",
      });
      assert.equal(topup.credited, 525);
      assert.equal(topup.bonus, 25);
      assert.equal(topup.channel, "Card");
      assert.equal(topup.balance, before.pass.balance + 525);
      assert.equal(
        (await view("student")).pass.balance,
        before.pass.balance + 525,
      );
    },
  );
  await t.test(
    "SSE stream connects and live delivery GPS updates order and batch views",
    async () => {
      const anonStream = await app.fetch(
        new Request("http://campus.test/api/stream"),
        { DB },
      );
      assert.equal(anonStream.status, 401);
      const streamRes = await app.fetch(
        new Request("http://campus.test/api/stream", {
          headers: { cookie: users.student },
        }),
        { DB },
      );
      assert.equal(streamRes.status, 200);
      assert(
        streamRes.headers.get("content-type").includes("text/event-stream"),
      );
      await streamRes.body?.cancel();
      await ok("delivery/location", "delivery", {
        batch,
        lat: 17.0895,
        lng: 82.0668,
        accuracy: 12,
      });
      const studentOrder = (await view("student")).orders.find(
        (o) => o.id === order,
      );
      assert.equal(studentOrder.live_location.lat, 17.0895);
      assert.equal(studentOrder.live_location.lng, 82.0668);
      const deliveryBatch = (await view("delivery")).batches.find(
        (b) => b.id === batch,
      );
      assert.equal(deliveryBatch.live_location.lat, 17.0895);
    },
  );
  await t.test(
    "Kitchen reject restores stock, refunds pass and notifies student",
    async () => {
      const before = await view("student");
      const riceStock = (await ok("catalog")).menu.find(
        (m) => m.id === "rice",
      ).stock;
      const placed = await ok("student/checkout", "student", {
        ...form,
        items: [{ id: "rice", qty: 1 }],
        total: 75,
        requestKey: randomUUID(),
      });
      await ok("canteen/reject", "canteen", { order: placed.id });
      const after = await view("student");
      assert.equal(after.pass.balance, before.pass.balance);
      assert.equal(after.orders.find((o) => o.id === placed.id).status, -1);
      assert(after.notifications.some((n) => n.order_id === placed.id));
      assert.equal(
        (await ok("catalog")).menu.find((m) => m.id === "rice").stock,
        riceStock,
      );
    },
  );
  await t.test(
    "Kitchen batch-ready marks multiple orders prepared and ready in one step",
    async () => {
      const a = await ok("student/checkout", "student", {
        ...form,
        items: [{ id: "rice", qty: 1 }],
        total: 75,
        requestKey: randomUUID(),
      });
      const b = await ok("student/checkout", "student", {
        ...form,
        items: [{ id: "rice", qty: 1 }],
        total: 75,
        requestKey: randomUUID(),
      });
      await prepareAndPack("canteen", a.id);
      await prepareAndPack("canteen", b.id);
      const s = await view("student");
      for (const id of [a.id, b.id]) {
        const o = s.orders.find((x) => x.id === id);
        assert.equal(o.status, 2);
        assert(o.events.some((e) => e.status === 1));
        assert(o.events.some((e) => e.status === 2));
      }
    },
  );
  await t.test(
    "Kitchen quick stock/pause actions and Bakery category work end-to-end",
    async () => {
      const before = (await ok("catalog")).menu.find((m) => m.id === "rice");
      await ok("canteen/menu", "canteen", {
        action: "quick",
        id: "rice",
        stock: before.stock + 10,
      });
      assert.equal(
        (await ok("catalog")).menu.find((m) => m.id === "rice").stock,
        before.stock + 10,
      );
      await ok("canteen/menu", "canteen", {
        action: "quick",
        id: "rice",
        enabled: false,
      });
      assert.equal(
        (await ok("catalog")).menu.find((m) => m.id === "rice").enabled,
        0,
      );
      await ok("canteen/menu", "canteen", {
        action: "quick",
        id: "rice",
        stock: before.stock,
        enabled: true,
      });
      await ok("canteen/menu", "outside-a", {
        name: "Pineapple Pastry",
        category: "Bakery",
        price: 55,
        stock: 12,
        prep: 5,
        veg: true,
        enabled: true,
        slots: ["lunch"],
        image: "/images/black-forest-pastry.jpg",
        description: "Fresh bakery pastry.",
      });
      assert(
        (await ok("catalog")).menu.some(
          (m) => m.name === "Pineapple Pastry" && m.category === "Bakery",
        ),
      );
    },
  );
  await t.test(
    "Post-pickup cancellation refused, duplicate pickup rejected, and concurrent cancel/prep race resolves safely",
    async () => {
      const p1 = await ok("student/checkout", "student", {
        ...form,
        items: [{ id: "rice", qty: 1 }],
        total: 75,
        requestKey: randomUUID(),
      });
      await prepareAndPack("canteen", p1.id);
      const picked = (await view("student")).orders.find((o) => o.id === p1.id);
      await ok("delivery/packet", "delivery", {
        order: p1.id,
        code: picked.packets[0].code,
      });
      const dupScan = await call("delivery/packet", "delivery", {
        order: p1.id,
        code: picked.packets[0].code,
      });
      assert.equal(dupScan.status, 409);
      const postPickupCancel = await call("student/cancel", "student", {
        order: p1.id,
      });
      assert.equal(postPickupCancel.status, 409);
      const afterRefusal = (await view("student")).orders.find(
        (o) => o.id === p1.id,
      );
      assert.equal(afterRefusal.status, 3);
      assert.equal(afterRefusal.payment_status, "paid");

      const p2 = await ok("student/checkout", "student", {
        ...form,
        items: [{ id: "rice", qty: 1 }],
        total: 75,
        requestKey: randomUUID(),
      });
      const race = await Promise.all([
        call("student/cancel", "student", { order: p2.id }),
        call("canteen/step", "canteen", { order: p2.id, from: 0 }),
      ]);
      const statuses = race.map((r) => r.status).sort();
      assert.deepEqual(statuses, [200, 409]);

      const p3 = await ok("student/checkout", "student", {
        ...form,
        items: [{ id: "rice", qty: 1 }],
        total: 75,
        requestKey: randomUUID(),
      });
      await prepareAndPack("canteen", p3.id);
      const pickedOneClick = await ok("delivery/pickup", "delivery", {
        order: p3.id,
      });
      assert.equal(pickedOneClick.status, 3);
      assert.equal(
        (await call("delivery/pickup", "delivery", { order: p3.id })).status,
        409,
      );
      assert.equal(
        (await view("student")).orders.find((o) => o.id === p3.id).status,
        3,
      );

      const passHelp = await ok("student/assistant", "student", {
        message: "What is my Campus Pass balance and offer?",
      });
      assert(passHelp.message.includes("₹"));
      const orderHelp = await ok("student/assistant", "student", {
        message: "Where is my active order?",
      });
      assert(orderHelp.message.includes(p3.id));
      const bakeryHelp = await ok("student/assistant", "student", {
        message: "Show Bakery items",
      });
      assert(bakeryHelp.items.some((i) => i.vendor === "Bakery"));
    },
  );
  await t.test(
    "IST midnight boundary, cross-day handover, and separate event timestamps",
    async () => {
      const preCutoffEvening = "2026-12-20T10:20:00.000Z"; // 2026-12-20 15:50:00 IST (before evening cutoff 15:55)
      const beforeMidnight = "2026-12-20T18:29:30.000Z"; // 2026-12-20 23:59:30 IST
      const atMidnight = "2026-12-20T18:30:00.000Z"; // 2026-12-21 00:00:00 IST
      const afterMidnightHandover = "2026-12-20T18:35:00.000Z"; // 2026-12-21 00:05:00 IST
      const afterMidnightCancel = "2026-12-20T18:36:00.000Z"; // 2026-12-21 00:06:00 IST

      const catBefore = await ok("catalog", null, null, beforeMidnight);
      assert.equal(catBefore.today, "2026-12-20");
      assert.equal(catBefore.allSlotsClosed, true);
      assert(catBefore.slots.every((s) => s.date === "2026-12-20"));

      const catMidnight = await ok("catalog", null, null, atMidnight);
      assert.equal(catMidnight.today, "2026-12-21");
      assert.equal(catMidnight.allSlotsClosed, false);
      assert(catMidnight.slots.every((s) => s.date === "2026-12-21"));

      const crossOrder = await ok(
        "student/checkout",
        "student",
        {
          ...form,
          slot: "evening",
          date: "2026-12-20",
          items: [{ id: "rice", qty: 1 }],
          total: 75,
          requestKey: randomUUID(),
        },
        preCutoffEvening,
      );
      const cancelLaterOrder = await ok(
        "student/checkout",
        "student",
        {
          ...form,
          slot: "late",
          date: "2026-12-20",
          items: [{ id: "rice", qty: 1 }],
          total: 75,
          requestKey: randomUUID(),
        },
        "2026-12-20T08:00:00.000Z",
      );

      const beforeMidnightPrep = "2026-12-20T18:29:40.000Z";
      await prepareAndPack("canteen", crossOrder.id, beforeMidnightPrep);
      await ok(
        "delivery/pickup",
        "delivery",
        { order: crossOrder.id },
        beforeMidnightPrep,
      );
      const pickedCross = (
        await ok("student/overview", "student", null, beforeMidnightPrep)
      ).orders.find((o) => o.id === crossOrder.id);
      for (const from of [3, 4, 5]) {
        await ok(
          "delivery/route",
          "delivery",
          { batch: pickedCross.batch_id, from },
          beforeMidnightPrep,
        );
      }
      await ok(
        "delivery/handoff",
        "delivery",
        { order: crossOrder.id, code: pickedCross.secret },
        afterMidnightHandover,
      );
      await ok(
        "student/cancel",
        "student",
        { order: cancelLaterOrder.id, reason: "Next day cancel" },
        afterMidnightCancel,
      );

      const sView = await ok(
        "student/overview",
        "student",
        null,
        afterMidnightCancel,
      );
      const delivered = sView.orders.find((o) => o.id === crossOrder.id);
      assert.equal(delivered.service_date, "2026-12-20");
      assert.equal(delivered.placed_at, preCutoffEvening);
      assert.equal(delivered.created_at, preCutoffEvening);
      assert.equal(delivered.handover_at, afterMidnightHandover);
      assert.equal(delivered.cancelled_at, null);

      const cancelled = sView.orders.find((o) => o.id === cancelLaterOrder.id);
      assert.equal(cancelled.service_date, "2026-12-20");
      assert.equal(cancelled.placed_at, "2026-12-20T08:00:00.000Z");
      assert.equal(cancelled.cancelled_at, afterMidnightCancel);
      assert.equal(cancelled.handover_at, null);

      const kView = await ok(
        "canteen/overview",
        "canteen",
        null,
        afterMidnightCancel,
      );
      const kDelivered = kView.orders.find((o) => o.id === crossOrder.id);
      assert.equal(kDelivered.handover_at, afterMidnightHandover);

      const aView = await ok(
        "admin/overview",
        "admin",
        null,
        afterMidnightCancel,
      );
      assert.equal(aView.today, 0);
      assert.equal(aView.completed, 1);
      assert.equal(aView.cancelled, 1);
      assert(aView.history["2026-12-20"] >= 1);
    },
  );
});
