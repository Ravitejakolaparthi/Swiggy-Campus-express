import { all, one, clock, serverNow, type Row } from "./db";
import {
  classifyOrder,
  computePrepPriority,
  getStockRestorationInfo,
  resolveOrderSchedule,
} from "../shared";
import { getLiveLocation } from "./realtime";
import { isPausedNow, loadAllWorkloads } from "./workload";
export async function catalog(db: D1Database) {
  const at = serverNow();
  const atIso = at.toISOString();
  const [workloads, menu, vendors, buildings, points, slots, colleges] =
    await Promise.all([
      loadAllWorkloads(db, at),
      ...[
        "SELECT m.*,v.name vendor,v.location,v.route FROM menu m JOIN vendors v ON m.vendor_id=v.id WHERE m.archived=0 ORDER BY m.rowid",
        "SELECT * FROM vendors ORDER BY rowid",
        "SELECT * FROM buildings ORDER BY rowid",
        "SELECT * FROM points ORDER BY rowid",
        "SELECT * FROM slots ORDER BY start_min",
        "SELECT * FROM colleges",
      ].map((q) => all(db, q)),
    ]);
  const { serviceDate, minute, nextEligibleSlot, allClosed } =
    resolveOrderSchedule({ slots, at });
  const activeBreak =
    slots.find(
      (s) => minute >= Number(s.start_min) && minute < Number(s.end_min),
    ) || null;
  return {
    menu: menu.map((m): Row => {
      const w = workloads[String(m.vendor_id)];
      const dishPaused = isPausedNow(m.paused_until, atIso);
      return {
        ...m,
        paused: dishPaused || Boolean(w?.paused),
        paused_until: dishPaused
          ? m.paused_until
          : w?.paused
            ? w.pausedUntil
            : null,
        workloadStatus: w?.status || "NORMAL",
        estimatedWaitMin: w?.queueWaitMin || 0,
      };
    }),
    vendors: vendors.map((v): Row => ({
      ...v,
      workload: workloads[String(v.id)] || null,
    })),
    buildings,
    points,
    slots: slots.map(
      (s): Row => ({
        ...s,
        date: serviceDate,
        expired: minute >= Number(s.cutoff),
      }),
    ),
    colleges,
    today: serviceDate,
    nextSlotId: nextEligibleSlot?.id || null,
    allSlotsClosed: allClosed,
    activeBreak,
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
  const [orders, lines, packets, events, resolutions, delays, uncollected] =
    await Promise.all([
    all(
      db,
      "SELECT o.id,o.status,o.total,o.note,o.payment_method,o.payment_status,o.payment_ref,o.refund_ref,o.refund_requested_at,o.stock_restored,o.stock_restored_qty,o.stock_restored_at,o.cancel_stage,o.cancelled_by,o.cancel_reason,o.refund_at,o.created_at,o.updated_at,o.batch_id,o.vendor_id,o.student_id AS reference,b.service_date,b.slot_id,b.exception,b.departed,p.id point_id,g.id building_id,g.name building,p.name point,s.label slot,s.start_min,v.name vendor,v.route" +
        (isStudent ? ",o.secret" : "") +
        joins +
        "WHERE " +
        where +
        " ORDER BY o.created_at DESC,o.id",
      key,
    ).catch(() =>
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
    all(
      db,
      "SELECT e.order_id,e.status,e.at" +
        joins +
        "JOIN events e ON e.order_id=o.id WHERE " +
        where +
        " ORDER BY e.at",
      key,
    ),
    all(
      db,
      "SELECT r.*" +
        joins +
        "JOIN resolutions r ON r.order_id=o.id WHERE " +
        where,
      key,
    ).catch(() => []),
    all(
      db,
      "SELECT DISTINCT d.* FROM delivery_delays d JOIN orders o ON o.batch_id=d.batch_id JOIN batches b ON o.batch_id=b.id WHERE " +
        where +
        " ORDER BY d.created_at DESC",
      key,
    ).catch(() => []),
    all(
      db,
      "SELECT uo.*" +
        joins +
        "JOIN uncollected_orders uo ON uo.order_id=o.id WHERE " +
        where,
      key,
    ).catch(() => []),
  ]);
  const todayStr = clock().day;
  const nowDate = serverNow();
  return orders.map((o): Row => {
    const orderEvents = events.filter((e) => e.order_id === o.id);
    const orderLines = lines.filter((l) => l.order_id === o.id);
    const placed_at =
      orderEvents.find((e) => e.status === 0)?.at || o.created_at;
    const handover_at = orderEvents.find((e) => e.status === 7)?.at || null;
    const cancelled_at = orderEvents.find((e) => e.status === -1)?.at || null;
    const classification = classifyOrder(
      {
        status: Number(o.status),
        service_date: String(o.service_date),
        created_at: String(o.created_at),
        updated_at: String(o.updated_at),
        handover_at,
        cancelled_at,
      },
      todayStr,
    );
    const priority = computePrepPriority(
      {
        service_date: String(o.service_date),
        start_min: Number(o.start_min || 780),
        status: Number(o.status),
        lines: orderLines.map((l) => ({
          qty: Number(l.qty),
          prep: Number(l.prep || 10),
          packed_qty: Number(l.packed_qty || 0),
        })),
      },
      nowDate,
    );
    const batchDelays = delays.filter(
      (d) =>
        d.batch_id === o.batch_id &&
        (!d.order_id || d.order_id === o.id),
    );
    return {
      ...o,
      live_location: getLiveLocation(o.batch_id),
      lines: orderLines,
      packets: packets.filter((p) => p.order_id === o.id),
      events: orderEvents,
      placed_at,
      handover_at,
      cancelled_at,
      resolution: resolutions.find((r) => r.order_id === o.id) || null,
      activeDelay: batchDelays.find((d) => Number(d.active) === 1) || null,
      delayHistory: batchDelays,
      uncollected: uncollected.find((u) => u.order_id === o.id) || null,
      stockRestoration: getStockRestorationInfo({
        status: Number(o.status),
        stock_restored: o.stock_restored,
        stock_restored_qty: o.stock_restored_qty,
        stock_restored_at: o.stock_restored_at,
      }),
      priority,
      ...classification,
    };
  });
}
export function groupDishes(orders: Row[], todayStr = clock().day) {
  const dishes: Record<string, Row> = {};
  for (const o of orders.filter(
    (o) => o.status >= 0 && o.status < 2 && o.service_date >= todayStr,
  ))
    for (const l of o.lines) {
      const remaining = Math.max(0, Number(l.qty) - Number(l.packed_qty || 0));
      if (remaining <= 0) continue;
      const d = (dishes[l.menu_id] ??= {
        id: l.menu_id,
        name: l.name,
        quantity: 0,
        orderCount: 0,
        buildings: {},
        orders: [],
      });
      d.quantity += remaining;
      d.orderCount += 1;
      d.buildings[o.building] = (d.buildings[o.building] || 0) + remaining;
      d.orders.push({ id: o.id, qty: remaining });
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
        "SELECT * FROM notifications WHERE student_id=? ORDER BY at DESC,id DESC LIMIT 30",
        u.id,
      ),
      all(
        db,
        "SELECT id,order_id,message,category,status,assigned_to,response,resolution_note,created_at,updated_at FROM tickets WHERE student_id=? ORDER BY created_at DESC",
        u.id,
      ).catch(() =>
        all(
          db,
          "SELECT id,order_id,message,created_at FROM tickets WHERE student_id=? ORDER BY created_at DESC",
          u.id,
        ),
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
    activeCount: orders.filter((o) => o.status >= 0 && o.status < 7 && !o.overdue)
      .length,
    needsReviewCount: orders.filter((o) => o.overdue).length,
  };
}
export async function kitchenView(db: D1Database, u: Row) {
  const at = serverNow();
  const todayStr = clock(at).day;
  const [orders, forecasts, workloads, vendorMenu, stockHistory] =
    await Promise.all([
      orderView(db, "canteen", u),
      all(
        db,
        "WITH daily AS (SELECT l.menu_id,b.service_date,sum(l.qty) amount FROM lines l JOIN orders o ON l.order_id=o.id JOIN batches b ON o.batch_id=b.id WHERE o.vendor_id=? AND o.status=7 AND b.service_date < ? GROUP BY l.menu_id,b.service_date) SELECT menu_id,round(avg(amount),1) typical,count(*) days FROM daily GROUP BY menu_id",
        u.vendor_id,
        todayStr,
      ),
      loadAllWorkloads(db, at),
      all(
        db,
        "SELECT id,name,stock,enabled FROM menu WHERE vendor_id=? AND archived=0",
        u.vendor_id,
      ),
      all(
        db,
        "SELECT sc.*,m.name item_name FROM stock_changes sc JOIN menu m ON m.id=sc.menu_id WHERE sc.vendor_id=? ORDER BY sc.at DESC LIMIT 30",
        u.vendor_id,
      ).catch(() => []),
    ]);
  const smartForecasts = vendorMenu.map((m) => {
    const f = forecasts.find((x) => x.menu_id === m.id);
    const alreadyBooked = orders
      .filter((o) => o.status >= 0 && o.service_date === todayStr)
      .reduce(
        (n, o) =>
          n +
          o.lines
            .filter((l: Row) => l.menu_id === m.id)
            .reduce((a: number, l: Row) => a + Number(l.qty), 0),
        0,
      );
    const historicalAvg = f ? Number(f.typical) : null;
    const expectedAdditional =
      historicalAvg !== null
        ? Math.max(0, Math.round(historicalAvg - alreadyBooked))
        : null;
    const availableStock = Number(m.stock || 0);
    const estimatedShortage =
      expectedAdditional !== null
        ? Math.max(0, expectedAdditional - availableStock)
        : null;
    return {
      menu_id: m.id,
      name: m.name,
      historicalAvg,
      days: f ? Number(f.days) : 0,
      alreadyBooked,
      expectedAdditional,
      availableStock,
      estimatedShortage,
    };
  });
  const placedToday = orders.filter((o) => o.placedToday);
  const todayService = orders.filter((o) => o.service_date === todayStr);
  const stats = {
    placedToday: placedToday.length,
    confirmedToday: todayService.filter((o) => o.status === 0).length,
    preparingToday: todayService.filter((o) => o.status === 1).length,
    readyToday: todayService.filter((o) => o.status === 2).length,
    pickedUpToday: todayService.filter((o) => o.status >= 3 && o.status < 7)
      .length,
    completedToday: orders.filter((o) => o.completedToday).length,
    cancelledToday: orders.filter((o) => o.cancelledToday).length,
    estimatedRevenueToday: placedToday
      .filter((o) => o.status >= 0)
      .reduce((a, o) => a + o.total, 0),
    needsReview: orders.filter((o) => o.bucket === "needs_review").length,
    upcoming: orders.filter((o) => o.bucket === "upcoming").length,
  };
  const payments = {
    totalOrderValue: orders.reduce((a, o) => a + Number(o.total || 0), 0),
    completedSales: orders
      .filter((o) => o.status === 7)
      .reduce((a, o) => a + Number(o.total || 0), 0),
    campusPassPayments: orders
      .filter((o) => o.status >= 0 && o.payment_method !== "online")
      .reduce((a, o) => a + Number(o.total || 0), 0),
    onlinePayments: orders
      .filter((o) => o.status >= 0 && o.payment_method === "online")
      .reduce((a, o) => a + Number(o.total || 0), 0),
    cancelledOrderValue: orders
      .filter((o) => o.status === -1)
      .reduce((a, o) => a + Number(o.total || 0), 0),
    pendingRefunds: orders
      .filter(
        (o) =>
          o.status === -1 &&
          ["refund_pending", "refund_requested", "refund_failed"].includes(
            String(o.payment_status),
          ),
      )
      .reduce((a, o) => a + Number(o.total || 0), 0),
    completedRefunds: orders
      .filter((o) => o.status === -1 && o.payment_status === "refunded")
      .reduce((a, o) => a + Number(o.total || 0), 0),
    estimatedPayable: orders
      .filter((o) => o.status === 7)
      .reduce((a, o) => a + Number(o.total || 0), 0),
  };
  return {
    orders,
    dishes: groupDishes(orders, todayStr),
    forecasts,
    smartForecasts,
    workload: workloads[String(u.vendor_id)] || null,
    stockHistory,
    stats,
    payments,
  };
}
export async function deliveryView(db: D1Database, u: Row) {
  const orders = await orderView(db, "delivery", u);
  const today = clock();
  const nonOverdueActive = orders.filter(
    (o) => o.status >= 0 && o.status < 7 && !o.overdue,
  );
  const readyOrders = nonOverdueActive.filter((o) => o.status === 2);
  const readyCanteens = new Set(readyOrders.map((o) => o.vendor_id)).size;
  const packetsToCollect = readyOrders.reduce(
    (sum, o) =>
      sum + o.packets.filter((pk: Row) => !pk.verified_at).length,
    0,
  );
  const packetsCollected = nonOverdueActive.reduce(
    (sum, o) =>
      sum + o.packets.filter((pk: Row) => Boolean(pk.verified_at)).length,
    0,
  );
  const batches = batchGroups(orders, today);
  const activeRuns = batches.filter((b) =>
    b.orders.some((o: Row) => o.status >= 2 && o.status < 7 && !o.overdue),
  ).length;
  const pendingHandovers = nonOverdueActive.filter(
    (o) => o.status === 6,
  ).length;
  const delayedDeliveries = nonOverdueActive.filter(
    (o) =>
      o.status < 5 &&
      o.service_date === today.day &&
      Number(o.start_min) < today.minute,
  ).length;
  const stats = {
    confirmed: nonOverdueActive.filter((o) => o.status === 0).length,
    preparing: nonOverdueActive.filter((o) => o.status === 1).length,
    ready: readyOrders.length,
    readyCanteens,
    packetsToCollect,
    packetsCollected,
    activeRuns,
    pendingHandovers,
    delayedDeliveries,
    pickedUp: nonOverdueActive.filter((o) => o.status === 3).length,
    delivering: nonOverdueActive.filter((o) => o.status >= 4 && o.status < 7)
      .length,
    deliveredToday: orders.filter((o) => o.completedToday).length,
    previousHistory: orders.filter((o) => o.historicalDelivery).length,
    needsReview: orders.filter((o) => o.overdue).length,
  };
  return { batches, orders, stats };
}
function formatSlotMin(m: number): string {
  const hr = Math.floor(m / 60) % 24;
  return `${hr % 12 || 12}:${String(m % 60).padStart(2, "0")} ${hr >= 12 ? "PM" : "AM"}`;
}
export function batchGroups(
  orders: Row[],
  today = clock(),
) {
  const batches: Record<string, Row> = {};
  for (const o of orders.filter((o) => o.status !== -1)) {
    const b = (batches[o.batch_id] ??= {
      id: o.batch_id,
      building: o.building,
      point: o.point,
      slot: o.slot,
      slot_id: o.slot_id,
      start_min: Number(o.start_min || 0),
      expectedDeliveryTime: formatSlotMin(Number(o.start_min || 780)),
      date: o.service_date,
      exception: o.exception,
      live_location: getLiveLocation(o.batch_id),
      activeDelay: o.activeDelay || null,
      delayHistory: o.delayHistory || [],
      orders: [],
      packets: 0,
      verified: 0,
      delayed: false,
      canteensMap: {} as Record<string, Row>,
      distribution: {},
    });
    b.orders.push(o);
    b.packets += o.packets.length;
    b.verified += o.packets.filter((p: Row) => p.verified_at).length;
    if (
      o.status >= 0 &&
      o.status < 5 &&
      o.service_date === today.day &&
      Number(o.start_min) < today.minute
    ) {
      b.delayed = true;
    }
    const cm = (b.canteensMap[o.vendor_id] ??= {
      id: o.vendor_id,
      name: o.vendor,
      remainingPickups: 0,
      totalPackets: 0,
      verifiedPackets: 0,
    });
    if (o.status === 2) cm.remainingPickups += 1;
    cm.totalPackets += o.packets.length;
    cm.verifiedPackets += o.packets.filter((p: Row) => p.verified_at).length;
    for (const l of o.lines)
      b.distribution[l.name] = (b.distribution[l.name] || 0) + l.qty;
  }
  return Object.values(batches)
    .map((b): Row => {
      const { canteensMap, ...rest } = b;
      return {
        ...rest,
        canteens: Object.values(canteensMap),
      };
    })
    .sort(
      (a, b) =>
        Number(b.delayed) - Number(a.delayed) ||
        a.date.localeCompare(b.date) ||
        a.start_min - b.start_min,
    );
}
export async function adminView(db: D1Database) {
  const today = clock();
  const [
    orders,
    points,
    vendors,
    allVendors,
    ticketsList,
    metrics,
    foodDemand,
    workloads,
    activeDelays,
    uncollectedOrders,
    failedPayments,
    topDishes,
    prepEvents,
  ] = await Promise.all([
      all(
        db,
        "SELECT o.id,o.student_id,o.vendor_id,o.status,o.total,o.payment_method,o.payment_status,o.batch_id,o.created_at,o.updated_at,e7.at handover_at,ec.at cancelled_at,b.service_date,b.slot_id,s.label slot,s.start_min,g.name building,p.name point,p.id point_id,p.capacity,b.exception,v.name vendor,(SELECT sum(qty) FROM lines WHERE order_id=o.id) qty,(SELECT count(*) FROM packets pk JOIN lines l ON pk.line_id=l.id WHERE l.order_id=o.id) packet_count,(SELECT count(*) FROM packets pk JOIN lines l ON pk.line_id=l.id WHERE l.order_id=o.id AND pk.verified_at IS NOT NULL) verified_packets" +
          joins +
          "LEFT JOIN events e7 ON e7.order_id=o.id AND e7.status=7 LEFT JOIN events ec ON ec.order_id=o.id AND ec.status=-1",
      ),
      all(
        db,
        "SELECT p.*,g.name building FROM points p JOIN buildings g ON g.id=p.building_id",
      ),
      all(db, "SELECT kind,count(*) n FROM vendors GROUP BY kind"),
      all(db, "SELECT * FROM vendors ORDER BY rowid"),
      all(
        db,
        "SELECT t.id,t.order_id,t.message,t.category,t.status,t.assigned_to,t.response,t.resolution_note,t.created_at,t.updated_at,v.name vendor,g.name building FROM tickets t JOIN orders o ON o.id=t.order_id JOIN vendors v ON v.id=o.vendor_id JOIN batches b ON b.id=o.batch_id JOIN points p ON p.id=b.point_id JOIN buildings g ON g.id=p.building_id ORDER BY t.created_at DESC",
      ).catch(() =>
        all(
          db,
          "SELECT t.id,t.order_id,t.message,t.created_at,v.name vendor,g.name building FROM tickets t JOIN orders o ON o.id=t.order_id JOIN vendors v ON v.id=o.vendor_id JOIN batches b ON b.id=o.batch_id JOIN points p ON p.id=b.point_id JOIN buildings g ON g.id=p.building_id ORDER BY t.created_at DESC",
        ).catch(() => []),
      ),
      one(
        db,
        "WITH durations AS (SELECT o.id,(julianday(e2.at)-julianday(e1.at))*1440 prep,(julianday(e5.at)-julianday(e3.at))*1440 delivery,(julianday(e7.at)-julianday(e6.at))*1440 wait,CASE WHEN e5.at IS NULL THEN NULL WHEN datetime(e5.at)<=datetime(b.service_date,'+'||s.start_min||' minutes','-330 minutes') THEN 1.0 ELSE 0.0 END ontime FROM orders o JOIN batches b ON b.id=o.batch_id JOIN slots s ON s.id=b.slot_id LEFT JOIN events e1 ON e1.order_id=o.id AND e1.status=1 LEFT JOIN events e2 ON e2.order_id=o.id AND e2.status=2 LEFT JOIN events e3 ON e3.order_id=o.id AND e3.status=3 LEFT JOIN events e5 ON e5.order_id=o.id AND e5.status=5 LEFT JOIN events e6 ON e6.order_id=o.id AND e6.status=6 LEFT JOIN events e7 ON e7.order_id=o.id AND e7.status=7) SELECT round(avg(prep),1) prep,round(avg(delivery),1) delivery,round(avg(wait),1) wait,round(avg(ontime)*100) ontime,count(prep) prep_n,count(delivery) delivery_n,count(wait) wait_n,count(ontime) ontime_n FROM durations",
      ),
      all(
        db,
        "SELECT g.name building,l.name dish,sum(l.qty) quantity FROM orders o JOIN lines l ON l.order_id=o.id JOIN batches b ON o.batch_id=b.id JOIN points p ON p.id=b.point_id JOIN buildings g ON g.id=p.building_id WHERE o.status BETWEEN 0 AND 6 AND b.service_date>=? GROUP BY g.id,l.name ORDER BY g.name,quantity DESC",
        today.day,
      ),
      loadAllWorkloads(db, serverNow()),
      all(
        db,
        "SELECT d.*,g.name building,s.label slot FROM delivery_delays d JOIN batches b ON b.id=d.batch_id JOIN points p ON p.id=b.point_id JOIN buildings g ON g.id=p.building_id JOIN slots s ON s.id=b.slot_id ORDER BY d.active DESC,d.created_at DESC LIMIT 30",
      ).catch(() => []),
      all(
        db,
        "SELECT uo.*,o.status order_status,o.total,v.name vendor,g.name building,p.name point FROM uncollected_orders uo JOIN orders o ON o.id=uo.order_id JOIN vendors v ON v.id=o.vendor_id JOIN batches b ON b.id=uo.batch_id JOIN points p ON p.id=b.point_id JOIN buildings g ON g.id=p.building_id ORDER BY uo.arrival_at DESC LIMIT 30",
      ).catch(() => []),
      all(
        db,
        "SELECT request_key,payment_ref,amount,status,created_at,updated_at FROM simulated_payments WHERE status='failed' ORDER BY updated_at DESC LIMIT 20",
      ).catch(() => []),
      all(
        db,
        "SELECT l.name dish,v.name vendor,sum(l.qty) quantity,count(DISTINCT o.id) orders FROM lines l JOIN orders o ON o.id=l.order_id JOIN vendors v ON v.id=o.vendor_id WHERE o.status<>-1 GROUP BY l.name,v.name ORDER BY quantity DESC LIMIT 12",
      ).catch(() => []),
      all(
        db,
        "SELECT o.vendor_id,round(avg((julianday(e2.at)-julianday(e1.at))*1440),1) avg_prep FROM orders o JOIN events e1 ON e1.order_id=o.id AND e1.status=1 JOIN events e2 ON e2.order_id=o.id AND e2.status=2 GROUP BY o.vendor_id",
      ).catch(() => []),
    ]);
  const classified = orders.map(
      (o): Row => ({
        ...o,
        ...classifyOrder(
          {
            status: Number(o.status),
            service_date: String(o.service_date),
            created_at: String(o.created_at),
            updated_at: String(o.updated_at),
            handover_at: o.handover_at,
            cancelled_at: o.cancelled_at,
          },
          today.day,
        ),
      }),
    ),
    daily = classified.filter((o) => o.placedToday),
    active = classified.filter(
      (o) => o.status >= 0 && o.status < 7 && !o.overdue,
    ),
    unresolvedOrders = classified.filter((o) => o.overdue),
    groups: Record<string, Row> = {};
  for (const o of active) {
    const b = (groups[o.batch_id] ??= {
      id: o.batch_id,
      building: o.building,
      slot: o.slot,
      date: o.service_date,
      verified: 0,
      waiting: 0,
      verifiedPackets: 0,
      pendingPackets: 0,
      readyCanteensSet: new Set<string>(),
      delayedCanteensSet: new Set<string>(),
      studentsSet: new Set<string>(),
      late: false,
      exception: o.exception,
    });
    if (o.status === 3) {
      b.verified++;
      b.verifiedPackets += Number(o.verified_packets || 0);
      b.readyCanteensSet.add(String(o.vendor));
    }
    if (o.status < 3) {
      b.waiting++;
      b.pendingPackets += Number(o.packet_count || 0);
      b.delayedCanteensSet.add(String(o.vendor));
    }
    b.studentsSet.add(String(o.student_id));
    b.late ||=
      o.status < 5 &&
      o.service_date === today.day &&
      o.start_min < today.minute;
  }
  const delayed = active.filter(
    (o) =>
      o.status < 5 && o.service_date === today.day && o.start_min < today.minute,
  ).length;
  const countBy = (arr: Row[], key: string) =>
    arr.reduce(
      (a, r) => ({ ...a, [r[key]]: (a[r[key]] || 0) + 1 }),
      {} as Record<string, number>,
    );
  const batchesList = Object.values(groups).map((b: Row) => {
    const {
      readyCanteensSet,
      delayedCanteensSet,
      studentsSet,
      ...rest
    } = b;
    const readyCanteens = [...readyCanteensSet];
    const delayedCanteens = [...delayedCanteensSet];
    return {
      ...rest,
      readyCanteens,
      delayedCanteens,
      affectedStudents: studentsSet.size,
      proposedRecoveryRoute:
        rest.verified > 0 && rest.waiting > 0
          ? `Authorize ${rest.verified} ready order(s) to depart; split ${rest.waiting} pending order(s) (${delayedCanteens.join(", ")}) to a recovery route.`
          : null,
    };
  });
  const nowMs = serverNow().getTime();
  const minsSince = (ts?: string | null) =>
    ts ? Math.max(0, Math.round((nowMs - new Date(ts).getTime()) / 60000)) : 0;

  const buildingsList = points.map((p): Row => {
    const slotLoads = active
      .filter((o) => o.point_id === p.id)
      .reduce((loads: Record<string, { label: string; qty: number }>, o) => {
        const k = o.service_date + o.slot_id;
        loads[k] = {
          label: String(o.slot),
          qty: (loads[k]?.qty || 0) + Number(o.qty || 0),
        };
        return loads;
      }, {});
    const peakEntry = Object.values(slotLoads).sort((a, b) => b.qty - a.qty)[0];
    const peakLoad = peakEntry?.qty || 0;
    const activePackets = active
      .filter((o) => o.point_id === p.id)
      .reduce((a, o) => a + Number(o.qty || 0), 0);
    const cap = Number(p.capacity || 48);
    const remainingCapacity = Math.max(0, cap - peakLoad);
    const warningStatus =
      peakLoad >= cap ? "Full" : peakLoad / cap >= 0.8 ? "Crowded" : "Normal";
    return {
      ...p,
      orders: daily.filter((o) => o.point_id === p.id && o.status !== -1)
        .length,
      assigned: activePackets,
      activePackets,
      peakLoad,
      remainingCapacity,
      expectedPeakSlot: peakEntry?.label || "None",
      warningStatus,
    };
  });

  const canteenStats = allVendors.map((v) => {
    const wl = workloads[v.id];
    const vOrders = classified.filter((o) => o.vendor_id === v.id);
    const vToday = vOrders.filter((o) => o.placedToday || (o.service_date >= today.day && !o.overdue));
    const vPrep = prepEvents.find((p) => p.vendor_id === v.id);
    return {
      id: v.id,
      name: v.name,
      kind: v.kind,
      available: !wl?.paused && wl?.status !== "OVERLOADED",
      paused: Boolean(wl?.paused),
      workloadStatus: wl?.status || "NORMAL",
      workloadReason: wl?.reason || "",
      ordersReceived: vToday.filter((o) => o.status !== -1).length,
      preparingMeals: vToday
        .filter((o) => o.status === 0 || o.status === 1)
        .reduce((a, o) => a + Number(o.qty || 0), 0),
      readyPackets: vToday
        .filter((o) => o.status === 2)
        .reduce((a, o) => a + Number(o.packet_count || o.qty || 0), 0),
      completedOrders: vOrders.filter((o) => o.completedToday).length,
      cancelledOrders: vOrders.filter((o) => o.cancelledToday).length,
      avgPrepMin: vPrep?.avg_prep ?? null,
      delayedOrders: vToday.filter(
        (o) =>
          o.status >= 0 &&
          o.status < 5 &&
          o.service_date === today.day &&
          o.start_min < today.minute,
      ).length,
      staffCount: Number(v.staff_count || 3),
      parallelCapacity: Number(v.parallel_capacity || 6),
    };
  });

  // Unified deduplicated Needs Attention queue
  const seenAttention = new Set<string>();
  const needsAttention: Row[] = [];
  const pushAttention = (item: Row) => {
    if (seenAttention.has(item.key)) return;
    seenAttention.add(item.key);
    needsAttention.push(item);
  };
  for (const o of unresolvedOrders) {
    pushAttention({
      id: o.id,
      key: `overdue:${o.id}`,
      issueType: "Previous-day unresolved order",
      targetId: o.id,
      building: o.building,
      canteen: o.vendor,
      waitingMin: minsSince(o.updated_at || o.created_at),
      priority: "High",
      responsible: "College Admin / Canteen",
      recommendedAction: o.status >= 3 ? "Verify completion or cancel" : "Resolve & refund if unpaid/unfulfilled",
      resolutionStatus: "Needs review",
    });
  }
  for (const d of activeDelays.filter((x) => Number(x.active) === 1)) {
    pushAttention({
      id: d.id,
      key: `delay:${d.batch_id}`,
      issueType: "Delayed delivery",
      targetId: d.batch_id,
      building: d.building,
      canteen: "Assigned route",
      waitingMin: minsSince(d.created_at),
      priority: "High",
      responsible: "Delivery Partner",
      recommendedAction: `Monitor (${d.reason}) or split route`,
      resolutionStatus: "Active delay",
    });
  }
  for (const cs of canteenStats.filter((x) => x.workloadStatus === "OVERLOADED" || x.paused)) {
    pushAttention({
      id: cs.id,
      key: `kitchen:${cs.id}`,
      issueType: cs.paused ? "Paused kitchen" : "Overloaded kitchen",
      targetId: cs.id,
      building: "Campus Kitchen",
      canteen: cs.name,
      waitingMin: 0,
      priority: cs.workloadStatus === "OVERLOADED" ? "High" : "Medium",
      responsible: cs.name,
      recommendedAction: cs.workloadReason || "Adjust kitchen capacity or divert orders",
      resolutionStatus: cs.paused ? "Paused" : "Overloaded",
    });
  }
  for (const b of buildingsList.filter((x) => x.warningStatus !== "Normal")) {
    pushAttention({
      id: b.id,
      key: `point:${b.id}`,
      issueType: "Crowded collection point",
      targetId: b.id,
      building: b.building,
      canteen: "Multiple",
      waitingMin: 0,
      priority: b.warningStatus === "Full" ? "High" : "Medium",
      responsible: "College Admin / Delivery",
      recommendedAction: `${b.activePackets}/${b.capacity} packets in ${b.expectedPeakSlot}`,
      resolutionStatus: b.warningStatus,
    });
  }
  for (const o of classified.filter((x) => x.payment_status === "refund_pending")) {
    pushAttention({
      id: o.id,
      key: `refund:${o.id}`,
      issueType: "Pending refund",
      targetId: o.id,
      building: o.building,
      canteen: o.vendor,
      waitingMin: minsSince(o.cancelled_at || o.updated_at),
      priority: "Medium",
      responsible: "College Admin / Finance",
      recommendedAction: "Confirm simulated online refund",
      resolutionStatus: "Refund pending",
    });
  }
  for (const uo of uncollectedOrders.filter((x) => x.status === "unavailable")) {
    pushAttention({
      id: uo.order_id,
      key: `uncollected:${uo.order_id}`,
      issueType: "Uncollected meal",
      targetId: uo.order_id,
      building: uo.building,
      canteen: uo.vendor,
      waitingMin: minsSince(uo.unavailable_at || uo.arrival_at),
      priority: "Medium",
      responsible: "College Admin",
      recommendedAction: `Verify late collection at ${uo.holding_location || "holding desk"}`,
      resolutionStatus: "Unavailable",
    });
  }
  for (const tk of ticketsList.filter(
    (x) => !["Resolved", "Closed"].includes(String(x.status || "Submitted")),
  )) {
    pushAttention({
      id: tk.id,
      key: `ticket:${tk.id}`,
      issueType: "Unresolved complaint",
      targetId: tk.order_id,
      building: tk.building,
      canteen: tk.vendor,
      waitingMin: minsSince(tk.created_at),
      priority: tk.category === "Payment problem" || tk.category === "Refund problem" ? "High" : "Medium",
      responsible: tk.assigned_to || "College Admin",
      recommendedAction: `Review ${tk.category} complaint`,
      resolutionStatus: tk.status || "Submitted",
    });
  }
  for (const fp of failedPayments) {
    pushAttention({
      id: fp.request_key,
      key: `failedpay:${fp.request_key}`,
      issueType: "Failed payment case",
      targetId: fp.payment_ref,
      building: "Online Checkout",
      canteen: "—",
      waitingMin: minsSince(fp.updated_at),
      priority: "Low",
      responsible: "Student / Admin",
      recommendedAction: `Payment ₹${fp.amount} failed; no order created`,
      resolutionStatus: "Failed",
    });
  }

  return {
    foodDemand,
    today: daily.length,
    active: active.length,
    completed: classified.filter((o) => o.completedToday).length,
    cancelled: classified.filter((o) => o.cancelledToday).length,
    activeBatches: batchesList.length,
    delayed,
    unresolved: unresolvedOrders.length,
    unresolvedOrders,
    needsAttention,
    canteenStats,
    tickets: ticketsList,
    topDishes,
    adminOrders: classified.map((o) => ({
      vendor: o.vendor,
      building: o.building,
      slot: o.slot,
      service_date: o.service_date,
      status: o.status,
      total: o.total,
      qty: o.qty,
      payment_method: o.payment_method,
      payment_status: o.payment_status,
      created_at: o.created_at,
      isHistorical: o.service_date < today.day,
    })),
    vendors,
    issues: ticketsList.length,
    metrics,
    workloads: Object.values(workloads),
    batches: batchesList,
    buildings: buildingsList,
    slots: countBy(
      daily.filter((o) => o.status !== -1),
      "slot",
    ),
    history: countBy(
      orders.filter((o) => o.status !== -1),
      "service_date",
    ),
    activeDelays,
    uncollectedOrders,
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
