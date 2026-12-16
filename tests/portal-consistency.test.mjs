import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import app from "../dist/server/index.js";

function createTestHarness() {
  const folder = mkdtempSync(join(tmpdir(), "campus-consistency-"));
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

test("Portal consistency, previous-day orders, and 11-canteen isolation", async (t) => {
  const h = createTestHarness();
  t.after(() => h.cleanup());

  const day1Clock = "2026-12-20T06:30:00.000Z"; // 2026-12-20 12:00 IST
  const day2Clock = "2026-12-21T06:30:00.000Z"; // 2026-12-21 12:00 IST

  // Seed & log in all 11 canteens + student, delivery, admin on Day 1
  const canteenRoles = [
    "canteen",
    "court",
    "outside-a",
    "outside-b",
    "eat-play-1",
    "eat-play-2",
    "krishna-cafeteria",
    "pencil-1",
    "pencil-2",
    "aparna",
    "kk",
  ];
  for (const role of ["student", "delivery", "admin", ...canteenRoles]) {
    const r = await h.call(
      "login",
      null,
      { email: role + "@campus.demo", password: "Campus2026!" },
      day1Clock,
    );
    assert.equal(r.status, 200, JSON.stringify(r.data));
    h.users[role] = r.cookie;
  }

  await t.test(
    "21 previous-day unfinished orders move to Needs Review with 0 today prep",
    async () => {
      // Day 1 has 20 seeded unfinished orders for Ball Canteen 1 ('main').
      // Add 1 more unfinished order on Day 1 (total 21) and advance 1 of them to picked-up (status 3).
      const extra = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "rice", qty: 1 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-20",
          total: 75,
          confirmed: true,
          paymentMethod: "online",
          requestKey: randomUUID(),
        },
        day1Clock,
      );
      await h.ok(
        "canteen/dish-step",
        "canteen",
        {
          menuId: "rice",
          slot: "evening",
          date: "2026-12-20",
          action: "prepare",
          orders: [extra.id],
        },
        day1Clock,
      );
      await h.ok(
        "canteen/pack-packet",
        "canteen",
        { order: extra.id, packAll: true },
        day1Clock,
      );
      await h.ok(
        "delivery/pickup",
        "delivery",
        { order: extra.id },
        day1Clock,
      );

      // Now move to Day 2 with 0 orders placed today
      const k2 = await h.ok("canteen/overview", "canteen", null, day2Clock);
      assert.equal(k2.stats.placedToday, 0);
      assert.equal(k2.stats.confirmedToday, 0);
      assert.equal(k2.stats.preparingToday, 0);
      assert.equal(k2.stats.readyToday, 0);
      assert.equal(k2.stats.needsReview, 21);
      assert.equal(k2.dishes.length, 0);

      const d2 = await h.ok("delivery/overview", "delivery", null, day2Clock);
      assert.equal(d2.stats.needsReview, 21);
      assert.equal(d2.stats.deliveredToday, 0);
      assert.equal(d2.stats.previousHistory, 54);
      assert(d2.orders.some((o) => o.id === extra.id && o.status === 3 && o.overdue));

      const a2 = await h.ok("admin/overview", "admin", null, day2Clock);
      assert.equal(a2.today, 0);
      assert.equal(a2.active, 0);
      assert.equal(a2.completed, 0);
      assert.equal(a2.unresolved, 21);

      // Manager cannot accidentally prepare yesterday's orders
      const yesterdayOrder = k2.orders.find(
        (o) => o.overdue && o.status === 0,
      );
      const prepBlocked = await h.call(
        "canteen/step",
        "canteen",
        { order: yesterdayOrder.id, from: 0 },
        day2Clock,
      );
      assert.equal(prepBlocked.status, 409);

      // Resolve picked-up overdue order as completed with reason
      const resComplete = await h.ok(
        "canteen/resolve",
        "canteen",
        {
          order: extra.id,
          action: "complete",
          reason: "Confirmed student received order late",
        },
        day2Clock,
      );
      assert.equal(resComplete.status, 7);

      // Resolve another overdue order as cancelled with reason
      const resCancel = await h.ok(
        "admin/resolve",
        "admin",
        {
          order: yesterdayOrder.id,
          action: "cancel",
          reason: "Kitchen closed before pickup",
        },
        day2Clock,
      );
      assert.equal(resCancel.status, -1);

      const sAfter = await h.ok("student/overview", "student", null, day2Clock);
      assert(
        sAfter.notifications.some(
          (n) =>
            n.order_id === extra.id &&
            n.message.includes("Confirmed student received order late"),
        ),
      );

      const aAfter = await h.ok("admin/overview", "admin", null, day2Clock);
      assert.equal(aAfter.unresolved, 19);
      assert.equal(aAfter.completed, 1);
      assert.equal(aAfter.cancelled, 1);
    },
  );

  await t.test(
    "Today dashboard counts after completion and cancellation stay consistent",
    async () => {
      const o1 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "rice", qty: 2 }],
          college: "aditya",
          building: "ratan-tata",
          point: "ratan-tata-p",
          slot: "evening",
          date: "2026-12-21",
          total: 150,
          confirmed: true,
          paymentMethod: "online",
          requestKey: randomUUID(),
        },
        day2Clock,
      );
      const o2 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "meals", qty: 1 }],
          college: "aditya",
          building: "ratan-tata",
          point: "ratan-tata-p",
          slot: "evening",
          date: "2026-12-21",
          total: 85,
          confirmed: true,
          paymentMethod: "online",
          requestKey: randomUUID(),
        },
        day2Clock,
      );

      // Before packing: dishes should show rice (2) and meals (1)
      let k = await h.ok("canteen/overview", "canteen", null, day2Clock);
      assert.equal(k.stats.placedToday, 2);
      assert.equal(k.stats.confirmedToday, 2);
      assert.equal(k.dishes.length, 2);

      // Prepare & pack o1 (status 2) -> excluded from Canteen Assistant dishes!
      await h.ok(
        "canteen/dish-step",
        "canteen",
        {
          menuId: "rice",
          slot: "evening",
          date: "2026-12-21",
          action: "prepare",
          orders: [o1.id],
        },
        day2Clock,
      );
      await h.ok(
        "canteen/pack-packet",
        "canteen",
        { order: o1.id, packAll: true },
        day2Clock,
      );
      k = await h.ok("canteen/overview", "canteen", null, day2Clock);
      assert.equal(k.stats.readyToday, 1);
      assert.deepEqual(
        k.dishes.map((d) => d.id),
        ["meals"],
      );

      // Cancel o2 -> excluded from dishes, increments cancelledToday
      await h.ok(
        "student/cancel",
        "student",
        { order: o2.id, reason: "Changed plan" },
        day2Clock,
      );
      k = await h.ok("canteen/overview", "canteen", null, day2Clock);
      assert.equal(k.dishes.length, 0);
      assert.equal(k.stats.cancelledToday, 2); // 1 overdue resolved-cancel + o2
    },
  );

  await t.test("All 11 canteen accounts remain independently scoped", async () => {
    for (const role of canteenRoles) {
      const k = await h.ok("canteen/overview", role, null, day2Clock);
      if (role === "canteen") {
        assert(k.orders.length > 0);
      } else {
        assert.equal(
          k.orders.length,
          0,
          `Expected ${role} to have 0 orders, got ${k.orders.length}`,
        );
      }
    }
    // Another canteen cannot resolve Ball Canteen 1's overdue order
    const mainOverdue = (
      await h.ok("canteen/overview", "canteen", null, day2Clock)
    ).orders.find((o) => o.overdue);
    const forbidden = await h.call(
      "canteen/resolve",
      "court",
      { order: mainOverdue.id, action: "cancel", reason: "Cross canteen attempt" },
      day2Clock,
    );
    assert.equal(forbidden.status, 403);
  });

  await t.test(
    "Mixed orders stay incomplete until all dishes and packets are packed; partial qty, slots, and canteens stay isolated",
    async () => {
      // Place 5 Fried Rice orders (1 with special request) + 1 mixed order (Fried Rice + Noodles)
      const riceOrders = [];
      for (let i = 0; i < 5; i++) {
        const o = await h.ok(
          "student/checkout",
          "student",
          {
            items: [{ id: "rice", qty: 1 }],
            college: "aditya",
            building: "cotton",
            point: "cotton-p",
            slot: "evening",
            date: "2026-12-21",
            total: 75,
            note: i === 0 ? "Pack chutney separately" : "",
            confirmed: true,
            paymentMethod: "online",
            requestKey: randomUUID(),
          },
          day2Clock,
        );
        riceOrders.push(o.id);
      }
      const mixed = await h.ok(
        "student/checkout",
        "student",
        {
          items: [
            { id: "rice", qty: 1 },
            { id: "noodles", qty: 1 },
          ],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 145,
          confirmed: true,
          paymentMethod: "online",
          requestKey: randomUUID(),
        },
        day2Clock,
      );

      // Packing unprepared Fried Rice must be rejected (409)
      assert.equal(
        (
          await h.call(
            "canteen/dish-step",
            "canteen",
            {
              menuId: "rice",
              action: "pack",
              orders: [...riceOrders, mixed.id],
            },
            day2Clock,
          )
        ).status,
        409,
      );

      // Start, prepare, and then pack all 6 Fried Rice portions
      await h.ok(
        "canteen/dish-step",
        "canteen",
        {
          menuId: "rice",
          action: "start",
          orders: [...riceOrders, mixed.id],
        },
        day2Clock,
      );
      await h.ok(
        "canteen/dish-step",
        "canteen",
        {
          menuId: "rice",
          action: "prepare",
          orders: [...riceOrders, mixed.id],
        },
        day2Clock,
      );
      const packRice = await h.ok(
        "canteen/dish-step",
        "canteen",
        {
          menuId: "rice",
          action: "pack",
          orders: [...riceOrders, mixed.id],
        },
        day2Clock,
      );
      assert.equal(packRice.updated, 6);

      const kAfterRice = await h.ok("canteen/overview", "canteen", null, day2Clock);
      // All 5 single-dish Fried Rice orders are Ready for Collection (status 2)
      for (const id of riceOrders) {
        assert.equal(kAfterRice.orders.find((o) => o.id === id).status, 2);
      }
      // Mixed order MUST remain at status 1 (Vendor Preparing) because Noodles is not packed yet!
      const mixedRow = kAfterRice.orders.find((o) => o.id === mixed.id);
      assert.equal(mixedRow.status, 1);
      // Bulk Mark Slot Ready (canteen/batch target 2) MUST NOT override an incomplete mixed order
      assert.equal(
        (
          await h.call(
            "canteen/batch",
            "canteen",
            { orders: [mixed.id], target: 2 },
            day2Clock,
          )
        ).status,
        409,
      );
      // Pack All on incomplete mixed order when Noodles is still pending must be rejected (no prepared items left to pack)
      assert.equal(
        (
          await h.call(
            "canteen/pack-packet",
            "canteen",
            { order: mixed.id, packAll: true },
            day2Clock,
          )
        ).status,
        409,
      );
      assert.equal(
        mixedRow.lines.find((l) => l.menu_id === "rice").packed_qty,
        1,
      );
      assert.equal(
        mixedRow.lines.find((l) => l.menu_id === "noodles").packed_qty,
        0,
      );
      assert.equal(
        mixedRow.packets.filter((pk) => pk.packed_at).length,
        1,
      );

      // Delivery partner queue must NOT include the incomplete mixed order yet
      const dBeforeNoodles = await h.ok(
        "delivery/overview",
        "delivery",
        null,
        day2Clock,
      );
      assert(
        !dBeforeNoodles.orders.some((o) => o.id === mixed.id && o.status === 2),
      );

      // Canteen Assistant must only show Noodles remaining (Fried Rice is already packed)
      assert(
        !kAfterRice.dishes.some((d) => d.id === "rice"),
        "Packed Fried Rice should be excluded from Canteen Assistant dishes",
      );
      assert(kAfterRice.dishes.some((d) => d.id === "noodles"));

      // Start & prepare Noodles, then pack its packet individually via Packing Checklist
      await h.ok(
        "canteen/dish-step",
        "canteen",
        { menuId: "noodles", action: "start", orders: [mixed.id] },
        day2Clock,
      );
      await h.ok(
        "canteen/dish-step",
        "canteen",
        { menuId: "noodles", action: "prepare", orders: [mixed.id] },
        day2Clock,
      );
      const noodlesPacket = mixedRow.packets.find(
        (pk) => !pk.packed_at,
      );
      const packedOne = await h.ok(
        "canteen/pack-packet",
        "canteen",
        { order: mixed.id, code: noodlesPacket.code },
        day2Clock,
      );
      assert.equal(packedOne.packedCount, 2);
      assert.equal(packedOne.totalPackets, 2);
      assert.equal(packedOne.status, 2);

      // Duplicate click on already-packed packet is idempotent
      const dupPack = await h.ok(
        "canteen/pack-packet",
        "canteen",
        { order: mixed.id, code: noodlesPacket.code },
        day2Clock,
      );
      assert.equal(dupPack.alreadyPacked, true);

      // Now mixed order appears in Delivery Partner ready queue
      const dAfterNoodles = await h.ok(
        "delivery/overview",
        "delivery",
        null,
        day2Clock,
      );
      assert(
        dAfterNoodles.orders.some((o) => o.id === mixed.id && o.status === 2),
      );

      // Partial quantity, slot isolation, and separate canteen isolation
      const lunchRice1 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "rice", qty: 2 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "lunch",
          date: "2026-12-21",
          total: 150,
          confirmed: true,
          paymentMethod: "online",
          requestKey: randomUUID(),
        },
        day2Clock,
      );
      const lateRice = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "rice", qty: 1 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "late",
          date: "2026-12-21",
          total: 75,
          confirmed: true,
          paymentMethod: "online",
          requestKey: randomUUID(),
        },
        day2Clock,
      );
      const courtDosa = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "lunch",
          date: "2026-12-21",
          total: 55,
          confirmed: true,
          paymentMethod: "online",
          requestKey: randomUUID(),
        },
        day2Clock,
      );

      // Start preparing 1 of 2 lunch Fried Rice portions
      const partialStart = await h.ok(
        "canteen/dish-step",
        "canteen",
        { menuId: "rice", action: "start", slot: "lunch", qty: 1 },
        day2Clock,
      );
      assert.equal(partialStart.updated, 1);

      const kPartial = await h.ok("canteen/overview", "canteen", null, day2Clock);
      const lunchRow = kPartial.orders.find((o) => o.id === lunchRice1.id);
      const lateRow = kPartial.orders.find((o) => o.id === lateRice.id);
      assert.equal(lunchRow.lines[0].preparing_qty, 1);
      assert.equal(lateRow.lines[0].preparing_qty, 0);

      // Cannot cancel lunchRice1 once preparation started (status 1)
      assert.equal(
        (
          await h.call(
            "student/cancel",
            "student",
            { order: lunchRice1.id },
            day2Clock,
          )
        ).status,
        409,
      );

      // Can cancel lateRice (still status 0), and dish-step cannot touch it afterwards
      await h.ok(
        "student/cancel",
        "student",
        { order: lateRice.id, reason: "Cancel before prep" },
        day2Clock,
      );
      assert.equal(
        (
          await h.call(
            "canteen/dish-step",
            "canteen",
            { menuId: "rice", action: "start", orders: [lateRice.id] },
            day2Clock,
          )
        ).status,
        409,
      );

      // Court canteen's order is untouched by Ball Canteen 1
      const kCourt = await h.ok("canteen/overview", "court", null, day2Clock);
      assert.equal(kCourt.orders.find((o) => o.id === courtDosa.id).status, 0);
    },
  );
});
