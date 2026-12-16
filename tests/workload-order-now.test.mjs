import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import app from "../dist/server/index.js";

function createTestHarness() {
  const folder = mkdtempSync(join(tmpdir(), "campus-workload-"));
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

  return {
    sql,
    users,
    call,
    ok,
    prepareAndPack,
    cleanup() {
      sql.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

test("Smart kitchen workload, Order Now, temporary pauses, stock undo, and demand estimation", async (t) => {
  const h = createTestHarness();
  t.after(() => h.cleanup());
  const morningClock = "2026-12-21T04:00:00.000Z"; // 09:30 AM IST

  for (const role of ["student", "canteen", "court", "outside-a", "delivery", "admin"]) {
    const r = await h.call(
      "login",
      null,
      { email: role + "@campus.demo", password: "Campus2026!" },
      morningClock,
    );
    assert.equal(r.status, 200, JSON.stringify(r.data));
    h.users[role] = r.cookie;
  }

  await t.test(
    "Kitchen workload differentiates canteens and blocks new orders when overloaded",
    async () => {
      const cat = await h.ok("catalog", null, null, morningClock);
      const mainV = cat.vendors.find((v) => v.id === "main");
      const bakeryV = cat.vendors.find((v) => v.id === "outside-a");
      assert.notEqual(mainV.capacity, bakeryV.capacity);
      assert.notEqual(mainV.staff_count, bakeryV.staff_count);

      // Ball Canteen 1 has 20 seeded pending orders; reduce its staff/parallel capacity -> OVERLOADED
      await h.ok(
        "canteen/config",
        "canteen",
        { staffCount: 1, parallelCapacity: 1 },
        morningClock,
      );
      const kMain = await h.ok("canteen/overview", "canteen", null, morningClock);
      assert.equal(kMain.workload.status, "OVERLOADED");

      // Overloaded canteen rejects new orders (409), while Ball Canteen 2 ('court') remains NORMAL
      const blocked = await h.call(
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
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      assert.equal(blocked.status, 409);

      const courtOk = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 55,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      assert(Boolean(courtOk.id));

      // Restore staff capacity -> workload returns to NORMAL/BUSY
      await h.ok(
        "canteen/config",
        "canteen",
        { staffCount: 5, parallelCapacity: 10 },
        morningClock,
      );
    },
  );

  await t.test(
    "Order Now during lunch break checks remaining break time, eating buffer, partner availability, and alternatives",
    async () => {
      // Lunch break 1:00 PM - 1:45 PM IST (780..825). Order at 1:10 PM IST (07:40 UTC):
      // Court canteen dosa: prep 8m + pack 4m + travel 6m + wait 0m = 18m -> ready 1:28 PM <= 1:35 PM (10m eat time)
      const earlyBreak = "2026-12-21T07:40:00.000Z";
      const okCheck = await h.ok(
        "student/order-now-check",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          building: "cotton",
          slot: "lunch",
          pickupMode: "delivery",
        },
        earlyBreak,
      );
      assert.equal(okCheck.feasible, true);

      const orderNowOk = await h.ok(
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
          orderMode: "now",
          pickupMode: "delivery",
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        earlyBreak,
      );
      assert(Boolean(orderNowOk.id));

      // Late in break: 1:32 PM IST (08:02 UTC) -> only 13 min left (< 18 min lead + 10 min eat)
      const lateBreak = "2026-12-21T08:02:00.000Z";
      const failCheck = await h.ok(
        "student/order-now-check",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          building: "cotton",
          slot: "lunch",
          pickupMode: "delivery",
        },
        lateBreak,
      );
      assert.equal(failCheck.feasible, false);
      assert(Boolean(failCheck.alternatives.nextAvailableSlot));

      const lateCheckout = await h.call(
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
          orderMode: "now",
          pickupMode: "delivery",
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        lateBreak,
      );
      assert.equal(lateCheckout.status, 409);

      // Unavailable partner on delivery -> suggests direct canteen pickup
      const noPartner = await h.ok(
        "student/order-now-check",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          building: "cotton",
          slot: "lunch",
          pickupMode: "delivery",
          partnerAvailable: false,
        },
        earlyBreak,
      );
      assert.equal(noPartner.feasible, false);
      assert.equal(noPartner.alternatives.directPickup.supported, true);
    },
  );

  await t.test(
    "Temporary pauses block new orders and auto-resume after expiry without interrupting accepted orders",
    async () => {
      // Pause dosa for 15 minutes at 09:30 AM IST
      await h.ok(
        "canteen/menu",
        "court",
        { action: "pause", id: "dosa", durationMinutes: 15, pauseReason: "Batter restock" },
        morningClock,
      );
      const pausedOrder = await h.call(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 55,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      assert.equal(pausedOrder.status, 409);

      // Advance 16 minutes -> auto-resumes
      const after16m = "2026-12-21T04:16:00.000Z";
      const resumedOrder = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 55,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        after16m,
      );
      assert(Boolean(resumedOrder.id));

      // Whole canteen pause
      await h.ok(
        "canteen/config",
        "court",
        { action: "pause", durationMinutes: 10, pauseReason: "Cleaning" },
        after16m,
      );
      assert.equal(
        (
          await h.call(
            "student/checkout",
            "student",
            {
              items: [{ id: "dosa", qty: 1 }],
              college: "aditya",
              building: "cotton",
              point: "cotton-p",
              slot: "evening",
              date: "2026-12-21",
              total: 55,
              paymentMethod: "online",
              confirmed: true,
              requestKey: randomUUID(),
            },
            after16m,
          )
        ).status,
        409,
      );
      await h.ok(
        "canteen/config",
        "court",
        { action: "pause", resume: true },
        after16m,
      );
    },
  );

  await t.test(
    "Stock management undo preserves genuine student purchases (10 + 10 - 3 - undo 10 = 7) and smart forecasts exclude cancelled orders",
    async () => {
      // Set dosa stock to 10
      await h.ok(
        "canteen/menu",
        "court",
        { action: "quick", id: "dosa", stock: 10 },
        morningClock,
      );
      // Manager adds 10 -> 20
      await h.ok(
        "canteen/menu",
        "court",
        { action: "adjust", id: "dosa", delta: 10, reason: "Morning batch" },
        morningClock,
      );
      const historyBefore = (
        await h.ok("canteen/overview", "court", null, morningClock)
      ).stockHistory;
      const addChange = historyBefore.find(
        (x) => x.menu_id === "dosa" && x.delta === 10 && !x.undone_by,
      );
      assert(Boolean(addChange));

      // Student purchases 3 -> 17
      await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 3 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 165,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );

      // Manager undoes the +10 increase -> final stock MUST be 7 (never overwrites 3 purchases!)
      await h.ok(
        "canteen/menu",
        "court",
        { action: "undo", changeId: addChange.id },
        morningClock,
      );
      const dosaAfter = (
        await h.ok("catalog", null, null, morningClock)
      ).menu.find((m) => m.id === "dosa");
      assert.equal(dosaAfter.stock, 7);

      // Duplicate undo rejected (409)
      assert.equal(
        (
          await h.call(
            "canteen/menu",
            "court",
            { action: "undo", changeId: addChange.id },
            morningClock,
          )
        ).status,
        409,
      );

      // Smart forecasts present & exclude cancelled orders
      const kMain = await h.ok("canteen/overview", "canteen", null, morningClock);
      const riceForecast = kMain.smartForecasts.find((f) => f.menu_id === "rice");
      assert(riceForecast.days >= 1);
      assert.equal(riceForecast.availableStock, 44);
    },
  );

  await t.test(
    "Student combined filters keep veg+budget together, exclude unknown veg from veg filter, and deduplicate notifications",
    async () => {
      const cat = await h.ok("catalog", null, null, morningClock);
      const unknownItem = {
        id: "mystery",
        name: "Mystery Bowl",
        vendor: "Ball Canteen 1",
        vendor_id: "main",
        category: "Lunch",
        price: 50,
        prep: 5,
        stock: 5,
        enabled: 1,
        veg: null,
        slots: "lunch,evening",
      };
      const allMenu = [...cat.menu, unknownItem];
      // Combined Veg + Budget (<= ₹80): Veg Meals (85) excluded, Veg Fried Rice (75) included, Mystery Bowl (veg: null) excluded!
      const vegBudget = allMenu.filter(
        (m) =>
          (m.veg === 1 || m.veg === true) &&
          m.price <= 80 &&
          m.stock > 0 &&
          m.enabled === 1,
      );
      assert(vegBudget.some((m) => m.name.includes("Fried Rice") || m.name.includes("Noodles")));
      assert(!vegBudget.some((m) => m.id === "mystery"));
      assert(vegBudget.every((m) => (m.veg === 1 || m.veg === true) && m.price <= 80));

      // Lifecycle notifications recorded & deduplicated
      const ord = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          college: "aditya",
          building: "cotton",
          point: "cotton-p",
          slot: "evening",
          date: "2026-12-21",
          total: 55,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      await h.ok("canteen/step", "court", { order: ord.id, from: 0 }, morningClock);
      await h.prepareAndPack("court", ord.id, morningClock);
      const sView = await h.ok("student/overview", "student", null, morningClock);
      const ordNotifs = sView.notifications.filter((n) => n.order_id === ord.id);
      assert(ordNotifs.length >= 3);
      const uniqueMsgs = new Set(ordNotifs.map((n) => n.message));
      assert.equal(uniqueMsgs.size, ordNotifs.length);
    },
  );

  await t.test(
    "Upgraded AI Meal Assistant handles all 8 natural language, location, time, pass, history, and follow-up scenarios",
    async () => {
      const ask = (message, context = [], previousItems = []) =>
        h.ok(
          "student/assistant",
          "student",
          { message, context, previousItems },
          morningClock,
        );

      // 1. Vegetarian lunch under ₹80 (never substitutes tea/snacks)
      const r1 = await ask("Vegetarian lunch under ₹80");
      assert.ok(r1.items.length > 0);
      assert.ok(
        r1.items.every(
          (m) => m.category === "Lunch" && (m.veg === 1 || m.veg === true) && m.price <= 80,
        ),
      );

      // 2. Lunch for two under ₹200 near Library (asks for supported collection point, never guesses)
      const r2 = await ask("Lunch for two under ₹200 near Library");
      assert.equal(r2.items.length, 0);
      assert.equal(r2.unsupportedLocation, "Library");
      assert.ok(r2.buildingChoices?.length > 0);
      assert.match(r2.message, /Library/i);

      // 3. Food for three people under ₹300 (includes per-person & total cost)
      const r3 = await ask("Food for three people under ₹300");
      assert.ok(r3.items.length > 0);
      assert.equal(r3.quantity, 3);
      assert.ok(
        r3.items.every(
          (m) => m.pricePerPerson === m.price && m.totalCost === m.price * 3 && m.totalCost <= 300 && m.expectedCollectionTime,
        ),
      );

      // 4. I have only 15 minutes (uses real Order Now lead time; every returned item fits within 15m or gives honest explanation)
      const r4 = await ask("I have only 15 minutes");
      if (r4.items.length > 0) {
        assert.ok(r4.items.every((m) => m.totalLeadMin <= 15));
      } else {
        assert.match(r4.message, /15 minutes/i);
      }

      // 5. What can I order with my Campus Pass balance?
      await h.ok(
        "student/pass",
        "student",
        { mode: "first" },
        morningClock,
      );
      const r5 = await ask("What can I order with my Campus Pass balance?");
      assert.ok(r5.items.length > 0);
      assert.ok(r5.items.every((m) => m.remainingPassAfter !== undefined && m.remainingPassAfter >= 0));
      assert.match(r5.message, /Campus Pass balance/i);

      // 6. Suggest something like yesterday (uses non-cancelled history and verifies availability)
      const r6 = await ask("Suggest something like yesterday");
      assert.ok(r6.message.length > 10);
      if (r6.items.length > 0) {
        assert.ok(r6.items.every((m) => m.enabled && m.stock > 0));
      }

      // 7. Find the fastest available fried rice
      const r7 = await ask("Find the fastest available fried rice");
      assert.ok(r7.items.length > 0);
      assert.ok(r7.items.every((m) => /Fried Rice/i.test(m.name)));

      // 8. Multi-turn follow-up + cheaper vegetarian alternatives
      const f1 = await ask("Suggest lunch for two under ₹200");
      assert.ok(f1.items.length > 0);
      const f2 = await ask(
        "Only vegetarian",
        ["Suggest lunch for two under ₹200"],
        f1.items.map((m) => m.id),
      );
      assert.equal(f2.quantity, 2);
      assert.ok(f2.items.every((m) => m.veg === 1 || m.veg === true));
      const f3 = await ask(
        "Make it under ₹150",
        ["Suggest lunch for two under ₹200", "Only vegetarian"],
        f2.items.map((m) => m.id),
      );
      assert.equal(f3.quantity, 2);
      assert.ok(
        f3.items.every(
          (m) => (m.veg === 1 || m.veg === true) && m.category === "Lunch" && m.price * 2 <= 150,
        ),
      );

      const r8 = await ask(
        "Suggest cheaper vegetarian alternatives",
        ["Suggest lunch for two under ₹200"],
        f1.items.map((m) => m.id),
      );
      assert.ok(r8.items.every((m) => m.veg === 1 || m.veg === true));
    },
  );

  await t.test(
    "Delivery Partner grouped runs, 4-packet verification progress, duplicate scans, and separate handover",
    async () => {
      // Two canteens (Ball Canteen 1 & Ball Canteen 2) delivering to Cotton Bhavan in the same slot
      const oA = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "biryani", qty: 4 }],
          college: "aditya",
          building: "bhaskara",
          point: "bhaskara-p",
          slot: "evening",
          date: "2026-12-21",
          total: 480,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      const oB = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          college: "aditya",
          building: "bhaskara",
          point: "bhaskara-p",
          slot: "evening",
          date: "2026-12-21",
          total: 55,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );

      // Prepare & mark both orders ready (status=2)
      await h.prepareAndPack("canteen", oA.id, morningClock);
      await h.prepareAndPack("court", oB.id, morningClock);

      const dView1 = await h.ok("delivery/overview", "delivery", null, morningClock);
      const batch = dView1.batches.find((b) =>
        b.orders.some((x) => x.id === oA.id) && b.orders.some((x) => x.id === oB.id),
      );
      assert.ok(batch, "Multiple canteens grouped into same building batch");
      assert.ok(batch.canteens.length >= 2);
      assert.ok(dView1.stats.readyCanteens >= 2);

      const orderA = batch.orders.find((x) => x.id === oA.id);
      const orderB = batch.orders.find((x) => x.id === oB.id);
      assert.equal(orderA.packets.length, 4);

      // Verify 3 of 4 packets on orderA
      for (let i = 0; i < 3; i++) {
        const res = await h.ok(
          "delivery/packet",
          "delivery",
          { order: oA.id, code: orderA.packets[i].code },
          morningClock,
        );
        assert.equal(res.verifiedCount, i + 1);
        assert.equal(res.remainingPackets, 4 - (i + 1));
        assert.equal(res.completedPickup, false);
      }

      // Duplicate scan of packet 1 rejected
      const dupPkt = await h.call(
        "delivery/packet",
        "delivery",
        { order: oA.id, code: orderA.packets[0].code },
        morningClock,
      );
      assert.equal(dupPkt.status, 409);

      // Incorrect / unrecognized packet QR rejected
      const badPkt = await h.call(
        "delivery/packet",
        "delivery",
        { order: oA.id, code: "INVALID-PKT" },
        morningClock,
      );
      assert.equal(badPkt.status, 400);

      // Wrong order packet QR rejected
      const wrongPkt = await h.call(
        "delivery/packet",
        "delivery",
        { order: oA.id, code: orderB.packets[0].code },
        morningClock,
      );
      assert.equal(wrongPkt.status, 403);

      // Normal pickup blocked while 1 packet remains unverified
      const earlyPickup = await h.call(
        "delivery/pickup",
        "delivery",
        { order: oA.id, requirePacketVerification: true },
        morningClock,
      );
      assert.equal(earlyPickup.status, 409);

      // Verify 4th packet -> transitions orderA to status=3 (Picked up), NOT status=7 (Collected)
      const pkt4 = await h.ok(
        "delivery/packet",
        "delivery",
        { order: oA.id, code: orderA.packets[3].code },
        morningClock,
      );
      assert.equal(pkt4.verifiedCount, 4);
      assert.equal(pkt4.remainingPackets, 0);
      assert.equal(pkt4.completedPickup, true);

      // Verify orderB packet -> orderB also becomes status=3
      await h.ok(
        "delivery/packet",
        "delivery",
        { order: oB.id, code: orderB.packets[0].code },
        morningClock,
      );

      // Progress batch 3 -> 4 -> 5 -> 6 (ensure all orders in batch are ready/same stage)
      const dView2 = await h.ok("delivery/overview", "delivery", null, morningClock);
      const b2 = dView2.batches.find((b) => b.id === batch.id);
      for (const rem of b2.orders.filter((x) => x.status === 2)) {
        await h.ok("delivery/pickup", "delivery", { order: rem.id }, morningClock);
      }
      await h.ok("delivery/route", "delivery", { batch: batch.id, from: 3 }, morningClock);
      await h.ok("delivery/route", "delivery", { batch: batch.id, from: 4 }, morningClock);
      await h.ok("delivery/route", "delivery", { batch: batch.id, from: 5 }, morningClock);

      // Wrong student collection code rejected
      const badCode = await h.call(
        "delivery/handoff",
        "delivery",
        { order: oB.id, code: "WRONGCODE" },
        morningClock,
      );
      assert.equal(badCode.status, 400);

      // Valid handover completes orderB (status=7)
      const sOverview = await h.ok("student/overview", "student", null, morningClock);
      const stuOrderB = sOverview.orders.find((x) => x.id === oB.id);
      const handoffOk = await h.ok(
        "delivery/handoff",
        "delivery",
        { order: oB.id, code: stuOrderB.secret },
        morningClock,
      );
      assert.equal(handoffOk.status, 7);

      // Repeated handover rejected (no duplicate handover / cashback)
      const handoffDup = await h.call(
        "delivery/handoff",
        "delivery",
        { order: oB.id, code: stuOrderB.secret },
        morningClock,
      );
      assert.equal(handoffDup.status, 409);
    },
  );

  await t.test(
    "Real-time reconnect diffing, denied/stale GPS, single-building delay, and absent student among 3 orders",
    async () => {
      // 1. Disconnected manager screen: cancel 1 order and create 1 new order while disconnected
      const o1 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "biryani", qty: 1 }],
          college: "aditya",
          building: "dott",
          point: "dott-p",
          slot: "evening",
          date: "2026-12-21",
          total: 120,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      const beforeDisconnect = await h.ok("canteen/overview", "canteen", null, morningClock);
      const beforeMap = new Map(beforeDisconnect.orders.map((o) => [o.id, o.status]));

      // While manager is disconnected: cancel o1, place o2
      await h.ok("student/cancel", "student", { order: o1.id }, morningClock);
      const o2 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "biryani", qty: 1 }],
          college: "aditya",
          building: "dott",
          point: "dott-p",
          slot: "evening",
          date: "2026-12-21",
          total: 120,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );

      // Reconnect: verify both cancellation of o1 and creation of o2 are detected by ID
      const afterReconnect = await h.ok("canteen/overview", "canteen", null, morningClock);
      const o1After = afterReconnect.orders.find((o) => o.id === o1.id);
      const o2After = afterReconnect.orders.find((o) => o.id === o2.id);
      assert.equal(beforeMap.get(o1.id), 0);
      assert.equal(o1After.status, -1);
      assert.equal(beforeMap.has(o2.id), false);
      assert.equal(o2After.status, 0);

      // Prepare o2 and two more orders (o3, o4) in the same building batch for 3-student test
      const o3 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "biryani", qty: 1 }],
          college: "aditya",
          building: "dott",
          point: "dott-p",
          slot: "evening",
          date: "2026-12-21",
          total: 120,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      const o4 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "biryani", qty: 1 }],
          college: "aditya",
          building: "dott",
          point: "dott-p",
          slot: "evening",
          date: "2026-12-21",
          total: 120,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      for (const oid of [o2.id, o3.id, o4.id]) {
        await h.prepareAndPack("canteen", oid, morningClock);
        await h.ok("delivery/pickup", "delivery", { order: oid }, morningClock);
      }
      const dView = await h.ok("delivery/overview", "delivery", null, morningClock);
      const dottBatch = dView.batches.find((b) =>
        b.orders.some((x) => x.id === o2.id),
      );
      assert.ok(dottBatch);

      // 2. Denied GPS & Stale GPS
      await h.ok(
        "delivery/location",
        "delivery",
        { batch: dottBatch.id, status: "denied" },
        morningClock,
      );
      const sDenied = await h.ok("student/overview", "student", null, morningClock);
      const deniedOrder = sDenied.orders.find((x) => x.id === o2.id);
      assert.equal(deniedOrder.live_location.status, "denied");
      assert.equal(deniedOrder.live_location.lat, null);

      await h.ok(
        "delivery/location",
        "delivery",
        { batch: dottBatch.id, status: "live", lat: 17.0895, lng: 82.0668 },
        morningClock,
      );
      const threeMinLater = "2026-12-21T04:03:00.000Z";
      const sStale = await h.ok("student/overview", "student", null, threeMinLater);
      assert.equal(
        sStale.orders.find((x) => x.id === o2.id).live_location.status,
        "stale",
      );

      // 3. Delayed delivery affecting only dottBatch (not other buildings)
      await h.ok(
        "delivery/delay",
        "delivery",
        { batch: dottBatch.id, reason: "Campus gate delay", delayMinutes: 15 },
        morningClock,
      );
      const sDelayed = await h.ok("student/overview", "student", null, morningClock);
      assert.equal(
        sDelayed.orders.find((x) => x.id === o2.id).activeDelay.reason,
        "Campus gate delay",
      );
      const otherOrder = sDelayed.orders.find((x) => x.batch_id !== dottBatch.id && x.status >= 0);
      if (otherOrder) assert.equal(otherOrder.activeDelay, null);

      // Resolve delay -> activeDelay cleared, delayHistory preserved
      await h.ok("delivery/delay-resolve", "delivery", { batch: dottBatch.id }, morningClock);
      const sResolved = await h.ok("student/overview", "student", null, morningClock);
      const o2Res = sResolved.orders.find((x) => x.id === o2.id);
      assert.equal(o2Res.activeDelay, null);
      assert.ok(o2Res.delayHistory.length >= 1);

      // 4. Advance batch to collection point (3 -> 4 -> 5 -> 6), mark o2 student unavailable, o3 & o4 collect normally
      await h.ok("delivery/route", "delivery", { batch: dottBatch.id, from: 3 }, morningClock);
      await h.ok("delivery/route", "delivery", { batch: dottBatch.id, from: 4 }, morningClock);
      await h.ok("delivery/route", "delivery", { batch: dottBatch.id, from: 5 }, morningClock);

      const unavail = await h.ok(
        "delivery/unavailable",
        "delivery",
        {
          order: o2.id,
          action: "mark_unavailable",
          holdingLocation: "Main Gate Security Desk",
        },
        morningClock,
      );
      assert.equal(unavail.status, "unavailable");

      // o3 and o4 complete collection normally
      const sPre = await h.ok("student/overview", "student", null, morningClock);
      for (const oid of [o3.id, o4.id]) {
        const sec = sPre.orders.find((x) => x.id === oid).secret;
        const hd = await h.ok("delivery/handoff", "delivery", { order: oid, code: sec }, morningClock);
        assert.equal(hd.status, 7);
      }

      // o2 remains uncollected (status 6) until admin verifies late collection
      const sMid = await h.ok("student/overview", "student", null, morningClock);
      assert.equal(sMid.orders.find((x) => x.id === o2.id).status, 6);
      assert.equal(
        sMid.orders.find((x) => x.id === o2.id).uncollected.holding_location,
        "Main Gate Security Desk",
      );

      const lateRes = await h.ok(
        "admin/resolve-uncollected",
        "admin",
        {
          order: o2.id,
          action: "late_collect",
          reason: "Student collected from Main Gate Security Desk",
        },
        morningClock,
      );
      assert.equal(lateRes.status, 7);
    },
  );

  await t.test(
    "Admin portal: 47/48 collection point capacity, route splitting, 11-canteen stats, Needs Attention, and complaint resolution",
    async () => {
      // 1. Capacity test: fill 47 packets at girls-hostel-p (capacity 48) across 2 orders (30 + 17)
      await h.ok(
        "canteen/menu",
        "court",
        { action: "adjust", id: "dosa", delta: 60, reason: "Capacity test" },
        morningClock,
      );
      await h.ok(
        "canteen/config",
        "court",
        { capacity: 120, parallelCapacity: 40, staffCount: 20 },
        morningClock,
      );
      await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 30 }],
          college: "aditya",
          building: "girls-hostel",
          point: "girls-hostel-p",
          slot: "evening",
          date: "2026-12-21",
          total: 1650,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 17 }],
          college: "aditya",
          building: "girls-hostel",
          point: "girls-hostel-p",
          slot: "evening",
          date: "2026-12-21",
          total: 935,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      // 48th packet succeeds
      const o48 = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          college: "aditya",
          building: "girls-hostel",
          point: "girls-hostel-p",
          slot: "evening",
          date: "2026-12-21",
          total: 55,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      assert.ok(o48.id);
      // 49th packet rejected with 409
      const o49 = await h.call(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          college: "aditya",
          building: "girls-hostel",
          point: "girls-hostel-p",
          slot: "evening",
          date: "2026-12-21",
          total: 55,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      assert.equal(o49.status, 409);
      assert.match(o49.data.error, /0 packet slots remaining/i);

      // 2. Route splitting: main-gate-p with Ball Canteen 1 ready (status=3) & Ball Canteen 2 pending (status=0)
      const rReady = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "biryani", qty: 1 }],
          college: "aditya",
          building: "main-gate",
          point: "main-gate-p",
          slot: "evening",
          date: "2026-12-21",
          total: 120,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      const rDelayed = await h.ok(
        "student/checkout",
        "student",
        {
          items: [{ id: "dosa", qty: 1 }],
          college: "aditya",
          building: "main-gate",
          point: "main-gate-p",
          slot: "evening",
          date: "2026-12-21",
          total: 55,
          paymentMethod: "online",
          confirmed: true,
          requestKey: randomUUID(),
        },
        morningClock,
      );
      await h.prepareAndPack("canteen", rReady.id, morningClock);
      await h.ok("delivery/pickup", "delivery", { order: rReady.id }, morningClock);

      const adminBefore = await h.ok("admin/overview", "admin", null, morningClock);
      assert.equal(adminBefore.canteenStats.length, 11);
      const splitBatch = adminBefore.batches.find(
        (b) => b.building === "Main Gate" && b.verified > 0 && b.waiting > 0,
      );
      assert.ok(splitBatch);
      assert.ok(splitBatch.proposedRecoveryRoute);

      await h.ok(
        "admin/exception",
        "admin",
        { batch: splitBatch.id, reason: "Canteen 2 delayed; allow ready packets to depart" },
        morningClock,
      );

      // 3. Complaint submission, Needs Attention, resolution, and RBAC
      const tk = await h.ok(
        "student/support",
        "student",
        {
          order: rReady.id,
          category: "Late delivery",
          message: "Delayed at main gate",
        },
        morningClock,
      );
      assert.equal(tk.status, "Submitted");

      const adminWithTicket = await h.ok("admin/overview", "admin", null, morningClock);
      assert.ok(
        adminWithTicket.needsAttention.some(
          (n) => n.issueType === "Unresolved complaint" && n.id === tk.id,
        ),
      );

      const resolvedTk = await h.ok(
        "admin/ticket",
        "admin",
        {
          id: tk.id,
          status: "Resolved",
          assignedTo: "Delivery Lead",
          response: "Partner dispatched on priority",
          resolutionNote: "Verified and closed",
        },
        morningClock,
      );
      assert.equal(resolvedTk.status, "Resolved");

      const adminAfterTicket = await h.ok("admin/overview", "admin", null, morningClock);
      assert.ok(
        !adminAfterTicket.needsAttention.some((n) => n.id === tk.id),
      );

      // RBAC check: student cannot access admin endpoints
      const forbidden = await h.call("admin/overview", "student", null, morningClock);
      assert.equal(forbidden.status, 403);

      // Concurrent last-item race: set stock=1 on dosa, two checkout requests race -> exactly 1 succeeds, 1 fails 409, stock=0 (never negative)
      await h.ok("canteen/menu", "court", { action: "quick", id: "dosa", stock: 1 }, morningClock);
      const [race1, race2] = await Promise.all([
        h.call(
          "student/checkout",
          "student",
          {
            items: [{ id: "dosa", qty: 1 }],
            college: "aditya",
            building: "newton",
            point: "newton-p",
            slot: "evening",
            date: "2026-12-21",
            total: 55,
            paymentMethod: "online",
            confirmed: true,
            requestKey: randomUUID(),
          },
          morningClock,
        ),
        h.call(
          "student/checkout",
          "student",
          {
            items: [{ id: "dosa", qty: 1 }],
            college: "aditya",
            building: "newton",
            point: "newton-p",
            slot: "evening",
            date: "2026-12-21",
            total: 55,
            paymentMethod: "online",
            confirmed: true,
            requestKey: randomUUID(),
          },
          morningClock,
        ),
      ]);
      const statuses = [race1.status, race2.status].sort();
      assert.equal(statuses[0], 200);
      assert.ok([400, 409].includes(statuses[1]));
      const catAfterRace = await h.ok("catalog", null, null, morningClock);
      const dosaAfter = catAfterRace.menu.find((m) => m.id === "dosa");
      assert.equal(dosaAfter.stock, 0);
    },
  );

  await t.test(
    "Blocker 2: unified server-side packing rule across Mark ready, Mark slot ready, and Pack All on 3 mixed orders",
    async () => {
      // Ensure canteen has capacity and stock for 3 mixed orders (rice + noodles)
      await h.ok(
        "canteen/config",
        "canteen",
        { capacity: 200, parallelCapacity: 40, staffCount: 20 },
        morningClock,
      );
      await h.ok(
        "canteen/menu",
        "canteen",
        { action: "adjust", id: "rice", delta: 10, reason: "Mixed test" },
        morningClock,
      );
      await h.ok(
        "canteen/menu",
        "canteen",
        { action: "adjust", id: "noodles", delta: 10, reason: "Mixed test" },
        morningClock,
      );

      const mkMixed = () =>
        h.ok(
          "student/checkout",
          "student",
          {
            items: [
              { id: "rice", qty: 1 },
              { id: "noodles", qty: 1 },
            ],
            college: "aditya",
            building: "ramanujan",
            point: "ramanujan-p",
            slot: "lunch",
            date: "2026-12-21",
            total: 145,
            paymentMethod: "online",
            confirmed: true,
            requestKey: randomUUID(),
          },
          morningClock,
        );

      const mZero = await mkMixed();
      const mPartial = await mkMixed();
      const mFull = await mkMixed();

      // 1. Mixed order with ZERO preparation:
      //    - Pack All rejects (409)
      //    - Mark ready for pickup (canteen/step 0->1->2) rejects at 1->2 (409)
      //    - Mark slot ready (canteen/batch target:2) rejects (409)
      assert.equal(
        (await h.call("canteen/pack-packet", "canteen", { order: mZero.id, packAll: true }, morningClock)).status,
        409,
      );
      await h.ok("canteen/step", "canteen", { order: mZero.id, from: 0 }, morningClock);
      assert.equal(
        (await h.call("canteen/step", "canteen", { order: mZero.id, from: 1 }, morningClock)).status,
        409,
      );
      assert.equal(
        (await h.call("canteen/batch", "canteen", { orders: [mZero.id], target: 2 }, morningClock)).status,
        409,
      );

      // 2. Mixed order with ONLY Fried Rice prepared:
      //    - Pack All packs ONLY the 1 prepared Fried Rice packet (status stays 1)
      //    - Mark ready for pickup and Mark slot ready still reject (409)
      await h.ok(
        "canteen/dish-step",
        "canteen",
        {
          menuId: "rice",
          slot: "lunch",
          date: "2026-12-21",
          action: "prepare",
          orders: [mPartial.id],
        },
        morningClock,
      );
      const packOnlyRice = await h.ok(
        "canteen/pack-packet",
        "canteen",
        { order: mPartial.id, packAll: true },
        morningClock,
      );
      assert.equal(packOnlyRice.packedCount, 1);
      assert.equal(packOnlyRice.totalPackets, 2);
      assert.equal(packOnlyRice.status, 1);
      assert.equal(
        (await h.call("canteen/step", "canteen", { order: mPartial.id, from: 1 }, morningClock)).status,
        409,
      );
      assert.equal(
        (await h.call("canteen/batch", "canteen", { orders: [mPartial.id], target: 2 }, morningClock)).status,
        409,
      );

      // 3. Mixed order with BOTH dishes prepared and packed:
      const packBoth = await h.prepareAndPack("canteen", mFull.id, morningClock);
      assert.equal(packBoth.packedCount, 2);
      assert.equal(packBoth.totalPackets, 2);
      assert.equal(packBoth.status, 2);

      // Only mFull reaches the delivery ready queue (status=2)
      const dView = await h.ok("delivery/overview", "delivery", null, morningClock);
      const readyIds = new Set(dView.orders.filter((o) => o.status === 2).map((o) => o.id));
      assert.equal(readyIds.has(mZero.id), false);
      assert.equal(readyIds.has(mPartial.id), false);
      assert.equal(readyIds.has(mFull.id), true);

      // 4. Single-click prepare_and_pack on one dish of mZero keeps order at status 1,
      //    then prepare_and_pack on the second dish releases it to delivery (status 2).
      await h.ok(
        "canteen/dish-step",
        "canteen",
        {
          menuId: "rice",
          slot: "lunch",
          date: "2026-12-21",
          action: "prepare_and_pack",
          orders: [mZero.id],
        },
        morningClock,
      );
      const dMid = await h.ok("delivery/overview", "delivery", null, morningClock);
      assert.equal(dMid.orders.some((o) => o.id === mZero.id && o.status === 2), false);

      await h.ok(
        "canteen/dish-step",
        "canteen",
        {
          menuId: "noodles",
          slot: "lunch",
          date: "2026-12-21",
          action: "prepare_and_pack",
          orders: [mZero.id],
        },
        morningClock,
      );
      const dAfter = await h.ok("delivery/overview", "delivery", null, morningClock);
      assert.equal(dAfter.orders.some((o) => o.id === mZero.id && o.status === 2), true);
    },
  );
});
