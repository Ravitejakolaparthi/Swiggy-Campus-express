export const stages = [
  "Order Confirmed",
  "Vendor Preparing",
  "Ready for Collection",
  "Collected by Delivery Partner",
  "On the Way",
  "Arrived at Collection Point",
  "Ready to Collect",
  "Collected by Student",
];
export const statusName = (n: number) => (n === -1 ? "Cancelled" : stages[n]);
export const paymentStatusLabel = (status?: string) =>
  ({
    pending: "Payment pending (Simulated)",
    paid: "Paid",
    refund_requested: "Refund requested (Simulated)",
    refund_pending: "Demo refund pending (no live provider)",
    refunded: "Refunded",
    refund_failed: "Refund failed (Simulated)",
    failed: "Payment failed (Simulated)",
    not_applicable: "Not applicable",
  })[status || "paid"] || "Paid";
export type Data = Record<string, any>;
export const rupees = (n: number) => "₹" + Number(n).toLocaleString("en-IN");
export const roles = {
  student: "Student",
  canteen: "Canteen Manager",
  delivery: "Delivery Partner",
  admin: "College Administrator",
};
export const mealCategories = [
  "Breakfast",
  "Lunch",
  "Snacks",
  "Beverages",
  "Fast Food",
  "Vegetarian",
  "Non-Vegetarian",
  "Budget Meals",
];
export const demoDomain = "@campus.demo";
export const CAMPUS_TIMEZONE = "Asia/Kolkata";

const istFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: CAMPUS_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function campusClock(input: Date | string | number = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  const parts: Record<string, string> = {};
  for (const p of istFormatter.formatToParts(date)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  const hour = Number(parts.hour);
  const min = Number(parts.minute);
  const second = Number(parts.second);
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    hour,
    minute: hour * 60 + min,
    second,
  };
}

export function campusDay(input: Date | string | number = new Date()) {
  return campusClock(input).day;
}

export function dayOffset(day: string, n: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
}

export function msUntilNextCampusMidnight(
  input: Date | string | number = new Date(),
) {
  const date = input instanceof Date ? input : new Date(input);
  const nextDay = dayOffset(campusDay(date), 1);
  const nextMidnightMs = Date.parse(nextDay + "T00:00:00+05:30");
  return Math.max(250, nextMidnightMs - date.getTime() + 250);
}

export function resolveOrderSchedule<
  T extends Record<string, any>,
>(options: {
  slots: T[];
  slotId?: string;
  requestedDate?: string;
  at?: Date | string | number;
}) {
  const c = campusClock(options.at);
  const serviceDate = c.day;
  const isSlotExpired = (s: T) =>
    s.cutoff !== undefined && s.cutoff !== null
      ? c.minute >= Number(s.cutoff)
      : false;
  const sorted = [...options.slots].sort(
    (a, b) => Number(a.start_min || 0) - Number(b.start_min || 0),
  );
  const nextEligibleSlot = sorted.find((s) => !isSlotExpired(s)) || null;
  const slot = options.slotId
    ? options.slots.find((s) => s.id === options.slotId) || null
    : null;
  const slotExpired = slot ? isSlotExpired(slot) : false;
  const dateMatches =
    options.requestedDate === undefined ||
    options.requestedDate === serviceDate;
  return {
    serviceDate,
    minute: c.minute,
    slot,
    slotExpired,
    nextEligibleSlot,
    allClosed: !nextEligibleSlot,
    dateMatches,
  };
}

export type StockRestorationStatus =
  | "restored"
  | "not_restored"
  | "pending"
  | "unknown";

export function getStockRestorationInfo(o: {
  status: number;
  stock_restored?: number | null;
  stock_restored_qty?: number | null;
  stock_restored_at?: string | null;
}): {
  status: StockRestorationStatus;
  label: string;
  qty: number;
  at: string | null;
} {
  if (o.status !== -1) {
    return { status: "not_restored", label: "Not applicable", qty: 0, at: null };
  }
  const flag = Number(o.stock_restored || 0);
  if (flag === 1) {
    return {
      status: "restored",
      label: "Restored",
      qty: Number(o.stock_restored_qty || 0),
      at: o.stock_restored_at || null,
    };
  }
  if (flag === 2) {
    return {
      status: "not_restored",
      label: "Not restored",
      qty: 0,
      at: null,
    };
  }
  if (flag === 3) {
    return {
      status: "pending",
      label: "Pending",
      qty: 0,
      at: null,
    };
  }
  return {
    status: "unknown",
    label: "Unknown historical status",
    qty: 0,
    at: null,
  };
}

export function filterCatalogMenu<T extends Record<string, any>>(
  menu: T[],
  opts: {
    query?: string;
    diet?: "all" | "veg" | "nonveg";
    category?: string;
    budgetOnly?: boolean;
    maxPrice?: number | null;
    vendor?: string;
    maxPrep?: number | null;
    availableOnly?: boolean;
    slotId?: string;
  },
): T[] {
  const q = (opts.query || "").trim().toLowerCase();
  return menu.filter((m) => {
    if (q) {
      const hay = `${m.name || ""} ${m.vendor || ""} ${m.category || ""} ${m.description || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (opts.vendor && m.vendor_id !== opts.vendor) return false;
    if (opts.category && opts.category !== "All meals" && m.category !== opts.category) {
      return false;
    }
    if (opts.diet === "veg") {
      if (m.veg !== 1 && m.veg !== true) return false;
    } else if (opts.diet === "nonveg") {
      if (m.veg !== 0 && m.veg !== false) return false;
    }
    if (opts.budgetOnly && Number(m.price) > 80) return false;
    if (opts.maxPrice !== undefined && opts.maxPrice !== null && Number(m.price) > opts.maxPrice) {
      return false;
    }
    if (opts.maxPrep !== undefined && opts.maxPrep !== null && Number(m.prep) > opts.maxPrep) {
      return false;
    }
    if (opts.availableOnly) {
      if (!(Number(m.stock) > 0 && Number(m.enabled) === 1 && !m.paused)) {
        return false;
      }
    }
    if (opts.slotId) {
      if (!String(m.slots || "").split(",").includes(opts.slotId)) return false;
    }
    return true;
  });
}

export type OrderBucket =
  | "today"
  | "upcoming"
  | "completed"
  | "cancelled"
  | "needs_review";

export function classifyOrder(
  o: {
    status: number;
    service_date: string;
    created_at?: string;
    updated_at?: string;
    handover_at?: string | null;
    cancelled_at?: string | null;
  },
  todayStr: string = campusDay(),
): {
  bucket: OrderBucket;
  overdue: boolean;
  placedToday: boolean;
  completedToday: boolean;
  cancelledToday: boolean;
  historicalDelivery: boolean;
} {
  const overdue = o.service_date < todayStr && o.status >= 0 && o.status < 7;
  const bucket: OrderBucket =
    o.status === -1
      ? "cancelled"
      : o.status === 7
        ? "completed"
        : overdue
          ? "needs_review"
          : o.service_date > todayStr
            ? "upcoming"
            : "today";
  const placedToday = o.created_at ? campusDay(o.created_at) === todayStr : false;
  const handoverRef = o.handover_at || (o.status === 7 ? o.updated_at : null);
  const completedToday =
    o.status === 7 && Boolean(handoverRef && campusDay(handoverRef) === todayStr);
  const historicalDelivery =
    o.status === 7 && Boolean(handoverRef && campusDay(handoverRef) < todayStr);
  const cancelRef = o.cancelled_at || (o.status === -1 ? o.updated_at : null);
  const cancelledToday =
    o.status === -1 && Boolean(cancelRef && campusDay(cancelRef) === todayStr);
  return {
    bucket,
    overdue,
    placedToday,
    completedToday,
    cancelledToday,
    historicalDelivery,
  };
}

export type PrepUrgency = "Delayed" | "Urgent" | "Due soon" | "On time";

export function computePrepPriority(
  order: {
    service_date?: string;
    start_min?: number;
    status?: number;
    lines?: { qty: number; prep: number; packed_qty?: number }[];
    [key: string]: any;
  },
  at: Date | string | number = new Date(),
): {
  urgency: PrepUrgency;
  rank: number;
  minutesLeft: number;
  deadlineMin: number;
} {
  const c = campusClock(at);
  const deadlineMin = Number(order.start_min || 780);
  const dayDiff = Math.round(
    (Date.parse(order.service_date + "T00:00:00Z") -
      Date.parse(c.day + "T00:00:00Z")) /
      86400000,
  );
  const minutesLeft = dayDiff * 1440 + deadlineMin - c.minute;
  const lines = order.lines || [];
  const remainingMeals = lines.reduce(
    (n, l) => n + Math.max(0, Number(l.qty) - Number(l.packed_qty || 0)),
    0,
  );
  const maxPrep = lines.reduce(
    (m, l) =>
      Number(l.qty) > Number(l.packed_qty || 0)
        ? Math.max(m, Number(l.prep || 10))
        : m,
    0,
  );
  const packingAndDeliveryBuffer = Math.max(5, remainingMeals * 1.5 + 5);
  const neededMinutes = maxPrep + packingAndDeliveryBuffer;
  const urgency: PrepUrgency =
    minutesLeft < 0
      ? "Delayed"
      : minutesLeft <= Math.max(20, neededMinutes)
        ? "Urgent"
        : minutesLeft <= neededMinutes + 30
          ? "Due soon"
          : "On time";
  const rank =
    urgency === "Delayed"
      ? 0
      : urgency === "Urgent"
        ? 1
        : urgency === "Due soon"
          ? 2
          : 3;
  return { urgency, rank, minutesLeft, deadlineMin };
}
