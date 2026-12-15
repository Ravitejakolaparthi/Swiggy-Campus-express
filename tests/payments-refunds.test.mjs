import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import app from "../dist/server/index.js";

function createTestHarness() {
  const folder = mkdtempSync(join(tmpdir(), "campus-pay-"));
  const file = join(folder, "test.sqlite");
  const sql = new DatabaseSync(file);
  sql.exec("PRAGMA foreign_keys=ON");
  sql.exec(readFileSync("drizzle/0000_campus.sql", "utf8"));

  function prepare(s, a = []) {
    return {
      bind(...v) {
        return prepare(s, v);
      },
      async first() {
        return sql.prepare(s).get(...a);
      },
      async all() {
        return { results: sql.prepare(s).all(...a) };
      },
      run() {
        return sql.prepare(s).run(...a);
      },
    };
  }

  const DB = {
    prepare,
    async batch(q) {
      sql.exec("BEGIN IMMEDIATE");
      try {
        q.forEach((x) => x.run());
        sql.exec("COMMIT");
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };

  const users = {};
  async function call(path, role, body, clockIso) {
    const response = await app.fetch(
      new Request("http://campus.test/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          cookie: users[role] || "",
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      clockIso ? { DB, CLOCK: clockIso } : { DB },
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

  return {
    sql,
    users,
    call,
    ok,
    cleanup() {
      sql.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

test("Payments, cancellations, refunds, and Campus Pass reliability", async (t) => {
  const h = createTestHarness();
  t.after(() => h.cleanup());
  const clockIso = "2026-12-21T06:30:00.000Z";

  for (const role of ["student", "canteen", "outside-a", "court", "delivery", "admin"]) {
    const r = await h.call(
      "login",
      null,
      { email: role + "@campus.demo", password: "Campus2026!" },
      clockIso,
    );
    assert.equal(r.status, 200, JSON.stringify(r.data));
    h.users[role] = r.cookie;
  }

  // Activate Campus Pass (Pay 1000, get 1200)
  await h.ok("student/pass", "student", { mode: "first", channel: "upi" }, clockIso);

  await t.test(
    "Cancel ₹180 Campus Pass order twice -> single ₹180 refund and 4 portions restored once",
    async () => {
      const beforeBal = (await h.ok("student/overview", "student", null, clockIso)).pass
        .balance;
      const beforeStock = (await h.ok("catalog", null, null, clockIso)).menu.find(
        (m) => m.id === "bakery-chicken-puff",
      ).stock;

      const placed = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "bakery-chicken-puff", qty: 4 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 180,
          paymentMethod: "pass",
          confirmed: true,
          requestKey: randomUUID(),
        },
        clockIso,
      );

      assert.equal(
        (await h.ok("student/overview", "student", null, clockIso)).pass.balance,
        beforeBal - 180,
      );
      assert.equal(
        (await h.ok("catalog", null, null, clockIso)).menu.find(
          (m) => m.id === "bakery-chicken-puff",
        ).stock,
        beforeStock - 4,
      );

      const c1 = await h.ok(
        "student/cancel",
        "student",
        { order: placed.id, reason: "Changed mind" },
        clockIso,
      );
      assert.equal(c1.payment_status, "refunded");
      assert.equal(c1.alreadyCancelled, false);

      const c2 = await h.ok(
        "student/cancel",
        "student",
        { order: placed.id, reason: "Retry cancel" },
        clockIso,
      );
      assert.equal(c2.alreadyCancelled, true);

      const sAfter = await h.ok("student/overview", "student", null, clockIso);
      assert.equal(sAfter.pass.balance, beforeBal);
      assert.equal(
        sAfter.ledger.filter(
          (l) => l.order_id === placed.id && l.amount === 180,
        ).length,
        1,
      );
      const cancelledOrder = sAfter.orders.find((o) => o.id === placed.id);
      assert.equal(cancelledOrder.stock_restored, 1);
      assert.equal(cancelledOrder.cancelled_by, "student");
      assert.equal(cancelledOrder.cancel_stage, "Order Confirmed");
      assert.equal(
        (await h.ok("catalog", null, null, clockIso)).menu.find(
          (m) => m.id === "bakery-chicken-puff",
        ).stock,
        beforeStock,
      );
    },
  );

  await t.test(
    "Simulated online payment outcomes (failed, pending, success + duplicate clicks) and online refund lifecycle",
    async () => {
      const stockBefore = (await h.ok("catalog", null, null, clockIso)).menu.find(
        (m) => m.id === "rice",
      ).stock;
      const reqKey = randomUUID();

      // Failed simulated payment must never create order or deduct stock
      const failed = await h.call(
        "student/checkout",
        "student",
        {
          items: [{ id: "rice", qty: 2 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 150,
          paymentMethod: "online",
          simulateOutcome: "failed",
          confirmed: true,
          requestKey: randomUUID(),
        },
        clockIso,
      );
      assert.equal(failed.status, 402);
      assert.equal(
        (await h.ok("catalog", null, null, clockIso)).menu.find(
          (m) => m.id === "rice",
        ).stock,
        stockBefore,
      );

      // Pending simulated payment must not create kitchen order or deduct stock
      const pending = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "rice", qty: 2 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 150,
          paymentMethod: "online",
          simulateOutcome: "pending",
          confirmed: true,
          requestKey: reqKey,
        },
        clockIso,
      );
      assert.equal(pending.id, null);
      assert.equal(pending.payment_status, "pending");
      assert.equal(
        (await h.ok("catalog", null, null, clockIso)).menu.find(
          (m) => m.id === "rice",
        ).stock,
        stockBefore,
      );

      // Complete payment with same requestKey + duplicate click
      const paid1 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "rice", qty: 2 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 150,
          paymentMethod: "online",
          simulateOutcome: "success",
          confirmed: true,
          requestKey: reqKey,
        },
        clockIso,
      );
      const paid2 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "rice", qty: 2 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 150,
          paymentMethod: "online",
          simulateOutcome: "success",
          confirmed: true,
          requestKey: reqKey,
        },
        clockIso,
      );
      assert.equal(paid2.id, paid1.id);
      assert.equal(
        (await h.ok("catalog", null, null, clockIso)).menu.find(
          (m) => m.id === "rice",
        ).stock,
        stockBefore - 2,
      );

      // Cancel online order -> refund_pending with null refund_at
      await h.ok(
        "student/cancel",
        "student",
        { order: paid1.id, reason: "Testing online refund" },
        clockIso,
      );
      let row = (await h.ok("student/overview", "student", null, clockIso)).orders.find(
        (o) => o.id === paid1.id,
      );
      assert.equal(row.payment_status, "refund_pending");
      assert.equal(row.refund_at, null);
      assert(row.refund_ref.startsWith("SIM-REF-"));

      // Cross-canteen refund-step rejected
      assert.equal(
        (
          await h.call(
            "canteen/refund-step",
            "outside-a",
            { order: paid1.id, status: "refunded" },
            clockIso,
          )
        ).status,
        403,
      );

      // Simulate refund failure -> refund_failed, refund_at still null
      await h.ok(
        "canteen/refund-step",
        "canteen",
        { order: paid1.id, status: "refund_failed" },
        clockIso,
      );
      row = (await h.ok("student/overview", "student", null, clockIso)).orders.find(
        (o) => o.id === paid1.id,
      );
      assert.equal(row.payment_status, "refund_failed");
      assert.equal(row.refund_at, null);

      // Retry -> complete simulated refund
      await h.ok(
        "admin/refund-step",
        "admin",
        { order: paid1.id, status: "refunded" },
        clockIso,
      );
      row = (await h.ok("student/overview", "student", null, clockIso)).orders.find(
        (o) => o.id === paid1.id,
      );
      assert.equal(row.payment_status, "refunded");
      assert(Boolean(row.refund_at));
    },
  );

  await t.test(
    "Cancelled Dosa earns zero cashback and canteen financial reports stay scoped",
    async () => {
      const dosaOrder = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 2 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 110,
          paymentMethod: "pass",
          confirmed: true,
          requestKey: randomUUID(),
        },
        clockIso,
      );
      await h.ok(
        "student/cancel",
        "student",
        { order: dosaOrder.id, reason: "No cashback on cancel" },
        clockIso,
      );
      const sView = await h.ok("student/overview", "student", null, clockIso);
      assert.equal(
        sView.ledger.filter(
          (l) => l.order_id === dosaOrder.id && l.reason === "Dosa pass reward",
        ).length,
        0,
      );

      // Canteen payments scoping: Bakery ('outside-a') sees only its ₹180 cancelled order, not Ball Canteen 1 or Ball Canteen 2
      const bakery = await h.ok("canteen/overview", "outside-a", null, clockIso);
      assert.equal(bakery.payments.cancelledOrderValue, 180);
      assert.equal(bakery.payments.completedRefunds, 180);
      assert.equal(bakery.payments.totalOrderValue, 180);
    },
  );
});
