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
  Problem,
  type Row,
} from "./db";
import { emitOrderEvent } from "./realtime";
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
  check(
    date === clock().day,
    "Choose today's service date.",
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
  if (prior)
    stmts.push(
      ...refund(db, u, prior, t, "student", "Replaced by updated order"),
    );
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
      "INSERT INTO orders(id,student_id,vendor_id,batch_id,status,total,secret,request_key,note,created_at,updated_at,payment_method,payment_status) VALUES(?,?,?,?,0,?,?,?,?,?,?,?,?)",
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
      "paid",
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
  emitOrderEvent(
    "payment_confirmed",
    {
      orderId: id,
      batchId: batch,
      status: 0,
      paymentStatus: "paid",
      eventTime: t,
    },
    { studentId: u.id, vendorId: v, partnerId: "delivery" },
  );
  return { id, status: 0, payment_status: "paid" };
}
export async function cancel(
  db: D1Database,
  u: Row,
  id: string,
  reasonInput = "",
) {
  const o = await one(
    db,
    "SELECT o.*,b.partner_id FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=? AND o.student_id=?",
    id,
    u.id,
  );
  check(o, "Order unavailable.", 404);
  if (o.status === -1) {
    return {
      id: o.id,
      status: -1,
      payment_status: o.payment_status,
      alreadyCancelled: true,
    };
  }
  const t = now();
  if (o.status !== 0) {
    const msg =
      o.status >= 3
        ? "Cannot cancel after delivery partner pickup."
        : "Only your confirmed, unprepared orders can be cancelled.";
    await q(
      db,
      "INSERT INTO notifications VALUES(?,?,?,?,?)",
      uid("N"),
      u.id,
      o.id,
      "Cancellation refused: " + msg,
      t,
    ).run();
    emitOrderEvent(
      "cancellation_refused",
      {
        orderId: o.id,
        status: o.status,
        paymentStatus: o.payment_status,
        eventTime: t,
      },
      { studentId: u.id },
    );
    throw new Problem(409, msg);
  }
  const reason = str(reasonInput, 200) || "Cancelled by student";
  const refundStatus =
    o.payment_method === "online" ? "refund_pending" : "refunded";
  const note =
    o.payment_method === "online"
      ? "Order cancelled. Demo online refund is pending (no live payment provider)."
      : "Order cancelled and refunded to your Campus Pass.";
  await atomic(db, [
    ...refund(db, u, o, t, "student", reason),
    q(
      db,
      "INSERT INTO notifications VALUES(?,?,?,?,?)",
      uid("N"),
      u.id,
      o.id,
      note,
      t,
    ),
  ]);
  emitOrderEvent(
    "order_cancelled",
    {
      orderId: o.id,
      batchId: o.batch_id,
      status: -1,
      paymentStatus: refundStatus,
      eventTime: t,
    },
    { studentId: u.id, vendorId: o.vendor_id, partnerId: o.partner_id },
  );
  return {
    id: o.id,
    status: -1,
    payment_status: refundStatus,
    alreadyCancelled: false,
  };
}
export async function rechargePass(db: D1Database, u: Row, p: Row) {
  const mode = p.mode === "first" ? "first" : "topup";
  const channelMap: Record<string, string> = {
    upi: "UPI",
    card: "Card",
    netbanking: "Net Banking",
  };
  const channelKey = str(p.channel || "upi").toLowerCase();
  const channel = channelMap[channelKey] || "UPI";
  const claimId = "firstpass-" + u.id;
  const claimed = await one(db, "SELECT id FROM ledger WHERE id=?", claimId);
  const t = now();
  if (mode === "first") {
    check(
      !claimed,
      "First Student Pass offer has already been claimed.",
      409,
    );
    const reason = `Campus Food Pass activated via ${channel} (₹1,000 paid + ₹200 free)`;
    await atomic(db, [
      guard(db, "NOT EXISTS(SELECT 1 FROM ledger WHERE id=?)", claimId),
      q(db, "UPDATE passes SET balance=balance+1200 WHERE user_id=?", u.id),
      q(
        db,
        "INSERT INTO ledger SELECT ?,?,NULL,1200,balance,?,? FROM passes WHERE user_id=?",
        claimId,
        u.id,
        reason,
        t,
        u.id,
      ),
    ]);
    const row = await one(db, "SELECT balance FROM passes WHERE user_id=?", u.id);
    return {
      id: claimId,
      paid: 1000,
      credited: 1200,
      bonus: 200,
      channel,
      balance: Number(row?.balance || 1200),
    };
  }
  check(
    claimed,
    "Buy your First Student Pass (₹1,000 for ₹1,200) before recharging.",
  );
  const amount = integer(Number(p.amount), 50, 5000);
  const bonus = amount >= 1000 ? 100 : amount >= 500 ? 25 : 0;
  const credited = amount + bonus;
  const txnId = uid("T");
  const reason = bonus
    ? `Campus Food Pass recharge via ${channel} (₹${amount} paid + ₹${bonus} bonus)`
    : `Campus Food Pass recharge via ${channel}`;
  await atomic(db, [
    q(
      db,
      "UPDATE passes SET balance=balance+? WHERE user_id=?",
      credited,
      u.id,
    ),
    q(
      db,
      "INSERT INTO ledger SELECT ?,?,NULL,?,balance,?,? FROM passes WHERE user_id=?",
      txnId,
      u.id,
      credited,
      reason,
      t,
      u.id,
    ),
  ]);
  const row = await one(db, "SELECT balance FROM passes WHERE user_id=?", u.id);
  return {
    id: txnId,
    paid: amount,
    credited,
    bonus,
    channel,
    balance: Number(row?.balance || 0),
  };
}
function refund(
  db: D1Database,
  u: Row,
  o: Row,
  t: string,
  actor = "system",
  reason = "Cancelled",
) {
  const id = o.id;
  const refundStatus =
    o.payment_method === "online" ? "refund_pending" : "refunded";
  const stmts = [
    guard(db, "EXISTS(SELECT 1 FROM orders WHERE id=? AND status=0)", id),
    q(
      db,
      "UPDATE orders SET status=-1,updated_at=?,payment_status=?,cancelled_by=?,cancel_reason=?,refund_at=? WHERE id=?",
      t,
      refundStatus,
      actor,
      reason,
      t,
      id,
    ),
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
    "SELECT o.id,o.status,o.student_id,o.vendor_id,o.batch_id,o.payment_status,b.partner_id FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=? AND o.vendor_id=?",
    str(p.order),
    u.vendor_id,
  );
  check(
    o && [0, 1].includes(o.status) && p.from === o.status,
    "This packet is no longer at that kitchen step.",
    409,
  );
  const t = now();
  const next = o.status + 1;
  await atomic(db, transition(db, p.order, o.status, next, u.id, t));
  emitOrderEvent(
    next === 2 ? "order_ready" : "kitchen_preparing",
    {
      orderId: o.id,
      batchId: o.batch_id,
      status: next,
      paymentStatus: o.payment_status,
      eventTime: t,
    },
    { studentId: o.student_id, vendorId: o.vendor_id, partnerId: o.partner_id },
  );
}
export async function kitchenStepBatch(db: D1Database, u: Row, p: Row) {
  const target = p.target === 1 ? 1 : 2;
  check(
    Array.isArray(p.orders) && p.orders.length > 0 && p.orders.length <= 100,
    "Select one or more orders to update.",
  );
  const ids = [...new Set(p.orders.map((x: unknown) => str(x)).filter(Boolean))];
  check(ids.length > 0, "Select one or more orders to update.");
  const placeholders = ids.map(() => "?").join(",");
  const rows = await all(
    db,
    `SELECT o.id,o.status,o.student_id,o.vendor_id,o.batch_id,o.payment_status,b.partner_id FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.vendor_id=? AND o.status BETWEEN 0 AND ? AND o.id IN (${placeholders})`,
    u.vendor_id,
    target - 1,
    ...ids,
  );
  check(rows.length > 0, "No matching orders need that update.", 409);
  const t = now();
  const stmts = [];
  for (const o of rows) {
    stmts.push(
      guard(
        db,
        "EXISTS(SELECT 1 FROM orders WHERE id=? AND vendor_id=? AND status=?)",
        o.id,
        u.vendor_id,
        o.status,
      ),
      q(db, "UPDATE orders SET status=?,updated_at=? WHERE id=?", target, t, o.id),
    );
    for (let st = o.status + 1; st <= target; st++) {
      stmts.push(
        q(db, "INSERT INTO events VALUES(?,?,?,?,?)", uid("E"), o.id, st, t, u.id),
      );
    }
  }
  await atomic(db, stmts);
  for (const o of rows) {
    emitOrderEvent(
      target === 2 ? "order_ready" : "kitchen_preparing",
      {
        orderId: o.id,
        batchId: o.batch_id,
        status: target,
        paymentStatus: o.payment_status,
        eventTime: t,
      },
      { studentId: o.student_id, vendorId: o.vendor_id, partnerId: o.partner_id },
    );
  }
  return { updated: rows.length, target };
}
export async function kitchenReject(db: D1Database, u: Row, p: Row) {
  const o = await one(
    db,
    "SELECT o.*,b.partner_id FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=? AND o.vendor_id=?",
    str(p.order),
    u.vendor_id,
  );
  check(o, "Order unavailable.", 404);
  if (o.status === -1) {
    return {
      id: o.id,
      status: -1,
      payment_status: o.payment_status,
      alreadyCancelled: true,
    };
  }
  check(
    o.status === 0,
    "Only newly confirmed orders can be rejected by the kitchen.",
    409,
  );
  const t = now();
  const reason = str(p.reason, 200) || "Rejected by kitchen";
  const refundStatus =
    o.payment_method === "online" ? "refund_pending" : "refunded";
  const note =
    o.payment_method === "online"
      ? "Order rejected by kitchen. Demo online refund is pending."
      : "Order rejected by kitchen; full refund issued to Campus Pass.";
  await atomic(db, [
    ...refund(db, { id: o.student_id }, o, t, "canteen", reason),
    q(
      db,
      "INSERT INTO notifications VALUES(?,?,?,?,?)",
      uid("N"),
      o.student_id,
      o.id,
      note,
      t,
    ),
  ]);
  emitOrderEvent(
    "order_cancelled",
    {
      orderId: o.id,
      batchId: o.batch_id,
      status: -1,
      paymentStatus: refundStatus,
      eventTime: t,
    },
    { studentId: o.student_id, vendorId: o.vendor_id, partnerId: o.partner_id },
  );
  return {
    id: o.id,
    status: -1,
    payment_status: refundStatus,
    alreadyCancelled: false,
  };
}
export async function verifyPacket(db: D1Database, u: Row, p: Row) {
  const code = str(p.code, 100).toUpperCase(),
    row = await one(
      db,
      "SELECT pk.*,o.id AS oid,o.student_id,o.vendor_id,o.batch_id,o.status,o.payment_status,b.partner_id,v.route FROM packets pk JOIN lines l ON pk.line_id=l.id JOIN orders o ON o.id=l.order_id JOIN vendors v ON v.id=o.vendor_id JOIN batches b ON b.id=o.batch_id WHERE pk.code=?",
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
    row.status !== -1,
    "This order was cancelled and cannot be picked up.",
    409,
  );
  check(
    !row.verified_at,
    "This packet has already been picked up.",
    409,
  );
  check(
    row.status === 2,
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
  const updated = await one(db, "SELECT status FROM orders WHERE id=?", row.oid);
  emitOrderEvent(
    updated?.status === 3 ? "agent_pickup" : "packet_verified",
    {
      orderId: row.oid,
      batchId: row.batch_id,
      status: Number(updated?.status ?? row.status),
      paymentStatus: row.payment_status,
      eventTime: t,
    },
    {
      studentId: row.student_id,
      vendorId: row.vendor_id,
      partnerId: row.partner_id,
    },
  );
}
export async function pickupOrder(db: D1Database, u: Row, p: Row) {
  const o = await one(
    db,
    "SELECT o.*,b.partner_id,v.route FROM orders o JOIN batches b ON b.id=o.batch_id JOIN vendors v ON v.id=o.vendor_id WHERE o.id=? AND b.partner_id=?",
    str(p.order),
    u.id,
  );
  check(o, "Assigned order not found.", 404);
  check(
    o.status !== -1,
    "This order was cancelled and cannot be picked up.",
    409,
  );
  check(
    o.status < 3,
    "This order has already been picked up.",
    409,
  );
  check(
    o.status === 2,
    "Order must be marked ready by the canteen before pickup.",
    409,
  );
  const t = now();
  const s = [
    guard(
      db,
      "EXISTS(SELECT 1 FROM orders WHERE id=? AND status=2)",
      o.id,
    ),
  ];
  if (o.route === "gate") {
    check(
      str(p.fromPartner).length > 1,
      "Enter the outside partner reference for the campus gate handover.",
    );
    s.push(
      q(
        db,
        "INSERT OR IGNORE INTO handovers VALUES(?,?,?,?,?)",
        o.id,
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
      "UPDATE packets SET verified_at=COALESCE(verified_at,?),verified_by=COALESCE(verified_by,?) WHERE line_id IN (SELECT id FROM lines WHERE order_id=?)",
      t,
      u.id,
      o.id,
    ),
    ...transition(db, o.id, 2, 3, u.id, t),
  );
  await atomic(db, s);
  emitOrderEvent(
    "agent_pickup",
    {
      orderId: o.id,
      batchId: o.batch_id,
      status: 3,
      paymentStatus: o.payment_status,
      eventTime: t,
    },
    {
      studentId: o.student_id,
      vendorId: o.vendor_id,
      partnerId: o.partner_id,
    },
  );
  return { id: o.id, status: 3 };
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
    "SELECT id,status,student_id,vendor_id,payment_status FROM orders WHERE batch_id=? AND status BETWEEN 0 AND 6",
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
  for (const o of active) {
    emitOrderEvent(
      from === 5 ? "order_ready_to_collect" : "route_progress",
      {
        orderId: o.id,
        batchId: b.id,
        status: from + 1,
        paymentStatus: o.payment_status,
        eventTime: t,
      },
      {
        studentId: o.student_id,
        vendorId: o.vendor_id,
        partnerId: b.partner_id,
      },
    );
  }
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
  emitOrderEvent(
    "order_delivered",
    {
      orderId: o.id,
      batchId: o.batch_id,
      status: 7,
      paymentStatus: o.payment_status,
      eventTime: t,
    },
    { studentId: o.student_id, vendorId: o.vendor_id, partnerId: u.id },
  );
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
  emitOrderEvent(
    "assignment_changed",
    {
      batchId: id,
      eventTime: now(),
    },
    { partnerId: b.partner_id },
  );
}
