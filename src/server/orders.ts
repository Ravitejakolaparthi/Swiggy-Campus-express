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
  serverNow,
  Problem,
  type Row,
} from "./db";
import { resolveOrderSchedule, statusName } from "../shared";
import { clearLiveLocation, emitOrderEvent } from "./realtime";
import {
  evaluateOrderNow,
  isPausedNow,
  loadAllWorkloads,
} from "./workload";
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
  let prior: Row | null = null;
  let returned: Row[] = [];
  if (p.replaceOrder) {
    prior = await one(
      db,
      "SELECT o.*,b.partner_id,b.service_date FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=? AND o.student_id=?",
      str(p.replaceOrder),
      u.id,
    );
    check(
      prior && prior.status === 0 && prior.service_date >= clock().day,
      "Only today's confirmed, unprepared orders can be modified.",
      409,
    );
    returned = await all(db, "SELECT * FROM lines WHERE order_id=?", prior.id);
  }
  const seen = new Set<string>();
  const items: Row[] = [];
  let total = 0,
    units = 0;
  const isOrderNow = p.orderMode === "now";
  const slotRows = await all(db, "SELECT * FROM slots WHERE id=?", str(p.slot));
  const atNow = serverNow();
  const schedule = resolveOrderSchedule({
    slots: slotRows,
    slotId: str(p.slot),
    requestedDate: str(p.date),
    at: atNow,
  });
  const slot = schedule.slot;
  check(slot, "Choose a lunch slot.");
  if (!isOrderNow) {
    check(
      !schedule.slotExpired,
      "This lunch slot has closed for today. Choose an upcoming slot.",
      409,
    );
  }
  const point = await one(
    db,
    "SELECT p.* FROM points p JOIN buildings b ON p.building_id=b.id WHERE p.id=? AND b.id=? AND b.college_id=?",
    str(p.point),
    str(p.building),
    str(p.college),
  );
  check(point, "Choose a collection point in your building.");
  const date = schedule.serviceDate;
  check(
    schedule.dateMatches,
    "Choose today's service date.",
  );
  const workloads = await loadAllWorkloads(db, atNow);
  const t = now();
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
      dish && !isPausedNow(dish.paused_until, t),
      dish?.paused_until
        ? `${dish.name} is temporarily paused until ${dish.paused_until}.`
        : "A selected item is unavailable for this slot.",
      409,
    );
    check(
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
  const v = items[0].vendor_id;
  const vendorWorkload = workloads[String(v)];
  if (vendorWorkload) {
    check(
      !vendorWorkload.paused,
      vendorWorkload.reason || "This canteen is temporarily paused.",
      409,
    );
    check(
      vendorWorkload.status !== "OVERLOADED",
      `${vendorWorkload.vendorName} is currently overloaded (${vendorWorkload.reason}). Try another canteen or later slot.`,
      409,
    );
  }
  if (isOrderNow) {
    const evalNow = await evaluateOrderNow(
      db,
      {
        items: p.items.map((x: Row) => ({ id: str(x.id), qty: Number(x.qty) })),
        buildingId: str(p.building),
        pointId: point.id,
        slotId: slot.id,
        pickupMode: p.pickupMode === "direct" ? "direct" : "delivery",
        minEatingMin: p.minEatingMin,
        partnerAvailable: p.partnerAvailable,
      },
      atNow,
    );
    check(evalNow.feasible, evalNow.reason, 409);
  }
  const id = "CE-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
    base = date + "-" + slot.id + "-" + point.id,
    stmts = [];
  const simulateOutcome =
    paymentMethod === "online" &&
    (p.simulateOutcome === "failed" || p.simulateOutcome === "pending")
      ? p.simulateOutcome
      : "success";
  if (paymentMethod === "online" && simulateOutcome === "failed") {
    const failRef = "SIM-FAIL-" + crypto.randomUUID().slice(0, 8).toUpperCase();
    await q(
      db,
      "INSERT INTO simulated_payments(request_key,student_id,status,payment_ref,amount,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(request_key) DO UPDATE SET status='failed',payment_ref=excluded.payment_ref,updated_at=excluded.updated_at",
      key,
      u.id,
      "failed",
      failRef,
      total,
      t,
      t,
    ).run();
    throw new Problem(
      402,
      "Simulated online payment failed. No order was placed and no stock was deducted.",
    );
  }
  if (paymentMethod === "online" && simulateOutcome === "pending") {
    const pendRef = "SIM-PEND-" + crypto.randomUUID().slice(0, 8).toUpperCase();
    await q(
      db,
      "INSERT INTO simulated_payments(request_key,student_id,status,payment_ref,amount,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(request_key) DO UPDATE SET status='pending',payment_ref=excluded.payment_ref,updated_at=excluded.updated_at",
      key,
      u.id,
      "pending",
      pendRef,
      total,
      t,
      t,
    ).run();
    return {
      id: null,
      simulated: true,
      payment_status: "pending",
      payment_ref: pendRef,
      requestKey: key,
      message:
        "Simulated online payment is pending. Confirm payment to send this order to the kitchen.",
    };
  }
  const paymentRef =
    paymentMethod === "online"
      ? "SIM-PAY-" + crypto.randomUUID().slice(0, 8).toUpperCase()
      : "PASS-" + id;
  if (paymentMethod === "online") {
    stmts.push(
      q(
        db,
        "INSERT INTO simulated_payments(request_key,student_id,status,payment_ref,amount,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(request_key) DO UPDATE SET status='paid',payment_ref=excluded.payment_ref,updated_at=excluded.updated_at",
        key,
        u.id,
        "paid",
        paymentRef,
        total,
        t,
        t,
      ),
    );
  }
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
  const pointBookedRow = await one(
    db,
    "SELECT coalesce(sum(l.qty),0) n FROM lines l JOIN orders o ON o.id=l.order_id JOIN batches b ON b.id=o.batch_id WHERE o.status BETWEEN 0 AND 6 AND b.service_date=? AND b.slot_id=? AND b.point_id=?",
    date,
    slot.id,
    point.id,
  );
  const pointBooked = Number(pointBookedRow?.n || 0);
  const pointCap = Number(point.capacity || 48);
  const priorPointUnits =
    prior && prior.batch_id === open?.id
      ? (await one(db, "SELECT coalesce(sum(qty),0) n FROM lines WHERE order_id=?", prior.id))
          ?.n || 0
      : 0;
  if (pointBooked - Number(priorPointUnits) + units > pointCap) {
    const remaining = Math.max(0, pointCap - pointBooked + Number(priorPointUnits));
    const altSlots = await all(
      db,
      "SELECT s.id,s.label FROM slots s WHERE s.id<>? AND (? + (SELECT coalesce(sum(l.qty),0) FROM lines l JOIN orders o ON o.id=l.order_id JOIN batches b ON b.id=o.batch_id WHERE o.status BETWEEN 0 AND 6 AND b.service_date=? AND b.slot_id=s.id AND b.point_id=?)) <= ?",
      slot.id,
      units,
      date,
      point.id,
      pointCap,
    );
    const altHint = altSlots.length
      ? ` Try ${altSlots.map((s) => s.label).slice(0, 2).join(" or ")} instead.`
      : " Try another collection point or lunch slot.";
    throw new Problem(
      409,
      `${point.name} only has ${remaining} packet ${remaining === 1 ? "slot" : "slots"} remaining for ${slot.label}.${altHint}`,
    );
  }
  const batch = open?.id || (waves?.n ? base + "-R" + (waves.n + 1) : base);
  if (prior)
    stmts.push(
      ...refund(db, u, prior, t, "student", "Replaced by updated order " + id),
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
      "INSERT INTO orders(id,student_id,vendor_id,batch_id,status,total,secret,request_key,note,created_at,updated_at,payment_method,payment_status,payment_ref) VALUES(?,?,?,?,0,?,?,?,?,?,?,?,?,?)",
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
      paymentRef,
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
        "INSERT INTO lines(id,order_id,menu_id,name,price,qty,prep) VALUES(?,?,?,?,?,?,?)",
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
    notifyStmt(
      db,
      u.id,
      id,
      `Order ${id} confirmed for ${slot.label}.`,
      t,
    ),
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
  const refundRef =
    (o.payment_method === "online" ? "SIM-REF-" : "PASS-REF-") +
    id.slice(-8);
  const refundCompletedAt = o.payment_method === "online" ? null : t;
  const cancelStage = statusName(Number(o.status)) || "Order Confirmed";
  const stmts = [
    guard(
      db,
      "EXISTS(SELECT 1 FROM orders WHERE id=? AND status=0 AND stock_restored=0)",
      id,
    ),
    q(
      db,
      "UPDATE orders SET status=-1,updated_at=?,payment_status=?,cancelled_by=?,cancel_reason=?,refund_at=?,refund_ref=?,refund_requested_at=?,stock_restored=1,stock_restored_qty=(SELECT coalesce(sum(qty),0) FROM lines WHERE order_id=?),stock_restored_at=?,cancel_stage=? WHERE id=?",
      t,
      refundStatus,
      actor,
      reason,
      refundCompletedAt,
      refundRef,
      t,
      id,
      t,
      cancelStage,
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
function notifyStmt(
  db: D1Database,
  studentId: string,
  orderId: string,
  message: string,
  t: string,
) {
  return q(
    db,
    "INSERT INTO notifications(id,student_id,order_id,message,at) SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM notifications WHERE student_id=? AND order_id=? AND message=?)",
    uid("N"),
    studentId,
    orderId,
    message,
    t,
    studentId,
    orderId,
    message,
  );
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
async function assertOrderFullyPacked(db: D1Database, orderId: string) {
  const [orderLines, orderPackets] = await Promise.all([
    all(
      db,
      "SELECT name,qty,prepared_qty,packed_qty FROM lines WHERE order_id=?",
      orderId,
    ),
    all(
      db,
      "SELECT pk.code,pk.packed_at FROM packets pk JOIN lines l ON l.id=pk.line_id WHERE l.order_id=?",
      orderId,
    ),
  ]);
  const unfinished = orderLines.filter(
    (l) => Number(l.packed_qty || 0) < Number(l.qty),
  );
  const unpacked = orderPackets.filter((pk) => !pk.packed_at);
  check(
    unfinished.length === 0 && unpacked.length === 0,
    "Prepare every dish and pack all packets before marking ready for pickup.",
    409,
  );
}
export async function kitchenStep(db: D1Database, u: Row, p: Row) {
  const o = await one(
    db,
    "SELECT o.id,o.status,o.student_id,o.vendor_id,o.batch_id,o.payment_status,b.partner_id,b.service_date FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=? AND o.vendor_id=?",
    str(p.order),
    u.vendor_id,
  );
  check(
    o && [0, 1].includes(o.status) && p.from === o.status,
    "This packet is no longer at that kitchen step.",
    409,
  );
  check(
    o.service_date >= clock().day,
    "Previous-day orders cannot be prepared. Resolve them from Needs Review.",
    409,
  );
  const t = now();
  const next = o.status + 1;
  if (next === 2) {
    await assertOrderFullyPacked(db, o.id);
  }
  const stmts = [
    ...transition(db, p.order, o.status, next, u.id, t),
    notifyStmt(
      db,
      o.student_id,
      o.id,
      next === 1
        ? `Kitchen started preparing order ${o.id}.`
        : `Order ${o.id} is packed and ready for delivery pickup.`,
      t,
    ),
  ];
  if (next === 1) {
    stmts.push(
      q(
        db,
        "UPDATE lines SET preparing_qty=qty-prepared_qty-packed_qty,prep_status=CASE WHEN packed_qty=qty THEN 3 WHEN prepared_qty>0 THEN 2 ELSE 1 END WHERE order_id=? AND packed_qty<qty",
        o.id,
      ),
    );
  } else if (next === 2) {
    stmts.push(
      q(
        db,
        "UPDATE lines SET preparing_qty=0,prepared_qty=0,packed_qty=qty,prep_status=3 WHERE order_id=?",
        o.id,
      ),
      q(
        db,
        "UPDATE packets SET packed_at=?,packed_by=? WHERE packed_at IS NULL AND line_id IN (SELECT id FROM lines WHERE order_id=?)",
        t,
        u.id,
        o.id,
      ),
    );
  }
  await atomic(db, stmts);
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
    `SELECT o.id,o.status,o.student_id,o.vendor_id,o.batch_id,o.payment_status,b.partner_id,b.service_date FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.vendor_id=? AND o.status BETWEEN 0 AND ? AND o.id IN (${placeholders})`,
    u.vendor_id,
    target - 1,
    ...ids,
  );
  check(rows.length > 0, "No matching orders need that update.", 409);
  const todayStr = clock().day;
  check(
    rows.every((o) => o.service_date >= todayStr),
    "Previous-day orders cannot be prepared. Resolve them from Needs Review.",
    409,
  );
  if (target === 2) {
    for (const o of rows) {
      await assertOrderFullyPacked(db, o.id);
    }
  }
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
    if (target === 1) {
      stmts.push(
        q(
          db,
          "UPDATE lines SET preparing_qty=qty-prepared_qty-packed_qty,prep_status=CASE WHEN packed_qty=qty THEN 3 WHEN prepared_qty>0 THEN 2 ELSE 1 END WHERE order_id=? AND packed_qty<qty",
          o.id,
        ),
      );
    } else if (target === 2) {
      stmts.push(
        q(
          db,
          "UPDATE lines SET preparing_qty=0,prepared_qty=0,packed_qty=qty,prep_status=3 WHERE order_id=?",
          o.id,
        ),
        q(
          db,
          "UPDATE packets SET packed_at=?,packed_by=? WHERE packed_at IS NULL AND line_id IN (SELECT id FROM lines WHERE order_id=?)",
          t,
          u.id,
          o.id,
        ),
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
  const code = str(p.code, 100).toUpperCase();
  check(code.length >= 3, "Enter or scan a valid packet QR code.", 400);
  const row = await one(
    db,
    "SELECT pk.*,o.id AS oid,o.student_id,o.vendor_id,o.batch_id,o.status,o.payment_status,b.partner_id,v.route,v.name AS vendor FROM packets pk JOIN lines l ON pk.line_id=l.id JOIN orders o ON o.id=l.order_id JOIN vendors v ON v.id=o.vendor_id JOIN batches b ON b.id=o.batch_id WHERE pk.code=?",
    code,
  );
  check(row, "Invalid or unrecognized packet QR code.", 400);
  check(
    row.oid === p.order,
    `Incorrect packet: ${code} belongs to order ${row.oid} (${row.vendor}), not ${p.order}.`,
    403,
  );
  check(
    u.role === "canteen"
      ? row.vendor_id === u.vendor_id
      : row.partner_id === u.id,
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
    `Duplicate scan: packet ${code} is already verified.`,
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
  const [updated, counts] = await Promise.all([
    one(db, "SELECT status FROM orders WHERE id=?", row.oid),
    one(
      db,
      "SELECT count(*) total, coalesce(sum(case when pk.verified_at is not null then 1 else 0 end),0) verified FROM packets pk JOIN lines l ON pk.line_id=l.id WHERE l.order_id=?",
      row.oid,
    ),
  ]);
  if (updated?.status === 3) {
    await atomic(db, [
      notifyStmt(
        db,
        row.student_id,
        row.oid,
        `Delivery partner picked up order ${row.oid}.`,
        t,
      ),
    ]);
  }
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
  const totalPackets = Number(counts?.total || 0);
  const verifiedCount = Number(counts?.verified || 0);
  return {
    id: row.oid,
    code,
    verifiedCount,
    totalPackets,
    remainingPackets: Math.max(0, totalPackets - verifiedCount),
    completedPickup: updated?.status === 3,
  };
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
  if (p.requirePacketVerification === true) {
    const unverified = await one(
      db,
      "SELECT count(*) n FROM packets pk JOIN lines l ON pk.line_id=l.id WHERE l.order_id=? AND pk.verified_at IS NULL",
      o.id,
    );
    check(
      Number(unverified?.n || 0) === 0,
      `Verify all ${Number(unverified?.n || 0)} remaining packets before confirming pickup, or use manual fallback.`,
      409,
    );
  }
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
    notifyStmt(
      db,
      o.student_id,
      o.id,
      `Delivery partner picked up order ${o.id}.`,
      t,
    ),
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
  if (from === 4) {
    s.push(
      q(
        db,
        "UPDATE delivery_delays SET active=0,resolved_at=?,resolved_by=? WHERE batch_id=? AND active=1",
        t,
        u.id,
        b.id,
      ),
    );
  }
  for (const o of active) {
    s.push(...transition(db, o.id, from, from + 1, u.id, t));
    if (from === 4)
      s.push(
        notifyStmt(
          db,
          o.student_id,
          o.id,
          `Delivery partner arrived at your collection point for ${o.id}.`,
          t,
        ),
      );
    if (from === 5)
      s.push(
        notifyStmt(
          db,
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
    q(
      db,
      "UPDATE uncollected_orders SET status='collected',resolved_at=?,resolved_by=?,resolution_action='late_collect',resolution_note='Collected by student' WHERE order_id=? AND status IN ('waiting','unavailable')",
      t,
      u.id,
      o.id,
    ),
    notifyStmt(
      db,
      o.student_id,
      o.id,
      `Order ${o.id} collected. Enjoy your meal!`,
      t,
    ),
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
  const remainingInBatch = await one(
    db,
    "SELECT count(*) n FROM orders WHERE batch_id=? AND status BETWEEN 0 AND 6",
    o.batch_id,
  );
  if (Number(remainingInBatch?.n || 0) === 0) {
    clearLiveLocation(o.batch_id, u.name, u.id, { partnerId: u.id });
  }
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
  return { id: o.id, status: 7, collectedAt: t };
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

export async function resolveOverdueOrder(db: D1Database, u: Row, p: Row) {
  check(
    u.role === "admin" || u.role === "canteen",
    "Only authorised staff can resolve overdue orders.",
    403,
  );
  const id = str(p.order);
  const action =
    p.action === "complete" ? "complete" : p.action === "cancel" ? "cancel" : "";
  check(action, "Choose a valid resolution action (complete or cancel).");
  const reason = str(p.reason, 200);
  check(reason.length >= 5, "Enter a resolution reason (at least 5 characters).");
  const o = await one(
    db,
    "SELECT o.*,b.partner_id,b.service_date FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=?",
    id,
  );
  check(o, "Order not found.", 404);
  if (u.role === "canteen") {
    check(
      o.vendor_id === u.vendor_id,
      "This order belongs to a different canteen.",
      403,
    );
  }
  const todayStr = clock().day;
  check(
    o.service_date < todayStr && o.status >= 0 && o.status < 7,
    "Only unfinished orders from a previous service date can be resolved here.",
    409,
  );
  const t = now();
  if (action === "complete") {
    await atomic(db, [
      guard(
        db,
        "EXISTS(SELECT 1 FROM orders WHERE id=? AND status>=0 AND status<7)",
        o.id,
      ),
      q(db, "UPDATE orders SET status=7,updated_at=? WHERE id=?", t, o.id),
      q(
        db,
        "INSERT OR IGNORE INTO events VALUES(?,?,7,?,?)",
        uid("E"),
        o.id,
        t,
        u.id,
      ),
      q(
        db,
        "INSERT OR IGNORE INTO verifications VALUES(?,?,?)",
        o.id,
        u.id,
        t,
      ),
      q(
        db,
        "INSERT INTO resolutions(order_id,action,reason,actor,at) VALUES(?,?,?,?,?)",
        o.id,
        "complete",
        reason,
        u.id,
        t,
      ),
      q(
        db,
        "INSERT INTO notifications VALUES(?,?,?,?,?)",
        uid("N"),
        o.student_id,
        o.id,
        `Previous-day order ${o.id} resolved as completed: ${reason}`,
        t,
      ),
    ]);
    emitOrderEvent(
      "order_collected",
      {
        orderId: o.id,
        batchId: o.batch_id,
        status: 7,
        paymentStatus: o.payment_status,
        eventTime: t,
      },
      {
        studentId: o.student_id,
        vendorId: o.vendor_id,
        partnerId: o.partner_id,
      },
    );
    return { id: o.id, status: 7, action: "complete", reason };
  }
  const refundStatus =
    o.payment_method === "online" ? "refund_pending" : "refunded";
  const refundRef =
    (o.payment_method === "online" ? "SIM-REF-" : "PASS-REF-") +
    o.id.slice(-8);
  const refundCompletedAt = o.payment_method === "online" ? null : t;
  const cancelStage = statusName(Number(o.status)) || "Order Confirmed";
  const stmts = [
    guard(
      db,
      "EXISTS(SELECT 1 FROM orders WHERE id=? AND status>=0 AND status<7 AND stock_restored=0)",
      o.id,
    ),
    q(
      db,
      "UPDATE orders SET status=-1,updated_at=?,payment_status=?,cancelled_by=?,cancel_reason=?,refund_at=?,refund_ref=?,refund_requested_at=?,stock_restored=1,stock_restored_qty=(SELECT coalesce(sum(qty),0) FROM lines WHERE order_id=?),stock_restored_at=?,cancel_stage=? WHERE id=?",
      t,
      refundStatus,
      u.id,
      reason,
      refundCompletedAt,
      refundRef,
      t,
      o.id,
      t,
      cancelStage,
      o.id,
    ),
    q(
      db,
      "UPDATE menu SET stock=stock+(SELECT sum(qty) FROM lines WHERE order_id=? AND menu_id=menu.id) WHERE id IN(SELECT menu_id FROM lines WHERE order_id=?)",
      o.id,
      o.id,
    ),
    q(
      db,
      "INSERT OR IGNORE INTO events VALUES(?,?,-1,?,?)",
      uid("E"),
      o.id,
      t,
      u.id,
    ),
    q(
      db,
      "INSERT INTO resolutions(order_id,action,reason,actor,at) VALUES(?,?,?,?,?)",
      o.id,
      "cancel",
      reason,
      u.id,
      t,
    ),
    q(
      db,
      "INSERT INTO notifications VALUES(?,?,?,?,?)",
      uid("N"),
      o.student_id,
      o.id,
      o.payment_method === "online"
        ? `Previous-day order ${o.id} resolved & cancelled (${reason}). Demo online refund pending.`
        : `Previous-day order ${o.id} resolved & cancelled (${reason}). Campus Pass refunded.`,
      t,
    ),
  ];
  if (o.payment_method !== "online") {
    stmts.push(
      q(
        db,
        "UPDATE passes SET balance=balance+? WHERE user_id=?",
        o.total,
        o.student_id,
      ),
      q(
        db,
        "INSERT INTO ledger SELECT ?,?,?,?,balance,'Overdue resolution refund',? FROM passes WHERE user_id=?",
        uid("T"),
        o.student_id,
        o.id,
        o.total,
        t,
        o.student_id,
      ),
    );
  }
  await atomic(db, stmts);
  emitOrderEvent(
    "order_cancelled",
    {
      orderId: o.id,
      batchId: o.batch_id,
      status: -1,
      paymentStatus: refundStatus,
      eventTime: t,
    },
    {
      studentId: o.student_id,
      vendorId: o.vendor_id,
      partnerId: o.partner_id,
    },
  );
  return {
    id: o.id,
    status: -1,
    payment_status: refundStatus,
    action: "cancel",
    reason,
  };
}

export async function dishStep(db: D1Database, u: Row, p: Row) {
  const menuId = str(p.menuId);
  check(menuId, "Select a dish to update.");
  const action =
    p.action === "start" ||
    p.action === "prepare" ||
    p.action === "pack" ||
    p.action === "prepare_and_pack"
      ? p.action
      : "";
  check(
    action,
    "Choose a valid preparation action (start, prepare, pack, or prepare_and_pack).",
  );
  const todayStr = clock().day;
  const orderIds = Array.isArray(p.orders)
    ? [...new Set(p.orders.map((x: unknown) => str(x)).filter(Boolean))]
    : [];
  const slotFilter = str(p.slot);
  const dateFilter = str(p.date);
  let sql =
    "SELECT l.*,o.status order_status,o.student_id,o.vendor_id,o.batch_id,o.payment_status,b.partner_id,b.service_date,b.slot_id,s.start_min FROM lines l JOIN orders o ON o.id=l.order_id JOIN batches b ON b.id=o.batch_id JOIN slots s ON s.id=b.slot_id WHERE o.vendor_id=? AND l.menu_id=? AND o.status IN (0,1) AND b.service_date>=?";
  const args: any[] = [u.vendor_id, menuId, todayStr];
  if (slotFilter && slotFilter !== "all") {
    sql += " AND b.slot_id=?";
    args.push(slotFilter);
  }
  if (dateFilter && dateFilter !== "active") {
    sql += " AND b.service_date=?";
    args.push(dateFilter);
  }
  if (orderIds.length) {
    sql += ` AND o.id IN (${orderIds.map(() => "?").join(",")})`;
    args.push(...orderIds);
  }
  sql += " ORDER BY b.service_date ASC, s.start_min ASC, o.created_at ASC";
  const candidateLines = await all(db, sql, ...args);
  check(
    candidateLines.length > 0,
    "No active non-overdue portions found for this dish.",
    409,
  );
  let remaining =
    p.qty !== undefined && p.qty !== null
      ? integer(Number(p.qty), 1, 500)
      : Number.MAX_SAFE_INTEGER;
  const t = now();
  const stmts: D1PreparedStatement[] = [];
  const updatedByOrder: Record<string, { lineId: string; packedQty: number }> =
    {};
  const orderMeta: Record<string, Row> = {};
  let movedTotal = 0;

  for (const l of candidateLines) {
    if (remaining <= 0) break;
    const qty = Number(l.qty);
    let preparing = Number(l.preparing_qty || 0);
    let prepared = Number(l.prepared_qty || 0);
    let packed = Number(l.packed_qty || 0);
    let pending = Math.max(0, qty - preparing - prepared - packed);
    let delta = 0;

    if (action === "start") {
      const take = Math.min(remaining, pending);
      if (take > 0) {
        pending -= take;
        preparing += take;
        delta = take;
      }
    } else if (action === "prepare") {
      const fromPrep = Math.min(remaining, preparing);
      const fromPend = Math.min(remaining - fromPrep, pending);
      const take = fromPrep + fromPend;
      if (take > 0) {
        preparing -= fromPrep;
        pending -= fromPend;
        prepared += take;
        delta = take;
      }
    } else if (action === "prepare_and_pack") {
      const fromDone = Math.min(remaining, prepared);
      const fromPrep = Math.min(remaining - fromDone, preparing);
      const fromPend = Math.min(remaining - fromDone - fromPrep, pending);
      const take = fromDone + fromPrep + fromPend;
      if (take > 0) {
        prepared -= fromDone;
        preparing -= fromPrep;
        pending -= fromPend;
        packed += take;
        delta = take;
      }
    } else {
      const fromDone = Math.min(remaining, prepared);
      if (fromDone > 0) {
        prepared -= fromDone;
        packed += fromDone;
        delta = fromDone;
      }
    }
    if (delta === 0) continue;
    remaining -= delta;
    movedTotal += delta;
    const prepStatus =
      packed === qty ? 3 : prepared > 0 ? 2 : preparing > 0 ? 1 : 0;

    stmts.push(
      guard(
        db,
        "EXISTS(SELECT 1 FROM orders WHERE id=? AND vendor_id=? AND status IN (0,1))",
        l.order_id,
        u.vendor_id,
      ),
      q(
        db,
        "UPDATE lines SET preparing_qty=?,prepared_qty=?,packed_qty=?,prep_status=? WHERE id=?",
        preparing,
        prepared,
        packed,
        prepStatus,
        l.id,
      ),
    );
    if (action === "pack" || action === "prepare_and_pack") {
      const unpacked = await all(
        db,
        "SELECT code FROM packets WHERE line_id=? AND packed_at IS NULL ORDER BY code LIMIT ?",
        l.id,
        delta,
      );
      for (const pk of unpacked) {
        stmts.push(
          q(
            db,
            "UPDATE packets SET packed_at=?,packed_by=? WHERE code=? AND packed_at IS NULL",
            t,
            u.id,
            pk.code,
          ),
        );
      }
    }
    updatedByOrder[l.order_id] = { lineId: l.id, packedQty: packed };
    orderMeta[l.order_id] = l;
  }

  check(
    movedTotal > 0,
    action === "pack"
      ? "Prepare the required portions before packing."
      : "No remaining portions match that preparation stage.",
    409,
  );

  const orderFinalStatus: Record<string, number> = {};
  for (const oid of Object.keys(orderMeta)) {
    const o = orderMeta[oid];
    const allLines = await all(
      db,
      "SELECT id,qty,packed_qty FROM lines WHERE order_id=?",
      oid,
    );
    const upd = updatedByOrder[oid];
    const allPacked = allLines.every((x) =>
      x.id === upd.lineId ? upd.packedQty >= Number(x.qty) : Number(x.packed_qty || 0) >= Number(x.qty),
    );
    const targetStatus = allPacked ? 2 : Math.max(1, Number(o.order_status));
    orderFinalStatus[oid] = targetStatus;
    if (targetStatus > Number(o.order_status)) {
      stmts.push(
        q(db, "UPDATE orders SET status=?,updated_at=? WHERE id=?", targetStatus, t, oid),
      );
      for (let st = Number(o.order_status) + 1; st <= targetStatus; st++) {
        stmts.push(
          q(
            db,
            "INSERT OR IGNORE INTO events VALUES(?,?,?,?,?)",
            uid("E"),
            oid,
            st,
            t,
            u.id,
          ),
        );
      }
    }
  }

  await atomic(db, stmts);

  for (const oid of Object.keys(orderMeta)) {
    const o = orderMeta[oid];
    const st = orderFinalStatus[oid];
    emitOrderEvent(
      st === 2 ? "order_ready" : "kitchen_preparing",
      {
        orderId: oid,
        batchId: o.batch_id,
        status: st,
        paymentStatus: o.payment_status,
        eventTime: t,
      },
      {
        studentId: o.student_id,
        vendorId: o.vendor_id,
        partnerId: o.partner_id,
      },
    );
  }
  return { updated: movedTotal, orders: Object.keys(orderMeta).length };
}

export async function packPacket(db: D1Database, u: Row, p: Row) {
  const orderId = str(p.order);
  const code = str(p.code);
  const packAll = p.packAll === true;
  const o = await one(
    db,
    "SELECT o.*,b.partner_id,b.service_date FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=? AND o.vendor_id=?",
    orderId,
    u.vendor_id,
  );
  check(o, "Order not found.", 404);
  check(
    o.service_date >= clock().day,
    "Previous-day orders cannot be packed. Resolve them from Needs Review.",
    409,
  );
  check(
    o.status === 0 || o.status === 1 || o.status === 2,
    "This order is no longer open for kitchen packing.",
    409,
  );

  const packets = await all(
    db,
    "SELECT pk.*,l.id line_id,l.qty,l.preparing_qty,l.prepared_qty,l.packed_qty FROM packets pk JOIN lines l ON l.id=pk.line_id WHERE l.order_id=? ORDER BY pk.code",
    o.id,
  );
  check(packets.length > 0, "No packets found for this order.", 404);
  const t = now();

  if (packAll) {
    const unpacked = packets.filter((pk) => !pk.packed_at);
    if (!unpacked.length) {
      return {
        id: o.id,
        alreadyPacked: true,
        packedCount: packets.length,
        totalPackets: packets.length,
        status: o.status,
      };
    }
    check(
      o.status === 0 || o.status === 1,
      "This order is no longer open for kitchen packing.",
      409,
    );
    const byLine: Record<string, Row[]> = {};
    for (const pk of unpacked) (byLine[pk.line_id] ??= []).push(pk);
    const toPack: Row[] = [];
    const lineUpdates: { lineId: string; take: number; row: Row }[] = [];
    for (const [lineId, pks] of Object.entries(byLine)) {
      const sample = pks[0];
      const eligible = Math.min(pks.length, Number(sample.prepared_qty || 0));
      if (eligible > 0) {
        toPack.push(...pks.slice(0, eligible));
        lineUpdates.push({ lineId, take: eligible, row: sample });
      }
    }
    check(
      toPack.length > 0,
      "No prepared items are ready to pack yet. Prepare dishes first.",
      409,
    );
    const alreadyPackedCount = packets.length - unpacked.length;
    const newPackedTotal = alreadyPackedCount + toPack.length;
    const nextOrderStatus =
      newPackedTotal >= packets.length ? 2 : Math.max(1, o.status);
    const stmts: D1PreparedStatement[] = [
      guard(
        db,
        "EXISTS(SELECT 1 FROM orders WHERE id=? AND vendor_id=? AND status IN (0,1))",
        o.id,
        u.vendor_id,
      ),
    ];
    for (const pk of toPack) {
      stmts.push(
        q(
          db,
          "UPDATE packets SET packed_at=?,packed_by=? WHERE code=? AND packed_at IS NULL",
          t,
          u.id,
          pk.code,
        ),
      );
    }
    for (const upd of lineUpdates) {
      const r = upd.row;
      const prepared = Math.max(0, Number(r.prepared_qty || 0) - upd.take);
      const packed = Math.min(Number(r.qty), Number(r.packed_qty || 0) + upd.take);
      const preparing = Number(r.preparing_qty || 0);
      const prepStatus =
        packed >= Number(r.qty)
          ? 3
          : prepared > 0
            ? 2
            : preparing > 0
              ? 1
              : 0;
      stmts.push(
        q(
          db,
          "UPDATE lines SET prepared_qty=?,packed_qty=?,prep_status=? WHERE id=?",
          prepared,
          packed,
          prepStatus,
          upd.lineId,
        ),
      );
    }
    if (nextOrderStatus > o.status) {
      stmts.push(
        q(
          db,
          "UPDATE orders SET status=?,updated_at=? WHERE id=?",
          nextOrderStatus,
          t,
          o.id,
        ),
      );
      for (let st = o.status + 1; st <= nextOrderStatus; st++) {
        stmts.push(
          q(
            db,
            "INSERT OR IGNORE INTO events VALUES(?,?,?,?,?)",
            uid("E"),
            o.id,
            st,
            t,
            u.id,
          ),
        );
      }
      if (nextOrderStatus === 2) {
        stmts.push(
          notifyStmt(
            db,
            o.student_id,
            o.id,
            `Order ${o.id} is packed and ready for delivery pickup.`,
            t,
          ),
        );
      }
    }
    await atomic(db, stmts);
    emitOrderEvent(
      nextOrderStatus === 2 ? "order_ready" : "kitchen_preparing",
      {
        orderId: o.id,
        batchId: o.batch_id,
        status: nextOrderStatus,
        paymentStatus: o.payment_status,
        eventTime: t,
      },
      { studentId: o.student_id, vendorId: o.vendor_id, partnerId: o.partner_id },
    );
    return {
      id: o.id,
      packedCount: newPackedTotal,
      totalPackets: packets.length,
      status: nextOrderStatus,
    };
  }

  check(code, "Packet code is required.");
  const pk = packets.find((x) => x.code === code);
  check(pk, "Packet does not belong to this order.", 404);
  const alreadyPackedCount = packets.filter((x) => x.packed_at).length;
  if (pk.packed_at) {
    return {
      id: o.id,
      code,
      alreadyPacked: true,
      packedCount: alreadyPackedCount,
      totalPackets: packets.length,
      status: o.status,
    };
  }
  check(
    o.status === 0 || o.status === 1,
    "This order is no longer open for kitchen packing.",
    409,
  );
  check(
    Number(pk.prepared_qty || 0) > 0,
    "Prepare this dish before packing its packet.",
    409,
  );

  const newLinePacked = Number(pk.packed_qty || 0) + 1;
  const preparing = Number(pk.preparing_qty || 0);
  const prepared = Number(pk.prepared_qty || 0) - 1;
  const lineQty = Number(pk.qty);
  const prepStatus =
    newLinePacked >= lineQty
      ? 3
      : prepared > 0
        ? 2
        : preparing > 0
          ? 1
          : 0;
  const newTotalPacked = alreadyPackedCount + 1;
  const nextOrderStatus =
    newTotalPacked >= packets.length ? 2 : Math.max(1, o.status);

  const stmts = [
    guard(
      db,
      "EXISTS(SELECT 1 FROM orders WHERE id=? AND vendor_id=? AND status IN (0,1)) AND EXISTS(SELECT 1 FROM packets WHERE code=? AND packed_at IS NULL)",
      o.id,
      u.vendor_id,
      code,
    ),
    q(
      db,
      "UPDATE packets SET packed_at=?,packed_by=? WHERE code=? AND packed_at IS NULL",
      t,
      u.id,
      code,
    ),
    q(
      db,
      "UPDATE lines SET preparing_qty=?,prepared_qty=?,packed_qty=?,prep_status=? WHERE id=?",
      preparing,
      prepared,
      Math.min(lineQty, newLinePacked),
      prepStatus,
      pk.line_id,
    ),
  ];
  if (nextOrderStatus > o.status) {
    stmts.push(
      q(
        db,
        "UPDATE orders SET status=?,updated_at=? WHERE id=?",
        nextOrderStatus,
        t,
        o.id,
      ),
    );
    for (let st = o.status + 1; st <= nextOrderStatus; st++) {
      stmts.push(
        q(
          db,
          "INSERT OR IGNORE INTO events VALUES(?,?,?,?,?)",
          uid("E"),
          o.id,
          st,
          t,
          u.id,
        ),
      );
    }
  }
  await atomic(db, stmts);
  emitOrderEvent(
    nextOrderStatus === 2 ? "order_ready" : "kitchen_preparing",
    {
      orderId: o.id,
      batchId: o.batch_id,
      status: nextOrderStatus,
      paymentStatus: o.payment_status,
      eventTime: t,
    },
    { studentId: o.student_id, vendorId: o.vendor_id, partnerId: o.partner_id },
  );
  return {
    id: o.id,
    code,
    packedCount: newTotalPacked,
    totalPackets: packets.length,
    status: nextOrderStatus,
  };
}

export async function refundStep(db: D1Database, u: Row, p: Row) {
  check(
    u.role === "admin" || u.role === "canteen",
    "Only authorised staff can update refund status.",
    403,
  );
  const id = str(p.order);
  const target =
    p.status === "refunded" ||
    p.status === "refund_failed" ||
    p.status === "refund_pending"
      ? p.status
      : "";
  check(
    target,
    "Choose a valid refund status (refunded, refund_failed, or refund_pending).",
  );
  const o = await one(
    db,
    "SELECT o.*,b.partner_id FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=?",
    id,
  );
  check(o, "Order not found.", 404);
  if (u.role === "canteen") {
    check(
      o.vendor_id === u.vendor_id,
      "This order belongs to a different canteen.",
      403,
    );
  }
  check(
    o.status === -1 && o.payment_method === "online",
    "Only cancelled online-payment orders have simulated online refunds.",
    409,
  );
  const t = now();
  const refundAt = target === "refunded" ? t : null;
  const note =
    target === "refunded"
      ? `Simulated online refund completed for ${o.id}.`
      : target === "refund_failed"
        ? `Simulated online refund failed for ${o.id}. Staff can retry.`
        : `Simulated online refund re-queued for ${o.id}.`;
  await atomic(db, [
    guard(
      db,
      "EXISTS(SELECT 1 FROM orders WHERE id=? AND status=-1 AND payment_method='online')",
      o.id,
    ),
    q(
      db,
      "UPDATE orders SET payment_status=?,refund_at=?,updated_at=? WHERE id=?",
      target,
      refundAt,
      t,
      o.id,
    ),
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
    target === "refunded" ? "refund_completed" : "refund_pending",
    {
      orderId: o.id,
      batchId: o.batch_id,
      status: -1,
      paymentStatus: target,
      eventTime: t,
    },
    { studentId: o.student_id, vendorId: o.vendor_id, partnerId: o.partner_id },
  );
  return {
    id: o.id,
    payment_status: target,
    refund_at: refundAt,
    refund_ref: o.refund_ref,
  };
}

export async function adminCancel(db: D1Database, u: Row, p: Row) {
  check(u.role === "admin", "Admin access required.", 403);
  const id = str(p.order);
  const o = await one(
    db,
    "SELECT o.*,b.partner_id FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=?",
    id,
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
    "Only unprepared orders can be cancelled directly. Use Needs Review for overdue or prepared orders.",
    409,
  );
  const t = now();
  const reason = str(p.reason, 200) || "Cancelled by administrator";
  const refundStatus =
    o.payment_method === "online" ? "refund_pending" : "refunded";
  await atomic(db, [
    ...refund(db, { id: o.student_id }, o, t, "admin", reason),
    q(
      db,
      "INSERT INTO notifications VALUES(?,?,?,?,?)",
      uid("N"),
      o.student_id,
      o.id,
      o.payment_method === "online"
        ? `Order ${o.id} cancelled by admin (${reason}). Demo online refund is pending.`
        : `Order ${o.id} cancelled by admin (${reason}). Campus Pass refunded.`,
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

export async function manageKitchenConfig(db: D1Database, u: Row, p: Row) {
  check(u.role === "canteen" && u.vendor_id, "Canteen access required.", 403);
  const vendor = await one(db, "SELECT * FROM vendors WHERE id=?", u.vendor_id);
  check(vendor, "Canteen not found.", 404);
  if (p.action === "pause") {
    if (p.resume === true) {
      await q(
        db,
        "UPDATE vendors SET paused_until=NULL,pause_reason=NULL WHERE id=?",
        u.vendor_id,
      ).run();
      return { paused: false, pausedUntil: null };
    }
    const mins =
      p.durationMinutes !== undefined
        ? integer(Number(p.durationMinutes), 1, 720)
        : null;
    const until = mins
      ? new Date(serverNow().getTime() + mins * 60000).toISOString()
      : str(p.pausedUntil, 60) || null;
    check(until, "Choose a pause duration or reopening time.");
    const reason = str(p.pauseReason, 160) || "Kitchen temporarily paused";
    await q(
      db,
      "UPDATE vendors SET paused_until=?,pause_reason=? WHERE id=?",
      until,
      reason,
      u.vendor_id,
    ).run();
    return { paused: true, pausedUntil: until, pauseReason: reason };
  }
  const staffCount =
    p.staffCount !== undefined
      ? integer(Number(p.staffCount), 1, 50)
      : Number(vendor.staff_count || 3);
  const parallelCapacity =
    p.parallelCapacity !== undefined
      ? integer(Number(p.parallelCapacity), 1, 50)
      : Number(vendor.parallel_capacity || 6);
  const packingMin =
    p.packingMin !== undefined
      ? integer(Number(p.packingMin), 1, 30)
      : Number(vendor.packing_min || 4);
  const capacity =
    p.capacity !== undefined
      ? integer(Number(p.capacity), 5, 500)
      : Number(vendor.capacity || 60);
  const directPickup =
    p.directPickup !== undefined
      ? p.directPickup
        ? 1
        : 0
      : Number(vendor.direct_pickup ?? 1);
  await q(
    db,
    "UPDATE vendors SET staff_count=?,parallel_capacity=?,packing_min=?,capacity=?,direct_pickup=? WHERE id=?",
    staffCount,
    parallelCapacity,
    packingMin,
    capacity,
    directPickup,
    u.vendor_id,
  ).run();
  return { staffCount, parallelCapacity, packingMin, capacity, directPickup };
}

export const DELAY_REASONS = [
  "Food preparation delayed",
  "Waiting for remaining packets",
  "Campus gate delay",
  "Heavy campus movement",
  "Technical issue",
  "Other",
] as const;

export const UNCOLLECTED_WAIT_MINUTES = 10;
export const AUTHORIZED_HOLDING_LOCATIONS = [
  "Main Gate Security Desk",
  "Canteen Holding Counter",
  "Student Affairs Helpdesk",
] as const;

function formatClockMin(m: number) {
  const hr = Math.floor(m / 60) % 24;
  return `${hr % 12 || 12}:${String(m % 60).padStart(2, "0")} ${hr >= 12 ? "PM" : "AM"}`;
}

export async function reportDelay(db: D1Database, u: Row, p: Row) {
  const batchId = str(p.batch, 120);
  const b = await one(
    db,
    "SELECT b.*,s.start_min FROM batches b JOIN slots s ON s.id=b.slot_id WHERE b.id=? AND b.partner_id=?",
    batchId,
    u.id,
  );
  check(b, "Assigned delivery batch not found.", 404);
  const reason = str(p.reason, 80);
  check(
    (DELAY_REASONS as readonly string[]).includes(reason),
    "Choose a valid delay reason.",
  );
  const delayMin = integer(p.delayMinutes ?? 10, 1, 180);
  const previousEtaMin = Number(b.start_min);
  const updatedEtaMin =
    p.updatedEtaMin !== undefined
      ? integer(p.updatedEtaMin, 300, 1439)
      : Math.min(1439, previousEtaMin + delayMin);
  const notes = str(p.notes, 200);
  const orderId = str(p.order, 80) || null;
  const activeOrders = await all(
    db,
    "SELECT id,student_id,vendor_id,status,payment_status FROM orders WHERE batch_id=? AND status BETWEEN 0 AND 6",
    batchId,
  );
  check(activeOrders.length > 0, "No active orders in this delivery batch.", 409);
  const t = now();
  const id = uid("D");
  const stmts = [
    q(
      db,
      "UPDATE delivery_delays SET active=0,resolved_at=?,resolved_by=? WHERE batch_id=? AND active=1",
      t,
      u.id,
      batchId,
    ),
    q(
      db,
      "INSERT INTO delivery_delays(id,batch_id,order_id,reason,notes,previous_eta_min,updated_eta_min,actor,active,created_at) VALUES(?,?,?,?,?,?,?,?,1,?)",
      id,
      batchId,
      orderId,
      reason,
      notes || null,
      previousEtaMin,
      updatedEtaMin,
      u.id,
      t,
    ),
  ];
  for (const o of activeOrders) {
    stmts.push(
      notifyStmt(
        db,
        o.student_id,
        o.id,
        `Delivery delayed (${reason}). Previous ETA ${formatClockMin(previousEtaMin)}, updated ETA ${formatClockMin(updatedEtaMin)}.`,
        t,
      ),
    );
  }
  await atomic(db, stmts);
  const vendorIds = [...new Set(activeOrders.map((o) => String(o.vendor_id)))];
  for (const vid of vendorIds) {
    emitOrderEvent(
      "delivery_delayed",
      { batchId, orderId: orderId || undefined, eventTime: t },
      {
        partnerId: u.id,
        vendorId: vid,
        studentIds: activeOrders.map((o) => String(o.student_id)),
      },
    );
  }
  return {
    id,
    batchId,
    reason,
    previousEtaMin,
    updatedEtaMin,
    active: 1,
    createdAt: t,
  };
}

export async function resolveDelay(db: D1Database, u: Row, p: Row) {
  const batchId = str(p.batch, 120);
  const b = await one(db, "SELECT * FROM batches WHERE id=?", batchId);
  check(b, "Delivery batch not found.", 404);
  if (u.role === "delivery") {
    check(b.partner_id === u.id, "This batch belongs to another partner.", 403);
  }
  const t = now();
  await q(
    db,
    "UPDATE delivery_delays SET active=0,resolved_at=?,resolved_by=? WHERE batch_id=? AND active=1",
    t,
    u.id,
    batchId,
  ).run();
  const activeOrders = await all(
    db,
    "SELECT id,student_id,vendor_id FROM orders WHERE batch_id=? AND status BETWEEN 0 AND 6",
    batchId,
  );
  emitOrderEvent(
    "delay_resolved",
    { batchId, eventTime: t },
    {
      partnerId: b.partner_id,
      studentIds: activeOrders.map((o) => String(o.student_id)),
    },
  );
  return { batchId, resolvedAt: t };
}

export async function handleUnavailableStudent(
  db: D1Database,
  u: Row,
  p: Row,
) {
  const orderId = str(p.order, 80);
  const action =
    p.action === "remind"
      ? "remind"
      : p.action === "mark_unavailable"
        ? "mark_unavailable"
        : "";
  check(action, "Choose a valid action (remind or mark_unavailable).");
  const o = await one(
    db,
    "SELECT o.*,b.partner_id FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=? AND b.partner_id=?",
    orderId,
    u.id,
  );
  check(o, "Assigned order not found.", 404);
  check(
    o.status === 6,
    "Order must be at the collection point (Ready for Collection) before marking unavailable.",
    409,
  );
  const t = now();
  const waitMinutes = integer(p.waitMinutes ?? UNCOLLECTED_WAIT_MINUTES, 1, 60);
  const arrivalEvent = await one(
    db,
    "SELECT at FROM events WHERE order_id=? AND status=5 ORDER BY at DESC LIMIT 1",
    o.id,
  );
  const arrivalAt = String(arrivalEvent?.at || t);
  const existing = await one(
    db,
    "SELECT * FROM uncollected_orders WHERE order_id=?",
    o.id,
  );

  if (action === "remind") {
    await atomic(db, [
      existing
        ? q(
            db,
            "UPDATE uncollected_orders SET reminder_sent_at=? WHERE order_id=?",
            t,
            o.id,
          )
        : q(
            db,
            "INSERT INTO uncollected_orders(order_id,batch_id,student_id,arrival_at,wait_minutes,reminder_sent_at,status) VALUES(?,?,?,?,?,?,'waiting')",
            o.id,
            o.batch_id,
            o.student_id,
            arrivalAt,
            waitMinutes,
            t,
          ),
      notifyStmt(
        db,
        o.student_id,
        o.id,
        `Reminder: Your meal ${o.id} is waiting at the collection point. Please collect within ${waitMinutes} minutes.`,
        t,
      ),
    ]);
    emitOrderEvent(
      "student_reminder",
      { orderId: o.id, batchId: o.batch_id, status: o.status, eventTime: t },
      { studentId: o.student_id, vendorId: o.vendor_id, partnerId: u.id },
    );
    return { orderId: o.id, status: existing?.status || "waiting", reminderSentAt: t };
  }

  const holdingLocation = str(p.holdingLocation, 120);
  check(
    holdingLocation.length >= 3,
    "Select an authorised holding location.",
  );
  await atomic(db, [
    existing
      ? q(
          db,
          "UPDATE uncollected_orders SET unavailable_at=?,holding_location=?,status='unavailable' WHERE order_id=?",
          t,
          holdingLocation,
          o.id,
        )
      : q(
          db,
          "INSERT INTO uncollected_orders(order_id,batch_id,student_id,arrival_at,wait_minutes,unavailable_at,holding_location,status) VALUES(?,?,?,?,?,?,?,'unavailable')",
          o.id,
          o.batch_id,
          o.student_id,
          arrivalAt,
          waitMinutes,
          t,
          holdingLocation,
        ),
    notifyStmt(
      db,
      o.student_id,
      o.id,
      `You were unavailable at the collection point. Order ${o.id} is held at ${holdingLocation} for late collection verification.`,
      t,
    ),
  ]);
  emitOrderEvent(
    "student_unavailable",
    { orderId: o.id, batchId: o.batch_id, status: o.status, eventTime: t },
    { studentId: o.student_id, vendorId: o.vendor_id, partnerId: u.id },
  );
  return {
    orderId: o.id,
    status: "unavailable",
    unavailableAt: t,
    holdingLocation,
  };
}

export async function resolveUncollectedOrder(
  db: D1Database,
  u: Row,
  p: Row,
) {
  check(u.role === "admin", "Only college administration can resolve uncollected orders.", 403);
  const orderId = str(p.order, 80);
  const action = ["late_collect", "hold_expired_cancel", "forfeit"].includes(
    String(p.action),
  )
    ? String(p.action)
    : "";
  check(action, "Choose a valid uncollected resolution action.");
  const reason = str(p.reason, 200);
  check(reason.length >= 5, "Enter a resolution reason (at least 5 characters).");
  const o = await one(
    db,
    "SELECT o.*,b.partner_id FROM orders o JOIN batches b ON b.id=o.batch_id WHERE o.id=?",
    orderId,
  );
  check(o, "Order not found.", 404);
  const rec = await one(
    db,
    "SELECT * FROM uncollected_orders WHERE order_id=?",
    o.id,
  );
  check(rec, "Uncollected meal record not found.", 404);
  const t = now();
  if (action === "late_collect") {
    check(o.status === 6, "Order is no longer awaiting collection.", 409);
    await atomic(db, [
      ...transition(db, o.id, 6, 7, u.id, t),
      q(db, "INSERT OR IGNORE INTO verifications VALUES(?,?,?)", o.id, u.id, t),
      q(
        db,
        "UPDATE uncollected_orders SET status='collected',resolved_at=?,resolved_by=?,resolution_action='late_collect',resolution_note=? WHERE order_id=?",
        t,
        u.id,
        reason,
        o.id,
      ),
      notifyStmt(
        db,
        o.student_id,
        o.id,
        `Late collection verified for ${o.id}: ${reason}`,
        t,
      ),
    ]);
    emitOrderEvent(
      "order_collected",
      { orderId: o.id, batchId: o.batch_id, status: 7, eventTime: t },
      { studentId: o.student_id, vendorId: o.vendor_id, partnerId: o.partner_id },
    );
    return { orderId: o.id, status: 7, resolution: "late_collect" };
  }
  await atomic(db, [
    q(
      db,
      "UPDATE uncollected_orders SET status=?,resolved_at=?,resolved_by=?,resolution_action=?,resolution_note=? WHERE order_id=?",
      action,
      t,
      u.id,
      action,
      reason,
      o.id,
    ),
    q(
      db,
      "INSERT OR REPLACE INTO resolutions(order_id,action,reason,actor,at) VALUES(?,?,?,?,?)",
      o.id,
      action,
      reason,
      u.id,
      t,
    ),
    notifyStmt(
      db,
      o.student_id,
      o.id,
      `Uncollected order ${o.id} resolved by administration (${action}): ${reason}`,
      t,
    ),
  ]);
  emitOrderEvent(
    "uncollected_resolved",
    { orderId: o.id, batchId: o.batch_id, status: o.status, eventTime: t },
    { studentId: o.student_id, vendorId: o.vendor_id, partnerId: o.partner_id },
  );
  return { orderId: o.id, resolution: action, resolvedAt: t };
}

export const COMPLAINT_CATEGORIES = [
  "Late delivery",
  "Incorrect food",
  "Missing items",
  "Food quality",
  "Payment problem",
  "Refund problem",
  "Other",
] as const;

export const COMPLAINT_STATUSES = [
  "Submitted",
  "Under review",
  "Assigned",
  "Resolved",
  "Closed",
] as const;

export async function adminUpdateTicket(db: D1Database, u: Row, p: Row) {
  check(
    u.role === "admin",
    "Only college administration can manage complaints.",
    403,
  );
  const id = str(p.id, 80);
  const ticket = await one(db, "SELECT * FROM tickets WHERE id=?", id);
  check(ticket, "Complaint not found.", 404);
  const status = str(p.status, 40) || String(ticket.status || "Under review");
  check(
    (COMPLAINT_STATUSES as readonly string[]).includes(status),
    "Choose a valid complaint status.",
  );
  const assignedTo =
    p.assignedTo !== undefined ? str(p.assignedTo, 80) : ticket.assigned_to;
  const response =
    p.response !== undefined ? str(p.response, 400) : ticket.response;
  const resolutionNote =
    p.resolutionNote !== undefined
      ? str(p.resolutionNote, 400)
      : ticket.resolution_note;
  const t = now();
  await atomic(db, [
    q(
      db,
      "UPDATE tickets SET status=?,assigned_to=?,response=?,resolution_note=?,updated_at=? WHERE id=?",
      status,
      assignedTo || null,
      response || null,
      resolutionNote || null,
      t,
      id,
    ),
    notifyStmt(
      db,
      ticket.student_id,
      ticket.order_id,
      `Complaint ${id} updated to ${status}${response ? `: ${response}` : "."}`,
      t,
    ),
  ]);
  emitOrderEvent(
    "ticket_updated",
    { orderId: ticket.order_id, eventTime: t },
    { studentId: ticket.student_id },
  );
  return {
    id,
    status,
    assignedTo: assignedTo || null,
    response: response || null,
    resolutionNote: resolutionNote || null,
    updatedAt: t,
  };
}
