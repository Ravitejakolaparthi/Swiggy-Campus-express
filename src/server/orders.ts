import {
  all,
  one,
  statement as q,
  atomic,
  guard,
  check,
  integer,
  str,
  uid,
  now,
  nextDate,
  clock,
  dayOffset,
  type Row,
} from "./db";
export async function checkout(db: D1Database, u: Row, p: Row) {
  check(
    p.confirmed === true,
    "Confirm the amount and payment method first.",
  );
  check(
    !p.paymentMethod || ["pass", "online"].includes(p.paymentMethod),
    "Choose Campus Pass or Online payment.",
  );
  const paymentMethod = p.paymentMethod === "online" ? "online" : "pass";
  const key = str(p.requestKey, 100);
  check(key.length >= 12, "A checkout reference is required.");
  const existing = await one(
    db,
    "SELECT id FROM orders WHERE student_id=? AND request_key=?",
    u.id,
    key,
  );
  if (existing) return existing;
  check(
    Array.isArray(p.items) && p.items.length > 0 && p.items.length <= 30,
    "Choose between one and thirty menu items.",
  );
  const prior = p.replaceOrder
    ? await one(
        db,
        "SELECT * FROM orders WHERE id=? AND student_id=?",
        str(p.replaceOrder),
        u.id,
      )
    : null;
  if (p.replaceOrder)
    check(
      prior && prior.status === 0,
      "Only a confirmed order can be changed.",
      409,
    );
  const returned = prior
    ? await all(db, "SELECT menu_id,qty FROM lines WHERE order_id=?", prior.id)
    : [];
  const seen = new Set<string>();
  const items: Row[] = [];
  let total = 0,
    units = 0;
  const slot = await one(db, "SELECT * FROM slots WHERE id=?", str(p.slot));
  check(slot, "Choose a lunch slot.");
  const point = await one(
    db,
    "SELECT p.* FROM points p JOIN buildings b ON p.building_id=b.id WHERE p.id=? AND b.id=? AND b.college_id=?",
    str(p.point),
    str(p.building),
    str(p.college),
  );
  check(point, "Choose a collection point in your building.");
  const date = str(p.date);
  const earliest = nextDate(slot.cutoff);
  check(
    date >= earliest && [clock().day, dayOffset(clock().day, 1)].includes(date),
    "The ordering deadline has passed. Choose the next service date.",
  );
  for (const line of p.items) {
    const id = str(line.id),
      qty = integer(line.qty, 1, 30);
    check(!seen.has(id), "Duplicate menu item.");
    seen.add(id);
    const dish = await one(
      db,
      "SELECT * FROM menu WHERE id=? AND enabled=1 AND archived=0",
      id,
    );
    check(
      dish &&
        dish.stock + Number(returned.find((l) => l.menu_id === id)?.qty || 0) >=
          qty &&
        dish.slots.split(",").includes(slot.id),
      "A selected item is unavailable for this slot.",
      409,
    );
    check(
      !items.length || items[0].vendor_id === dish.vendor_id,
      "Each order is packed by one kitchen. Check out this vendor first.",
    );
    items.push({ ...dish, qty });
    total += dish.price * qty;
    units += qty;
  }
  check(
    total === p.total,
    "Prices have changed. Review the current total before confirming.",
    409,
  );
  const v = items[0].vendor_id,
    id = "CE-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
    base = date + "-" + slot.id + "-" + point.id,
    t = now(),
    stmts = [];
  const open = await one(
    db,
    "SELECT id FROM batches WHERE point_id=? AND slot_id=? AND service_date=? AND departed=0 AND exception IS NULL ORDER BY rowid DESC LIMIT 1",
    point.id,
    slot.id,
    date,
  );
  const waves = await one(
    db,
    "SELECT count(*) n FROM batches WHERE point_id=? AND slot_id=? AND service_date=?",
    point.id,
    slot.id,
    date,
  );
  const batch = open?.id || (waves?.n ? base + "-R" + (waves.n + 1) : base);
  if (prior) stmts.push(...refund(db, u, prior, t));
  stmts.push(
    q(
      db,
      "INSERT OR IGNORE INTO batches(id,point_id,slot_id,service_date,partner_id) VALUES(?,?,?,?,'delivery')",
      batch,
      point.id,
      slot.id,
      date,
    ),
  );
  stmts.push(guard(db, "(SELECT departed FROM batches WHERE id=?)=0", batch));
  const capacity =
    "SELECT coalesce(sum(l.qty),0) FROM lines l JOIN orders o ON o.id=l.order_id JOIN batches b ON b.id=o.batch_id WHERE o.status BETWEEN 0 AND 6 AND b.service_date=? AND b.slot_id=? AND ";
  stmts.push(
    guard(
      db,
      "(" +
        capacity +
        "b.point_id=?) + ? <= (SELECT capacity FROM points WHERE id=?)",
      date,
      slot.id,
      point.id,
      units,
      point.id,
    ),
  );
  stmts.push(
    guard(
      db,
      "(" +
        capacity +
        "o.vendor_id=?) + ? <= (SELECT capacity FROM vendors WHERE id=?)",
      date,
      slot.id,
      v,
      units,
      v,
    ),
  );
  if (paymentMethod === "pass")
    stmts.push(
      q(db, "UPDATE passes SET balance=balance-? WHERE user_id=?", total, u.id),
    );
  stmts.push(
    q(
      db,
      "INSERT INTO orders(id,student_id,vendor_id,batch_id,status,total,secret,request_key,note,created_at,updated_at,payment_method) VALUES(?,?,?,?,0,?,?,?,?,?,?,?)",
      id,
      u.id,
      v,
      batch,
      total,
      crypto.randomUUID().slice(0, 8).toUpperCase(),
      key,
      str(p.note, 220),
      t,
      t,
      paymentMethod,
    ),
  );
  for (const d of items) {
    const l = uid("L");
    stmts.push(
      guard(
        db,
        "EXISTS(SELECT 1 FROM menu WHERE id=? AND price=? AND enabled=1 AND archived=0 AND instr(','||slots||',',','||?||',')>0)",
        d.id,
        d.price,
        slot.id,
      ),
      q(db, "UPDATE menu SET stock=stock-? WHERE id=?", d.qty, d.id),
      q(
        db,
        "INSERT INTO lines VALUES(?,?,?,?,?,?,?)",
        l,
        id,
        d.id,
        d.name,
        d.price,
        d.qty,
        d.prep,
      ),
    );
    for (let i = 0; i < d.qty; i++)
      stmts.push(
        q(
          db,
          "INSERT INTO packets(code,line_id) VALUES(?,?)",
          id + "-" + (items.indexOf(d) + 1) + "-" + (i + 1),
          l,
        ),
      );
  }
  if (paymentMethod === "pass")
    stmts.push(
      q(
        db,
        "INSERT INTO ledger SELECT ?,?,?,?,balance,'Campus lunch',? FROM passes WHERE user_id=?",
        uid("T"),
        u.id,
        id,
        -total,
        t,
        u.id,
      ),
    );
  stmts.push(
    q(db, "INSERT INTO events VALUES(?,?,0,?,?)", uid("E"), id, t, u.id),
    q(
      db,
      "UPDATE users SET building_id=?,slot_id=? WHERE id=?",
      point.building_id,
      slot.id,
      u.id,
    ),
  );
  try {
    await atomic(db, stmts);
  } catch (e) {
    const done = await one(
      db,
      "SELECT id FROM orders WHERE student_id=? AND request_key=?",
      u.id,
      key,
    );
    if (done) return done;
    throw e;
  }
  return { id };
}
export async function cancel(db: D1Database, u: Row, id: string) {
  const o = await one(
    db,
    "SELECT * FROM orders WHERE id=? AND student_id=?",
    id,
    u.id,
  );
  check(
    o && o.status === 0,
    "Only your confirmed, unprepared orders can be cancelled.",
    409,
  );
  await atomic(db, refund(db, u, o, now()));
}
export async function rechargePass(db: D1Database, u: Row, p: Row) {
  const mode = p.mode === "first" ? "first" : "topup";
  const claimId = "firstpass-" + u.id;
  const claimed = await one(db, "SELECT id FROM ledger WHERE id=?", claimId);
  const t = now();
  if (mode === "first") {
    check(
      !claimed,
      "First Student Pass offer has already been claimed.",
      409,
    );
    await atomic(db, [
      guard(db, "NOT EXISTS(SELECT 1 FROM ledger WHERE id=?)", claimId),
      q(db, "UPDATE passes SET balance=balance+1000 WHERE user_id=?", u.id),
      q(
        db,
        "INSERT INTO ledger SELECT ?,?,NULL,1000,balance,'Student Pass first claim (₹900 paid + ₹100 free)',? FROM passes WHERE user_id=?",
        claimId,
        u.id,
        t,
        u.id,
      ),
    ]);
    return { paid: 900, credited: 1000, bonus: 100 };
  }
  check(
    claimed,
    "Claim your First Student Pass (₹900 for ₹1,000) before recharging.",
  );
  const amount = integer(Number(p.amount), 50, 5000);
  await atomic(db, [
    q(db, "UPDATE passes SET balance=balance+? WHERE user_id=?", amount, u.id),
    q(
      db,
      "INSERT INTO ledger SELECT ?,?,NULL,?,balance,'Student Pass recharge',? FROM passes WHERE user_id=?",
      uid("T"),
      u.id,
      amount,
      t,
      u.id,
    ),
  ]);
  return { paid: amount, credited: amount, bonus: 0 };
}
function refund(db: D1Database, u: Row, o: Row, t: string) {
  const id = o.id;
  const stmts = [
    guard(db, "EXISTS(SELECT 1 FROM orders WHERE id=? AND status=0)", id),
    q(db, "UPDATE orders SET status=-1,updated_at=? WHERE id=?", t, id),
    q(
      db,
      "UPDATE menu SET stock=stock+(SELECT sum(qty) FROM lines WHERE order_id=? AND menu_id=menu.id) WHERE id IN(SELECT menu_id FROM lines WHERE order_id=?)",
      id,
      id,
    ),
  ];
  if (o.payment_method !== "online")
    stmts.push(
      q(db, "UPDATE passes SET balance=balance+? WHERE user_id=?", o.total, u.id),
      q(
        db,
        "INSERT INTO ledger SELECT ?,?,?,?,balance,'Cancellation refund',? FROM passes WHERE user_id=?",
        uid("T"),
        u.id,
        id,
        o.total,
        t,
        u.id,
      ),
    );
  stmts.push(
    q(db, "INSERT INTO events VALUES(?,?,-1,?,?)", uid("E"), id, t, u.id),
  );
  return stmts;
}
function transition(
  db: D1Database,
  id: string,
  from: number,
  to: number,
  u: string,
  t: string,
) {
  return [
    guard(db, "EXISTS(SELECT 1 FROM orders WHERE id=? AND status=?)", id, from),
    q(db, "UPDATE orders SET status=?,updated_at=? WHERE id=?", to, t, id),
    q(db, "INSERT INTO events VALUES(?,?,?,?,?)", uid("E"), id, to, t, u),
  ];
}
export async function kitchenStep(db: D1Database, u: Row, p: Row) {
  const o = await one(
    db,
    "SELECT status FROM orders WHERE id=? AND vendor_id=?",
    str(p.order),
    u.vendor_id,
  );
  check(
    o && [0, 1].includes(o.status) && p.from === o.status,
    "This packet is no longer at that kitchen step.",
    409,
  );
  await atomic(
    db,
    transition(db, p.order, o.status, o.status + 1, u.id, now()),
  );
}
export async function kitchenReject(db: D1Database, u: Row, p: Row) {
  const o = await one(
    db,
    "SELECT * FROM orders WHERE id=? AND vendor_id=?",
    str(p.order),
    u.vendor_id,
  );
  check(
    o && o.status === 0,
    "Only newly confirmed orders can be rejected by the kitchen.",
    409,
  );
  const t = now();
  await atomic(db, [
    ...refund(db, { id: o.student_id }, o, t),
    q(
      db,
      "INSERT INTO notifications VALUES(?,?,?,?,?)",
      uid("N"),
      o.student_id,
      o.id,
      "Order rejected by kitchen; full refund issued.",
      t,
    ),
  ]);
}
export async function verifyPacket(db: D1Database, u: Row, p: Row) {
  const code = str(p.code, 100).toUpperCase(),
    row = await one(
      db,
      "SELECT pk.*,o.id AS oid,o.vendor_id,o.status,b.partner_id,v.route FROM packets pk JOIN lines l ON pk.line_id=l.id JOIN orders o ON o.id=l.order_id JOIN vendors v ON v.id=o.vendor_id JOIN batches b ON b.id=o.batch_id WHERE pk.code=?",
      code,
    );
  check(
    row &&
      row.oid === p.order &&
      (u.role === "canteen"
        ? row.vendor_id === u.vendor_id
        : row.partner_id === u.id),
    "Packet code does not match the assigned order.",
    403,
  );
  check(
    row.status === 2 && !row.verified_at,
    "Packet must be ready and awaiting verification.",
    409,
  );
  const t = now(),
    s = [
      guard(
        db,
        "EXISTS(SELECT 1 FROM packets WHERE code=? AND verified_at IS NULL)",
        code,
      ),
    ];
  const external = row.route === "gate";
  if (external) {
    check(
      str(p.fromPartner).length > 1,
      "Enter the outside partner reference for the campus gate handover.",
    );
    check(
      u.role === "delivery",
      "The campus partner records the gate handover.",
    );
    s.push(
      q(
        db,
        "INSERT OR IGNORE INTO handovers VALUES(?,?,?,?,?)",
        row.oid,
        str(p.fromPartner),
        u.id,
        "Approved main gate handover",
        t,
      ),
    );
  }
  s.push(
    q(
      db,
      "UPDATE packets SET verified_at=?,verified_by=? WHERE code=?",
      t,
      u.id,
      code,
    ),
  );
  const pending =
    "NOT EXISTS(SELECT 1 FROM packets p JOIN lines l ON p.line_id=l.id WHERE l.order_id=orders.id AND p.verified_at IS NULL)";
  s.push(
    q(
      db,
      "UPDATE orders SET status=3,updated_at=? WHERE id=? AND status=2 AND " +
        pending,
      t,
      row.oid,
    ),
    q(
      db,
      "INSERT OR IGNORE INTO events SELECT ?,id,3,?,? FROM orders WHERE id=? AND status=3",
      uid("E"),
      t,
      u.id,
      row.oid,
    ),
  );
  await atomic(db, s);
}
export async function routeStep(db: D1Database, u: Row, p: Row) {
  const b = await one(
    db,
    "SELECT * FROM batches WHERE id=? AND partner_id=?",
    str(p.batch),
    u.id,
  );
  check(b, "Assigned route unavailable.", 404);
  const from = integer(p.from, 3, 5),
    t = now();
  const active = await all(
    db,
    "SELECT id,status,student_id FROM orders WHERE batch_id=? AND status BETWEEN 0 AND 6",
    b.id,
  );
  check(
    active.length && active.every((o) => o.status === from),
    "Verify every required packet before progressing this route.",
    409,
  );
  const s = [
    guard(
      db,
      "NOT EXISTS(SELECT 1 FROM orders WHERE batch_id=? AND status BETWEEN 0 AND 6 AND status<>?)",
      b.id,
      from,
    ),
  ];
  if (from === 3)
    s.push(q(db, "UPDATE batches SET departed=1 WHERE id=?", b.id));
  for (const o of active) {
    s.push(...transition(db, o.id, from, from + 1, u.id, t));
    if (from === 5)
      s.push(
        q(
          db,
          "INSERT INTO notifications VALUES(?,?,?,?,?)",
          uid("N"),
          o.student_id,
          o.id,
          "Your lunch is ready at your collection point.",
          t,
        ),
      );
  }
  await atomic(db, s);
}
export async function handoff(db: D1Database, u: Row, p: Row) {
  const o = await one(
    db,
    "SELECT o.* FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=? AND b.partner_id=?",
    str(p.order),
    u.id,
  );
  check(
    o && o.status === 6,
    "Order must be ready and awaiting student collection.",
    409,
  );
  const code = str(p.code).toUpperCase();
  check(
    code === o.secret || code === o.id + "/" + o.secret,
    "Student collection code does not match.",
    400,
  );
  const t = now();
  const actions = [
    ...transition(db, o.id, 6, 7, u.id, t),
    q(db, "INSERT INTO verifications VALUES(?,?,?)", o.id, u.id, t),
  ];
  const reward = await one(
    db,
    "SELECT COALESCE(sum(qty),0)*5 amount FROM lines WHERE order_id=? AND menu_id='dosa'",
    o.id,
  );
  if (reward?.amount) {
    actions.push(
      q(
        db,
        "UPDATE passes SET balance=balance+? WHERE user_id=?",
        reward.amount,
        o.student_id,
      ),
      q(
        db,
        "INSERT INTO ledger SELECT ?,?,?,?,balance,'Dosa pass reward',? FROM passes WHERE user_id=?",
        uid("T"),
        o.student_id,
        o.id,
        reward.amount,
        t,
        o.student_id,
      ),
    );
  }
  await atomic(db, actions);
}
export async function defer(db: D1Database, u: Row, p: Row) {
  const reason = str(p.reason, 200);
  check(reason.length >= 5, "Record the reason for the authorized exception.");
  const b = await one(db, "SELECT * FROM batches WHERE id=?", str(p.batch));
  check(b && !b.departed, "Route has already departed.");
  const id = uid("recovery-");
  await atomic(db, [
    guard(
      db,
      "EXISTS(SELECT 1 FROM orders WHERE batch_id=? AND status BETWEEN 0 AND 2) AND EXISTS(SELECT 1 FROM orders WHERE batch_id=? AND status=3)",
      b.id,
      b.id,
    ),
    q(
      db,
      "INSERT INTO batches VALUES(?,?,?,?,?,0,?)",
      id,
      b.point_id,
      b.slot_id,
      b.service_date,
      b.partner_id,
      reason,
    ),
    q(
      db,
      "UPDATE orders SET batch_id=? WHERE batch_id=? AND status BETWEEN 0 AND 2",
      id,
      b.id,
    ),
  ]);
}
