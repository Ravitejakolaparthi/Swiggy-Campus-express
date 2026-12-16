import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import app from "../dist/server/index.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const demoDbPath = path.join(root, ".data/demo-campus.sqlite");
mkdirSync(path.dirname(demoDbPath), { recursive: true });

// Remove only the isolated demo database file (never shared/production data)
for (const suffix of ["", "-wal", "-shm"]) {
  if (existsSync(demoDbPath + suffix)) rmSync(demoDbPath + suffix);
}

const db = new DatabaseSync(demoDbPath);
db.exec(
  "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000",
);
db.exec(readFileSync(path.join(root, "drizzle/0000_campus.sql"), "utf8"));

function prepare(text, args = []) {
  return {
    bind(...values) {
      return prepare(text, values);
    },
    async first() {
      return db.prepare(text).get(...args) || null;
    },
    async all() {
      return { results: db.prepare(text).all(...args) };
    },
    run() {
      return db.prepare(text).run(...args);
    },
  };
}

const DB = {
  prepare,
  async batch(stmts) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const out = stmts.map((stmt) => stmt.run());
      db.exec("COMMIT");
      return out;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  },
};

const env = { DB };
const cookies = {};

async function api(method, pathname, role, body) {
  const headers = { "Content-Type": "application/json" };
  if (role && cookies[role]) headers.cookie = cookies[role];
  const res = await app.fetch(
    new Request("http://demo.local/api/" + pathname, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    }),
    env,
  );
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`${pathname} failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return { res, data };
}

async function login(role, email) {
  const { res } = await api("POST", "login", null, {
    email: email || role + "@campus.demo",
    password: "Campus2026!",
  });
  cookies[role] = res.headers.get("set-cookie").split(";")[0];
}

// 1. Trigger schema ensure & seed via catalog endpoint
const { data: cat } = await api("GET", "catalog");
const openSlots = cat.slots.filter((s) => !s.expired);
const mainMenu = cat.menu.filter((m) => m.vendor_id === "main" && m.enabled && m.stock >= 5);
const eligibleSlot =
  openSlots.find(
    (s) =>
      mainMenu.filter((m) => (m.slots || "").split(",").includes(s.id)).length >= 2,
  ) ||
  openSlots[0] ||
  cat.slots.at(-1);
const today = eligibleSlot.date;
const slotId = eligibleSlot.id;
const slotDishes = mainMenu.filter((m) => (m.slots || "").split(",").includes(slotId));
const dish1 = slotDishes[0];
const dish2 = slotDishes[1] || slotDishes[0];

// 2. Sign in demo accounts
await login("student");
await login("canteen");
await login("delivery");
await login("admin");

// 3. Activate student Campus Pass (First Pass: pay ₹1,000 -> get ₹1,200)
try {
  await api("POST", "student/pass", "student", { mode: "first" });
} catch {}

// 4. Create mixed-dish Campus Pass order
await api("POST", "student/checkout", "student", {
  items:
    dish1.id === dish2.id
      ? [{ id: dish1.id, qty: 2 }]
      : [
          { id: dish1.id, qty: 2 },
          { id: dish2.id, qty: 1 },
        ],
  college: "aditya",
  building: "cotton",
  point: "cotton-p",
  slot: slotId,
  date: today,
  total:
    dish1.id === dish2.id
      ? dish1.price * 2
      : dish1.price * 2 + dish2.price,
  note: "Pack chutney separately for 1 portion",
  paymentMethod: "pass",
  confirmed: true,
  requestKey: randomUUID(),
});

// 5. Create an online payment order and cancel it -> pending online refund demo record
const { data: onlineOrd } = await api("POST", "student/checkout", "student", {
  items: [{ id: dish1.id, qty: 1 }],
  college: "aditya",
  building: "bhaskara",
  point: "bhaskara-p",
  slot: slotId,
  date: today,
  total: dish1.price,
  paymentMethod: "online",
  simulateOutcome: "success",
  confirmed: true,
  requestKey: randomUUID(),
});
await api("POST", "student/cancel", "student", {
  order: onlineOrd.id,
  reason: "Demo pending online refund",
});

// 6. Create an order that advances to delivery & reports a simulated delay
const { data: delayedOrd } = await api("POST", "student/checkout", "student", {
  items: [{ id: dish1.id, qty: 2 }],
  college: "aditya",
  building: "kl-rao",
  point: "kl-rao-p",
  slot: slotId,
  date: today,
  total: dish1.price * 2,
  paymentMethod: "pass",
  confirmed: true,
  requestKey: randomUUID(),
});
await api("POST", "canteen/dish-step", "canteen", {
  menuId: dish1.id,
  slot: slotId,
  date: today,
  action: "prepare",
  orders: [delayedOrd.id],
});
await api("POST", "canteen/pack-packet", "canteen", {
  order: delayedOrd.id,
  packAll: true,
});
await api("POST", "delivery/pickup", "delivery", { order: delayedOrd.id });

const { data: delView } = await api("GET", "delivery/overview", "delivery");
const delayedBatch = delView.batches.find((b) =>
  b.orders.some((o) => o.id === delayedOrd.id),
);
if (delayedBatch) {
  await api("POST", "delivery/delay", "delivery", {
    batch: delayedBatch.id,
    reason: "Heavy campus movement",
    delayMinutes: 10,
    notes: "Demonstration delay alert",
  });
}

db.close();
console.log(`Initialized isolated demo database at ${demoDbPath} for service date ${today} (slot: ${slotId}).`);
