import { all, one, statement as q, clock, serverNow, type Row } from "./db";
import { campusClock } from "../shared";

export type WorkloadStatus = "NORMAL" | "BUSY" | "OVERLOADED";

export type VendorWorkload = {
  vendorId: string;
  vendorName: string;
  status: WorkloadStatus;
  pendingQty: number;
  preparingQty: number;
  preparedQty: number;
  activeOrders: number;
  staffCount: number;
  parallelCapacity: number;
  effectiveParallel: number;
  packingMin: number;
  avgPrepMin: number;
  queueWaitMin: number;
  capacity: number;
  capacityPct: number;
  paused: boolean;
  pausedUntil: string | null;
  pauseReason: string | null;
  reason: string;
};

export function isPausedNow(
  pausedUntil: string | null | undefined,
  atIso: string,
): boolean {
  return Boolean(pausedUntil && pausedUntil > atIso);
}

export function computeVendorWorkload(
  vendor: Row,
  vendorLines: Row[],
  at: Date = serverNow(),
): VendorWorkload {
  const atIso = at.toISOString();
  const todayStr = campusClock(at).day;
  const activeLines = vendorLines.filter(
    (l) =>
      Number(l.order_status) >= 0 &&
      Number(l.order_status) < 3 &&
      String(l.service_date) >= todayStr,
  );
  let pendingQty = 0;
  let preparingQty = 0;
  let preparedQty = 0;
  let prepWeighted = 0;
  let activeUnits = 0;
  const orderIds = new Set<string>();

  for (const l of activeLines) {
    orderIds.add(String(l.order_id));
    const qty = Number(l.qty || 0);
    const prep = Number(l.prep || 10);
    const preparing = Number(l.preparing_qty || 0);
    const prepared = Number(l.prepared_qty || 0);
    const packed = Number(l.packed_qty || 0);
    const pending = Math.max(0, qty - preparing - prepared - packed);
    pendingQty += pending;
    preparingQty += preparing;
    preparedQty += prepared;
    const rem = pending + preparing;
    if (rem > 0) {
      prepWeighted += rem * prep;
      activeUnits += rem;
    }
  }

  const staffCount = Math.max(1, Number(vendor.staff_count || 3));
  const parallelCapacity = Math.max(1, Number(vendor.parallel_capacity || 6));
  const effectiveParallel = Math.max(
    1,
    Math.min(parallelCapacity, staffCount * 2),
  );
  const packingMin = Math.max(1, Number(vendor.packing_min || 4));
  const capacity = Math.max(1, Number(vendor.capacity || 60));
  const avgPrepMin =
    activeUnits > 0 ? Math.round(prepWeighted / activeUnits) : 10;

  const effectiveQueue = pendingQty + preparingQty * 0.6;
  const queueWaitMin =
    effectiveQueue <= 0
      ? 0
      : Math.max(
          2,
          Math.round((effectiveQueue / effectiveParallel) * Math.max(4, avgPrepMin * 0.55)),
        );
  const capacityPct = Math.min(
    200,
    Math.round(((pendingQty + preparingQty) / Math.max(1, capacity * 0.5)) * 100),
  );

  let status: WorkloadStatus = "NORMAL";
  if (
    queueWaitMin >= 25 ||
    pendingQty + preparingQty >= effectiveParallel * 4 ||
    pendingQty + preparingQty >= capacity * 0.85
  ) {
    status = "OVERLOADED";
  } else if (
    queueWaitMin >= 12 ||
    pendingQty + preparingQty >= effectiveParallel * 2 ||
    pendingQty + preparingQty >= capacity * 0.5
  ) {
    status = "BUSY";
  }

  const paused = isPausedNow(vendor.paused_until, atIso);
  const reason = paused
    ? `Temporarily paused${vendor.pause_reason ? ` (${vendor.pause_reason})` : ""} until ${vendor.paused_until}`
    : status === "OVERLOADED"
      ? `Overloaded: ${pendingQty} pending + ${preparingQty} preparing across ${staffCount} staff (${effectiveParallel} parallel) · ~${queueWaitMin} min wait`
      : status === "BUSY"
        ? `Busy: ${pendingQty} pending + ${preparingQty} preparing across ${staffCount} staff · ~${queueWaitMin} min wait`
        : activeUnits > 0
          ? `Normal: ${pendingQty} pending + ${preparingQty} preparing · ~${queueWaitMin} min wait`
          : `Normal: kitchen clear across ${staffCount} staff (${effectiveParallel} parallel)`;

  return {
    vendorId: String(vendor.id),
    vendorName: String(vendor.name),
    status,
    pendingQty,
    preparingQty,
    preparedQty,
    activeOrders: orderIds.size,
    staffCount,
    parallelCapacity,
    effectiveParallel,
    packingMin,
    avgPrepMin,
    queueWaitMin,
    capacity,
    capacityPct,
    paused,
    pausedUntil: paused ? String(vendor.paused_until) : null,
    pauseReason: paused && vendor.pause_reason ? String(vendor.pause_reason) : null,
    reason,
  };
}

export async function loadAllWorkloads(
  db: D1Database,
  at: Date = serverNow(),
): Promise<Record<string, VendorWorkload>> {
  const todayStr = campusClock(at).day;
  const atIso = at.toISOString();
  // Auto-resume expired temporary pauses opportunistically
  try {
    await q(
      db,
      "UPDATE vendors SET paused_until=NULL,pause_reason=NULL WHERE paused_until IS NOT NULL AND paused_until<=?",
      atIso,
    ).run();
    await q(
      db,
      "UPDATE menu SET paused_until=NULL,pause_reason=NULL,enabled=1 WHERE paused_until IS NOT NULL AND paused_until<=?",
      atIso,
    ).run();
  } catch {}

  const [vendors, activeLines] = await Promise.all([
    all(db, "SELECT * FROM vendors ORDER BY rowid"),
    all(
      db,
      "SELECT l.*,o.vendor_id,o.status order_status,b.service_date FROM lines l JOIN orders o ON o.id=l.order_id JOIN batches b ON b.id=o.batch_id WHERE o.status BETWEEN 0 AND 2 AND b.service_date>=?",
      todayStr,
    ),
  ]);

  const map: Record<string, VendorWorkload> = {};
  for (const v of vendors) {
    map[String(v.id)] = computeVendorWorkload(
      v,
      activeLines.filter((l) => l.vendor_id === v.id),
      at,
    );
  }
  return map;
}

export async function evaluateOrderNow(
  db: D1Database,
  options: {
    items: { id: string; qty: number }[];
    buildingId: string;
    pointId?: string;
    slotId?: string;
    pickupMode?: "delivery" | "direct";
    minEatingMin?: number;
    partnerAvailable?: boolean;
  },
  at: Date = serverNow(),
) {
  const c = campusClock(at);
  const atIso = at.toISOString();
  const minEatingMin = Number(options.minEatingMin ?? 10);
  const pickupMode = options.pickupMode === "direct" ? "direct" : "delivery";

  const [slots, menu, vendors, point] = await Promise.all([
    all(db, "SELECT * FROM slots ORDER BY start_min"),
    all(
      db,
      "SELECT m.*,v.name vendor,v.route,v.direct_pickup FROM menu m JOIN vendors v ON m.vendor_id=v.id WHERE m.archived=0",
    ),
    all(db, "SELECT * FROM vendors ORDER BY rowid"),
    options.pointId
      ? one(db, "SELECT * FROM points WHERE id=?", options.pointId)
      : one(db, "SELECT * FROM points WHERE building_id=?", options.buildingId),
  ]);

  const workloads = await loadAllWorkloads(db, at);
  const currentBreak =
    (options.slotId
      ? slots.find((s) => s.id === options.slotId)
      : slots.find(
          (s) => c.minute >= Number(s.start_min) && c.minute < Number(s.end_min),
        )) || null;

  const selectedItems = options.items
    .map((x) => ({
      qty: Number(x.qty || 1),
      dish: menu.find((m) => m.id === x.id),
    }))
    .filter((x) => x.dish);

  const firstDish = selectedItems[0]?.dish || null;
  const vendorId = firstDish ? String(firstDish.vendor_id) : "";
  const vendor = vendors.find((v) => v.id === vendorId) || null;
  const workload = vendorId ? workloads[vendorId] : null;
  const maxPrepMin = selectedItems.reduce(
    (mx, x) => Math.max(mx, Number(x.dish!.prep || 10)),
    0,
  );
  const totalUnits = selectedItems.reduce((n, x) => n + x.qty, 0);

  const deliveryPartner = await one(
    db,
    "SELECT id FROM users WHERE role='delivery' LIMIT 1",
  );
  const partnerAvailable =
    options.partnerAvailable !== undefined
      ? Boolean(options.partnerAvailable)
      : Boolean(deliveryPartner);

  const pointCapacity = Number(point?.capacity || 48);
  let pointBooked = 0;
  if (currentBreak && point) {
    const bookedRow = await one(
      db,
      "SELECT coalesce(sum(l.qty),0) n FROM lines l JOIN orders o ON o.id=l.order_id JOIN batches b ON b.id=o.batch_id WHERE o.status BETWEEN 0 AND 6 AND b.service_date=? AND b.slot_id=? AND b.point_id=?",
      c.day,
      currentBreak.id,
      point.id,
    );
    pointBooked = Number(bookedRow?.n || 0);
  }
  const pointCapacityOk = pointBooked + totalUnits <= pointCapacity;

  const breakEndMin = currentBreak ? Number(currentBreak.end_min) : 0;
  const remainingBreakMin = currentBreak ? breakEndMin - c.minute : 0;
  const kitchenWaitMin = workload ? workload.queueWaitMin : 0;
  const packingMin = workload ? workload.packingMin : 4;
  const travelMin =
    pickupMode === "direct"
      ? 0
      : vendor?.route === "gate"
        ? 10
        : 6;
  const deliveryTravelMin = travelMin;
  const totalLeadMin =
    kitchenWaitMin + maxPrepMin + packingMin + deliveryTravelMin;
  const expectedCollectionMin = c.minute + totalLeadMin;
  const latestAllowedMin = breakEndMin - minEatingMin;

  const itemAvailable = selectedItems.every(
    (x) =>
      x.dish &&
      Number(x.dish.enabled) === 1 &&
      !isPausedNow(x.dish.paused_until, atIso) &&
      Number(x.dish.stock) >= x.qty,
  );
  const vendorPaused = Boolean(workload?.paused);
  const overloaded = workload?.status === "OVERLOADED";
  const partnerOk = pickupMode === "direct" || partnerAvailable;

  const feasible = Boolean(
    currentBreak &&
      selectedItems.length > 0 &&
      itemAvailable &&
      !vendorPaused &&
      !overloaded &&
      partnerOk &&
      pointCapacityOk &&
      remainingBreakMin > minEatingMin &&
      expectedCollectionMin <= latestAllowedMin,
  );

  let reason = "";
  if (!currentBreak) {
    reason = "No active lunch break right now for Order Now.";
  } else if (!itemAvailable) {
    reason = "One or more selected dishes are sold out or temporarily paused.";
  } else if (vendorPaused) {
    reason = workload?.reason || "This canteen is temporarily paused.";
  } else if (overloaded) {
    reason = workload?.reason || "This canteen is currently overloaded.";
  } else if (!partnerOk) {
    reason = "No delivery partner is available right now. Try direct canteen pickup.";
  } else if (!pointCapacityOk) {
    reason = "Collection point capacity is full for this break.";
  } else if (remainingBreakMin <= minEatingMin) {
    reason = `Lunch break ends too soon (${remainingBreakMin} min left; minimum ${minEatingMin} min needed to eat).`;
  } else if (expectedCollectionMin > latestAllowedMin) {
    reason = `Expected collection (${totalLeadMin} min) leaves less than ${minEatingMin} min before the break ends.`;
  } else {
    reason = `Ready in ~${totalLeadMin} min with ${breakEndMin - expectedCollectionMin} min left to eat.`;
  }

  // Smart alternatives when not feasible (or overloaded)
  const fasterDishes = !feasible && currentBreak
    ? menu
        .filter((m) => {
          const w = workloads[String(m.vendor_id)];
          if (
            !w ||
            w.paused ||
            w.status === "OVERLOADED" ||
            Number(m.enabled) !== 1 ||
            isPausedNow(m.paused_until, atIso) ||
            Number(m.stock) <= 0
          ) {
            return false;
          }
          const tMin = pickupMode === "direct" ? 0 : m.route === "gate" ? 10 : 6;
          const eta = c.minute + w.queueWaitMin + Number(m.prep) + w.packingMin + tMin;
          return eta <= latestAllowedMin;
        })
        .sort((a, b) => Number(a.prep) - Number(b.prep))
        .slice(0, 4)
        .map((m) => ({
          id: m.id,
          name: m.name,
          vendorId: m.vendor_id,
          vendor: m.vendor,
          prep: m.prep,
          price: m.price,
        }))
    : [];

  const lessBusyCanteens = vendors
    .filter((v) => {
      const w = workloads[String(v.id)];
      return w && !w.paused && w.status === "NORMAL" && v.id !== vendorId;
    })
    .slice(0, 4)
    .map((v) => ({
      id: v.id,
      name: v.name,
      waitMin: workloads[String(v.id)].queueWaitMin,
      status: workloads[String(v.id)].status,
    }));

  const directPickupOption =
    !feasible &&
    pickupMode === "delivery" &&
    currentBreak &&
    vendor &&
    Number(vendor.direct_pickup ?? 1) === 1 &&
    !vendorPaused &&
    !overloaded &&
    itemAvailable &&
    c.minute + kitchenWaitMin + maxPrepMin + packingMin <= latestAllowedMin
      ? {
          supported: true,
          expectedCollectionMin:
            c.minute + kitchenWaitMin + maxPrepMin + packingMin,
        }
      : null;

  const nextAvailableSlot =
    slots.find((s) => c.minute < Number(s.cutoff)) || null;

  return {
    feasible,
    reason,
    currentMinute: c.minute,
    breakSlot: currentBreak,
    breakEndMin,
    remainingBreakMin,
    minEatingMin,
    kitchenWaitMin,
    foodPrepMin: maxPrepMin,
    packingMin,
    travelMin: deliveryTravelMin,
    totalLeadMin,
    expectedCollectionMin,
    latestAllowedMin,
    partnerAvailable,
    pointCapacityOk,
    workload,
    alternatives: {
      fasterDishes,
      lessBusyCanteens,
      directPickup: directPickupOption,
      nextAvailableSlot,
    },
  };
}
