import { all, one, clock, nextDate, type Row } from "./db";
import { getLiveLocation } from "./realtime";
export async function catalog(db: D1Database) {
  const [menu, vendors, buildings, points, slots, colleges] = await Promise.all(
    [
      "SELECT m.*,v.name vendor,v.location,v.route FROM menu m JOIN vendors v ON m.vendor_id=v.id WHERE m.archived=0 ORDER BY m.rowid",
      "SELECT * FROM vendors ORDER BY rowid",
      "SELECT * FROM buildings ORDER BY rowid",
      "SELECT * FROM points ORDER BY rowid",
      "SELECT * FROM slots ORDER BY start_min",
      "SELECT * FROM colleges",
    ].map((q) => all(db, q)),
  );
  return {
    menu,
    vendors,
    buildings,
    points,
    slots: slots.map((s): Row => ({ ...s, date: clock().day })),
    colleges,
    today: clock().day,
  };
}
const joins =
  " FROM orders o JOIN batches b ON o.batch_id=b.id JOIN points p ON b.point_id=p.id JOIN buildings g ON p.building_id=g.id JOIN slots s ON s.id=b.slot_id JOIN vendors v ON v.id=o.vendor_id ";
export async function orderView(db: D1Database, role: string, u: Row) {
  const isStudent = role === "student",
    isKitchen = role === "canteen";
  const where = isStudent
      ? "o.student_id=?"
      : isKitchen
        ? "o.vendor_id=?"
        : "b.partner_id=?",
    key = isKitchen ? u.vendor_id : u.id;
  const [orders, lines, packets, events] = await Promise.all([
    all(
      db,
      "SELECT o.id,o.status,o.total,o.note,o.payment_method,o.payment_status,o.cancelled_by,o.cancel_reason,o.refund_at,o.created_at,o.updated_at,o.batch_id,o.vendor_id,o.student_id AS reference,b.service_date,b.slot_id,b.exception,b.departed,p.id point_id,g.id building_id,g.name building,p.name point,s.label slot,s.start_min,v.name vendor,v.route" +
        (isStudent ? ",o.secret" : "") +
        joins +
        "WHERE " +
        where +
        " ORDER BY o.created_at DESC,o.id",
      key,
    ),
    all(
      db,
      "SELECT l.*" + joins + "JOIN lines l ON l.order_id=o.id WHERE " + where,
      key,
    ),
    all(
      db,
      "SELECT pk.*,l.order_id,l.name" +
        joins +
        "JOIN lines l ON o.id=l.order_id JOIN packets pk ON pk.line_id=l.id WHERE " +
        where,
      key,
    ),
    isStudent
      ? all(
          db,
          "SELECT e.order_id,e.status,e.at" +
            joins +
            "JOIN events e ON e.order_id=o.id WHERE " +
            where +
            " ORDER BY e.at",
          key,
        )
      : Promise.resolve([]),
  ]);
  return orders.map((o) => ({
    ...o,
    live_location: getLiveLocation(o.batch_id),
    lines: lines.filter((l) => l.order_id === o.id),
    packets: packets.filter((p) => p.order_id === o.id),
    events: events.filter((e) => e.order_id === o.id),
  }));
}
export function groupDishes(orders: Row[]) {
  const dishes: Record<string, Row> = {};
  for (const o of orders.filter((o) => o.status >= 0 && o.status < 7))
    for (const l of o.lines) {
      const d = (dishes[l.menu_id] ??= {
        id: l.menu_id,
        name: l.name,
        quantity: 0,
        buildings: {},
        orders: [],
      });
      d.quantity += l.qty;
      d.buildings[o.building] = (d.buildings[o.building] || 0) + l.qty;
      d.orders.push({ id: o.id, qty: l.qty });
    }
  return Object.values(dishes).sort((a, b) => b.quantity - a.quantity);
}
export async function studentView(db: D1Database, u: Row) {
  const [pass, ledger, orders, notifications, tickets, claimed] =
    await Promise.all([
      one(db, "SELECT balance FROM passes WHERE user_id=?", u.id),
      all(
        db,
        "SELECT * FROM ledger WHERE user_id=? ORDER BY at DESC,rowid DESC",
        u.id,
      ),
      orderView(db, "student", u),
      all(
        db,
        "SELECT * FROM notifications WHERE student_id=? ORDER BY at DESC LIMIT 15",
        u.id,
      ),
      all(
        db,
        "SELECT id,order_id,message,created_at FROM tickets WHERE student_id=? ORDER BY created_at DESC",
        u.id,
      ),
      one(db, "SELECT 1 ok FROM ledger WHERE id=?", "firstpass-" + u.id),
    ]);
  return {
    pass,
    ledger,
    orders,
    notifications,
    tickets,
    firstPassClaimed: Boolean(claimed),
  };
}
export async function kitchenView(db: D1Database, u: Row) {
  const orders = await orderView(db, "canteen", u);
  const forecasts = await all(
    db,
    "WITH daily AS (SELECT l.menu_id,b.service_date,sum(l.qty) amount FROM lines l JOIN orders o ON l.order_id=o.id JOIN batches b ON o.batch_id=b.id WHERE o.vendor_id=? AND o.status=7 AND b.service_date < ? GROUP BY l.menu_id,b.service_date) SELECT menu_id,round(avg(amount),1) typical,count(*) days FROM daily GROUP BY menu_id",
    u.vendor_id,
    clock().day,
  );
  return { orders, dishes: groupDishes(orders), forecasts };
}
export function batchGroups(orders: Row[]) {
  const batches: Record<string, Row> = {};
  for (const o of orders.filter((o) => o.status !== -1)) {
    const b = (batches[o.batch_id] ??= {
      id: o.batch_id,
      building: o.building,
      point: o.point,
      slot: o.slot,
      date: o.service_date,
      exception: o.exception,
      live_location: getLiveLocation(o.batch_id),
      orders: [],
      packets: 0,
      verified: 0,
      distribution: {},
    });
    b.orders.push(o);
    b.packets += o.packets.length;
    b.verified += o.packets.filter((p: Row) => p.verified_at).length;
    for (const l of o.lines)
      b.distribution[l.name] = (b.distribution[l.name] || 0) + l.qty;
  }
  return Object.values(batches);
}
export async function adminView(db: D1Database) {
  const [orders, points, vendors, issues, metrics, foodDemand] =
    await Promise.all([
      all(
        db,
        "SELECT o.id,o.status,o.batch_id,o.created_at,o.updated_at,b.service_date,b.slot_id,s.label slot,s.start_min,g.name building,p.name point,p.id point_id,p.capacity,b.exception,(SELECT sum(qty) FROM lines WHERE order_id=o.id) qty" +
          joins,
      ),
      all(
        db,
        "SELECT p.*,g.name building FROM points p JOIN buildings g ON g.id=p.building_id",
      ),
      all(db, "SELECT kind,count(*) n FROM vendors GROUP BY kind"),
      one(db, "SELECT count(*) n FROM tickets"),
      one(
        db,
        "WITH durations AS (SELECT o.id,(julianday(e2.at)-julianday(e1.at))*1440 prep,(julianday(e5.at)-julianday(e3.at))*1440 delivery,(julianday(e7.at)-julianday(e6.at))*1440 wait,CASE WHEN e5.at IS NULL THEN NULL WHEN datetime(e5.at)<=datetime(b.service_date,'+'||s.start_min||' minutes','-330 minutes') THEN 1.0 ELSE 0.0 END ontime FROM orders o JOIN batches b ON b.id=o.batch_id JOIN slots s ON s.id=b.slot_id LEFT JOIN events e1 ON e1.order_id=o.id AND e1.status=1 LEFT JOIN events e2 ON e2.order_id=o.id AND e2.status=2 LEFT JOIN events e3 ON e3.order_id=o.id AND e3.status=3 LEFT JOIN events e5 ON e5.order_id=o.id AND e5.status=5 LEFT JOIN events e6 ON e6.order_id=o.id AND e6.status=6 LEFT JOIN events e7 ON e7.order_id=o.id AND e7.status=7) SELECT round(avg(prep),1) prep,round(avg(delivery),1) delivery,round(avg(wait),1) wait,round(avg(ontime)*100) ontime FROM durations",
      ),
      all(
        db,
        "SELECT g.name building,l.name dish,sum(l.qty) quantity FROM orders o JOIN lines l ON l.order_id=o.id JOIN batches b ON o.batch_id=b.id JOIN points p ON p.id=b.point_id JOIN buildings g ON g.id=p.building_id WHERE o.status BETWEEN 0 AND 6 GROUP BY g.id,l.name ORDER BY g.name,quantity DESC",
      ),
    ]);
  const today = clock(),
    daily = orders.filter(
      (o) => clock(new Date(o.created_at)).day === today.day,
    ),
    active = orders.filter((o) => o.status >= 0 && o.status < 7),
    groups: Record<string, Row> = {};
  for (const o of active) {
    const b = (groups[o.batch_id] ??= {
      id: o.batch_id,
      building: o.building,
      slot: o.slot,
      date: o.service_date,
      verified: 0,
      waiting: 0,
      late: false,
      exception: o.exception,
    });
    if (o.status === 3) b.verified++;
    if (o.status < 3) b.waiting++;
    b.late ||=
      o.status < 5 &&
      (o.service_date < today.day ||
        (o.service_date === today.day && o.start_min < today.minute));
  }
  const countBy = (arr: Row[], key: string) =>
    arr.reduce(
      (a, r) => ({ ...a, [r[key]]: (a[r[key]] || 0) + 1 }),
      {} as Record<string, number>,
    );
  return {
    foodDemand,
    today: daily.length,
    active: active.length,
    completed: daily.filter((o) => o.status === 7).length,
    cancelled: daily.filter((o) => o.status === -1).length,
    vendors,
    issues: issues?.n || 0,
    metrics,
    batches: Object.values(groups),
    buildings: points.map((p) => ({
      ...p,
      orders: daily.filter((o) => o.point_id === p.id && o.status !== -1)
        .length,
      assigned: active
        .filter((o) => o.point_id === p.id)
        .reduce((a, o) => a + o.qty, 0),
      peakLoad: Math.max(
        0,
        ...(Object.values(
          active
            .filter((o) => o.point_id === p.id)
            .reduce((loads: Record<string, number>, o) => {
              const k = o.service_date + o.slot_id;
              loads[k] = (loads[k] || 0) + o.qty;
              return loads;
            }, {}),
        ) as number[]),
      ),
    })),
    slots: countBy(
      daily.filter((o) => o.status !== -1),
      "slot",
    ),
    history: countBy(
      orders.filter((o) => o.status !== -1),
      "service_date",
    ),
    peakHours: countBy(
      daily.map((o) => ({
        hour:
          String(
            Math.floor(clock(new Date(o.created_at)).minute / 60),
          ).padStart(2, "0") + ":00",
      })),
      "hour",
    ),
  };
}
