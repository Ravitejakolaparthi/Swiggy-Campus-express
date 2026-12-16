import { useEffect, useRef, useState } from "react";
import {
  ChefHat,
  ClipboardList,
  Printer,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Boxes,
  Clock3,
  Building2,
  TriangleAlert,
} from "lucide-react";
import { useCampus } from "./context";
import {
  Empty,
  Modal,
  Pill,
  QR,
  Stat,
  niceDate,
  formatCampusTime,
  formatTime,
} from "./common";
import {
  campusDay,
  computePrepPriority,
  paymentStatusLabel,
  rupees,
  type Data,
} from "../shared";
export function MenuEditor({ dish, close }: { dish: Data; close: () => void }) {
  const c = useCampus(),
    [v, V] = useState<Data>({
      ...dish,
      slots:
        typeof dish.slots === "string" ? dish.slots.split(",") : dish.slots,
    }),
    [err, E] = useState(""),
    [remove, D] = useState(false);
  const set = (k: string, x: unknown) => V((v) => ({ ...v, [k]: x }));
  return (
    <Modal title={v.id ? "Edit menu item" : "Add a menu item"} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (await c.act("canteen/menu", v, "Menu saved.")) close();
        }}
      >
        <label>
          Dish name
          <input
            required
            maxLength={80}
            value={v.name}
            onChange={(e) => set("name", e.target.value)}
          />
        </label>
        <div className="formgrid">
          <label>
            Category
            <select
              value={v.category}
              onChange={(e) => set("category", e.target.value)}
            >
              {[
                "Breakfast",
                "Lunch",
                "Snacks",
                "Bakery",
                "Beverages",
                "Fast Food",
              ].map((k) => (
                  <option key={k}>{k}</option>
                ),
              )}
            </select>
          </label>
          {[
            ["price", "Price (₹)", 1],
            ["stock", "Available quantity", 0],
            ["prep", "Prep time (min)", 1],
          ].map(([k, n, min]) => (
            <label key={k}>
              {n}
              <input
                type="number"
                min={min}
                required
                value={v[k as string]}
                onChange={(e) =>
                  set(k as string, e.target.value === "" ? "" : +e.target.value)
                }
              />
            </label>
          ))}
        </div>
        <label>
          Description
          <textarea
            value={v.description}
            onChange={(e) => set("description", e.target.value)}
            maxLength={240}
          />
        </label>
        <label>
          Food image (up to 550 KB)
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (f.size > 550000) {
                E("Choose a file under 550 KB.");
                return;
              }
              const reader = new FileReader();
              reader.onload = () => {
                set("image", reader.result);
                E("");
              };
              reader.readAsDataURL(f);
            }}
          />
        </label>
        <img
          className="editor-preview"
          src={v.image}
          alt="Menu image preview"
        />
        <fieldset>
          <legend>Available lunch slots</legend>
          {c.catalog.slots.map((s: Data) => (
            <label className="check" key={s.id}>
              <input
                type="checkbox"
                checked={v.slots.includes(s.id)}
                onChange={(e) =>
                  set(
                    "slots",
                    e.target.checked
                      ? [...v.slots, s.id]
                      : v.slots.filter((x: string) => x !== s.id),
                  )
                }
              />
              {s.label}
            </label>
          ))}
        </fieldset>
        <div className="actions">
          {["veg", "enabled"].map((k) => (
            <label className="check" key={k}>
              <input
                type="checkbox"
                checked={!!v[k]}
                onChange={(e) => set(k, e.target.checked)}
              />
              {k === "veg" ? "Vegetarian" : "Enabled"}
            </label>
          ))}
        </div>
        {err && <p className="error">{err}</p>}
        <div className="actions">
          <button disabled={c.busy} className="btn primary">
            Save item
          </button>
          {v.id && (
            <button
              type="button"
              className="text-btn danger"
              onClick={async () => {
                if (!remove) {
                  D(true);
                  return;
                }
                if (
                  await c.act(
                    "canteen/menu",
                    { id: v.id, action: "delete" },
                    "Item removed from discovery.",
                  )
                )
                  close();
              }}
            >
              {remove ? "Confirm removal" : "Delete item"}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
export function Kitchen() {
  const c = useCampus();
  const [tab, T] = useState("Preparation"),
    [slot, S] = useState("all"),
    [building, B] = useState("all"),
    [selected, D] = useState<string | null>(null),
    [labels, L] = useState<Data | null>(null),
    [edit, M] = useState<Data | null>(null),
    [view, V] = useState("Dish"),
    [verify, Q] = useState(""),
    [day, Y] = useState(c.catalog.today || "active"),
    [pastDay, PY] = useState("all"),
    [pastStatus, PS] = useState("all"),
    [resolving, RV] = useState<Data | null>(null),
    [resAction, RA] = useState<"complete" | "cancel">("cancel"),
    [resReason, RR] = useState(""),
    [partialQty, PQ] = useState(""),
    [cancelDate, CD] = useState("all"),
    [cancelRefund, CR] = useState("all"),
    [cancelIdQ, CIQ] = useState(""),
    [cancelReasonQ, CRQ] = useState(""),
    [payFrom, PF] = useState(""),
    [payTo, PT] = useState("");
  const all: Data[] = c.overview.orders || [];
  const stats = c.overview.stats || {};
  const workload = c.overview.workload || null;
  const stockHistory: Data[] = c.overview.stockHistory || [];
  const mine = c.catalog.menu.filter(
      (m: Data) => m.vendor_id === c.user?.vendor_id,
    ),
    vendor = c.catalog.vendors.find((v: Data) => v.id === c.user?.vendor_id);
  const todayStr = c.catalog.today;
  const prevTodayRef = useRef(todayStr);
  useEffect(() => {
    if (todayStr && todayStr !== prevTodayRef.current) {
      if (day === prevTodayRef.current || !day) Y(todayStr);
      prevTodayRef.current = todayStr;
    }
  }, [todayStr, day]);
  const isPastDate = day !== "active" && day < todayStr;
  const needsReviewOrders = all.filter((o) => o.overdue),
    active = all.filter(
      (o) =>
        (isPastDate
          ? o.status === 7 || o.status === -1
          : o.status >= 0 && o.status < 3 && !o.overdue) &&
        (slot === "all" || o.slot_id === slot) &&
        (building === "all" || o.building_id === building) &&
        (day === "active" || o.service_date === day),
    ),
    pickupReady = all.filter((o) => o.status === 2 && !o.overdue),
    pickedUp = all.filter((o) => o.status >= 3 && o.status < 7 && !o.overdue),
    pastOrders = all.filter(
      (o) =>
        (o.status === 7 || o.status === -1) &&
        (pastDay === "all" || o.service_date === pastDay) &&
        (pastStatus === "all" ||
          (pastStatus === "completed" ? o.status === 7 : o.status === -1)),
    ),
    cancelledOrders = all.filter(
      (o) =>
        o.status === -1 &&
        (cancelDate === "all" ||
          o.service_date === cancelDate ||
          campusDay(o.cancelled_at || o.updated_at) === cancelDate) &&
        (cancelRefund === "all" || o.payment_status === cancelRefund) &&
        (!cancelIdQ.trim() ||
          o.id.toLowerCase().includes(cancelIdQ.trim().toLowerCase())) &&
        (!cancelReasonQ.trim() ||
          (o.cancel_reason || "")
            .toLowerCase()
            .includes(cancelReasonQ.trim().toLowerCase())),
    );
  const payFiltered = all.filter((o) => {
    const d = o.service_date;
    return (!payFrom || d >= payFrom) && (!payTo || d <= payTo);
  });
  const paySummary = {
    totalOrderValue: payFiltered.reduce((a, o) => a + Number(o.total || 0), 0),
    completedSales: payFiltered
      .filter((o) => o.status === 7)
      .reduce((a, o) => a + Number(o.total || 0), 0),
    campusPassPayments: payFiltered
      .filter((o) => o.status >= 0 && o.payment_method !== "online")
      .reduce((a, o) => a + Number(o.total || 0), 0),
    onlinePayments: payFiltered
      .filter((o) => o.status >= 0 && o.payment_method === "online")
      .reduce((a, o) => a + Number(o.total || 0), 0),
    cancelledOrderValue: payFiltered
      .filter((o) => o.status === -1)
      .reduce((a, o) => a + Number(o.total || 0), 0),
    pendingRefunds: payFiltered
      .filter(
        (o) =>
          o.status === -1 &&
          ["refund_pending", "refund_requested", "refund_failed"].includes(
            String(o.payment_status),
          ),
      )
      .reduce((a, o) => a + Number(o.total || 0), 0),
    completedRefunds: payFiltered
      .filter((o) => o.status === -1 && o.payment_status === "refunded")
      .reduce((a, o) => a + Number(o.total || 0), 0),
    estimatedPayable: payFiltered
      .filter((o) => o.status === 7)
      .reduce((a, o) => a + Number(o.total || 0), 0),
  };
  const activeUpcoming = all.filter(
    (o) => o.status >= 0 && o.status < 7 && !o.overdue,
  ).length;
  const totals: Record<string, Data> = {};
  for (const o of active) {
    const prio = o.priority || computePrepPriority(o);
    for (const l of o.lines) {
      const qty = Number(l.qty);
      const preparing = Number(l.preparing_qty || 0);
      const prepared = Number(l.prepared_qty || 0);
      const packed = Number(l.packed_qty || 0);
      const pending = Math.max(0, qty - preparing - prepared - packed);
      const d = (totals[l.menu_id] ??= {
        id: l.menu_id,
        name: l.name,
        count: 0,
        orderCount: 0,
        fresh: 0,
        preparing: 0,
        prepared: 0,
        packed: 0,
        ready: 0,
        buildings: {},
        slots: {},
        notes: [],
        rank: 99,
        urgency: "On time",
        deadlineMin: prio.deadlineMin,
        rows: [],
      });
      d.count += qty;
      d.orderCount += 1;
      d.fresh += pending;
      d.preparing += preparing;
      d.prepared += prepared;
      d.packed += packed;
      d.ready += packed;
      d.buildings[o.building] = (d.buildings[o.building] || 0) + qty;
      d.slots[o.slot] = (d.slots[o.slot] || 0) + qty;
      if (o.note) d.notes.push({ id: o.id, note: o.note });
      if (prio.rank < d.rank) {
        d.rank = prio.rank;
        d.urgency = prio.urgency;
        d.deadlineMin = prio.deadlineMin;
      }
      d.rows.push({
        ...o,
        priority: prio,
        line: { ...l, pending, preparing, prepared, packed },
      });
    }
  }
  const sortedTotals = Object.entries(totals).sort(
    ([, a], [, b]) =>
      a.rank - b.rank ||
      b.fresh - a.fresh ||
      b.preparing - a.preparing ||
      b.count - a.count,
  );
  const totalFresh = sortedTotals.reduce((n, [, d]) => n + d.fresh, 0);
  const lowStock = mine.filter((m: Data) => m.enabled && m.stock < 5).length;
  const detail = selected ? totals[selected] : null;
  const activeLabels = labels
    ? all.find((o) => o.id === labels.id) || labels
    : null;
  const confirmed = c.overview.dishes || [];
  const menuBlank = {
    name: "",
    category: "Lunch",
    price: 75,
    stock: 20,
    prep: 10,
    veg: true,
    enabled: true,
    slots: c.catalog.slots.map((s: Data) => s.id),
    image: "/images/veg-meals.jpg",
    description: "",
  };
  return (
    <div className="portal">
      <div className="eyebrow">
        <ChefHat size={16} /> CANTEEN OPERATIONS
      </div>
      <h1>{vendor.name}</h1>
      <p className="lead">
        Manage your lunch service, from prep quantities to individually labelled
        packets.
      </p>
      <div className="stats">
        <Stat label="Orders placed today" value={stats.placedToday ?? 0} />
        <Stat label="Confirmed today" value={stats.confirmedToday ?? 0} />
        <Stat label="Preparing today" value={stats.preparingToday ?? 0} />
        <Stat
          label="Ready for pickup today"
          value={stats.readyToday ?? 0}
        />
        <Stat
          label="Estimated revenue today"
          value={rupees(stats.estimatedRevenueToday ?? 0)}
        />
      </div>
      <p className="substats">
        {stats.pickedUpToday ?? 0} picked up by delivery ·{" "}
        {stats.completedToday ?? 0} completed today ·{" "}
        {stats.cancelledToday ?? 0} cancelled today ·{" "}
        {stats.needsReview ?? needsReviewOrders.length} needs review ·{" "}
        {mine.filter((m: Data) => m.enabled && m.stock > 0).length} available
        menu items
      </p>
      {workload && (
        <div className="notice">
          <div>
            <span
              className={
                "pill " +
                (workload.paused || workload.status === "OVERLOADED"
                  ? "red"
                  : workload.status === "BUSY"
                    ? "orange"
                    : "green")
              }
            >
              {workload.paused ? "PAUSED" : workload.status}
            </span>{" "}
            <span>{workload.reason}</span>
          </div>
          <div className="actions">
            <button
              type="button"
              className="btn outline small"
              disabled={c.busy}
              onClick={() =>
                c.act(
                  "canteen/config",
                  {
                    staffCount: workload.staffCount + 1,
                    parallelCapacity: workload.parallelCapacity + 2,
                  },
                  "Kitchen staff capacity increased.",
                )
              }
            >
              Staff: {workload.staffCount} (+1)
            </button>
            {workload.paused ? (
              <button
                type="button"
                className="btn primary small"
                disabled={c.busy}
                onClick={() =>
                  c.act(
                    "canteen/config",
                    { action: "pause", resume: true },
                    `${vendor.name} reopened for ordering.`,
                  )
                }
              >
                Resume kitchen
              </button>
            ) : (
              <button
                type="button"
                className="btn outline small"
                disabled={c.busy}
                onClick={() =>
                  c.act(
                    "canteen/config",
                    {
                      action: "pause",
                      durationMinutes: 15,
                      pauseReason: "Lunch rush catch-up",
                    },
                    `${vendor.name} paused for 15 minutes.`,
                  )
                }
              >
                Pause 15m
              </button>
            )}
          </div>
        </div>
      )}
      <div className="tabs">
        {[
          "Preparation",
          "Pickup & handoff",
          "Needs review",
          "Cancelled orders",
          "Payments",
          "Past orders",
          "Menu management",
          "Canteen assistant",
        ].map((k) => (
          <button
            key={k}
            className={tab === k ? "active" : ""}
            onClick={() => T(k)}
          >
            {k === "Menu management" && lowStock > 0
              ? `Menu management (${lowStock} low)`
              : k === "Preparation" && totalFresh > 0
                ? `Preparation (${totalFresh} ${totalFresh === 1 ? "meal" : "meals"})`
                : k === "Pickup & handoff"
                  ? `Pickup & handoff (${pickupReady.length} ready)`
                  : k === "Needs review"
                    ? `Needs review (${needsReviewOrders.length})`
                    : k === "Cancelled orders"
                      ? `Cancelled (${all.filter((o) => o.status === -1).length})`
                      : k === "Past orders"
                        ? `Past orders (${pastOrders.length})`
                        : k}
          </button>
        ))}
      </div>
      {tab === "Preparation" && (
        <>
          <div className="section-head">
            <div>
              <h2>Preparation board</h2>
              <p>Active meal quantities and destination buildings.</p>
            </div>
            <button
              className="btn outline small"
              onClick={() => window.print()}
            >
              <Printer size={15} />
              Print prep list
            </button>
          </div>
          <div className="filter-panel compact">
            <label>
              Group by
              <select value={view} onChange={(e) => V(e.target.value)}>
                <option>Dish</option>
                <option>Slot</option>
                <option>Building</option>
                <option>Order</option>
              </select>
            </label>
            <label>
              Service date
              <select value={day} onChange={(e) => Y(e.target.value)}>
                <option value={todayStr}>
                  Today ({niceDate(todayStr)})
                </option>
                <option value="active">All active dates</option>
                {[...new Set(all.map((o) => o.service_date))]
                  .filter((v) => v !== todayStr)
                  .sort()
                  .reverse()
                  .map((v) => (
                    <option key={v} value={v}>
                      {niceDate(v)} ({v})
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Building
              <select value={building} onChange={(e) => B(e.target.value)}>
                <option value="all">All buildings</option>
                {c.catalog.buildings.map((b: Data) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Lunch slot
              <select value={slot} onChange={(e) => S(e.target.value)}>
                <option value="all">All slots</option>
                {c.catalog.slots.map((s: Data) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {totalFresh > 0 && (
            <div className="notice">
              <ChefHat size={18} />
              <span>
                <strong>{totalFresh}</strong> new{" "}
                {totalFresh === 1 ? "meal" : "meals"} waiting to be prepared.
              </span>
            </div>
          )}
          {view === "Dish" ? (
            <div className="three-grid">
              {sortedTotals.map(([id, d]) => {
                const toPrepare = d.fresh + d.preparing + d.prepared;
                const urgClass =
                  d.urgency === "Delayed"
                    ? "red"
                    : d.urgency === "Urgent"
                      ? "orange"
                      : d.urgency === "Due soon"
                        ? "wait"
                        : "ok";
                return (
                  <button
                    key={id}
                    className="prep-card"
                    onClick={() => {
                      D(id);
                      PQ("");
                    }}
                  >
                    <div className="between">
                      <ChefHat size={21} />
                      <span className={"pill " + urgClass}>
                        {d.urgency} · {formatTime(d.deadlineMin)}
                      </span>
                    </div>
                    <strong>{toPrepare > 0 ? toPrepare : d.count}</strong>
                    <h3>{d.name}</h3>
                    <small>
                      {[
                        d.fresh > 0 ? `${d.fresh} pending` : "",
                        d.preparing > 0 ? `${d.preparing} preparing` : "",
                        d.prepared > 0 ? `${d.prepared} prepared` : "",
                        d.packed > 0 ? `${d.packed} packed` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}{" "}
                      · {d.count} total · {d.orderCount}{" "}
                      {d.orderCount === 1 ? "order" : "orders"}
                    </small>
                    <small>
                      {Object.entries(d.buildings)
                        .map(([k, v]) => k + " · " + v)
                        .join("  /  ")}
                    </small>
                    <small>
                      Slots: {Object.keys(d.slots).join(", ")}
                      {d.notes.length > 0
                        ? ` · ⚠ ${d.notes.length} special ${d.notes.length === 1 ? "note" : "notes"}`
                        : ""}
                    </small>
                  </button>
                );
              })}
            </div>
          ) : view === "Slot" ? (
            <div className="three-grid">
              {c.catalog.slots
                .filter((s: Data) => active.some((o) => o.slot_id === s.id))
                .map((s: Data) => {
                  const slotOrders = active.filter((o) => o.slot_id === s.id);
                  const pendingIds = slotOrders
                    .filter((o) => o.status < 2)
                    .map((o) => o.id);
                  const readyCount = slotOrders.filter(
                    (o) => o.status === 2,
                  ).length;
                  const bhavans = slotOrders.reduce(
                    (acc: Record<string, number>, o) => ({
                      ...acc,
                      [o.building]:
                        (acc[o.building] || 0) +
                        o.lines.reduce((n: number, l: Data) => n + l.qty, 0),
                    }),
                    {},
                  );
                  return (
                    <article className="panel" key={s.id}>
                      <div className="between">
                        <Clock3 size={20} />
                        <span
                          className={
                            pendingIds.length ? "pill wait" : "pill ok"
                          }
                        >
                          {pendingIds.length
                            ? `${pendingIds.length} to prepare`
                            : "Slot ready ✓"}
                        </span>
                      </div>
                      <h3>{s.label}</h3>
                      <small>
                        {slotOrders.length}{" "}
                        {slotOrders.length === 1 ? "order" : "orders"} ·{" "}
                        {readyCount} ready for pickup
                      </small>
                      <small>
                        {Object.entries(bhavans)
                          .map(([k, v]) => `${k} · ${v}`)
                          .join(" / ")}
                      </small>
                      {pendingIds.length > 0 && (
                        <button
                          className="btn primary small"
                          disabled={c.busy}
                          onClick={() =>
                            c.act(
                              "canteen/batch",
                              { orders: pendingIds, target: 2 },
                              `Marked all ${pendingIds.length} ${pendingIds.length === 1 ? "order" : "orders"} in ${s.label} ready for pickup.`,
                            )
                          }
                        >
                          Mark slot ready ({pendingIds.length})
                        </button>
                      )}
                    </article>
                  );
                })}
            </div>
          ) : view === "Building" ? (
            <div className="three-grid">
              {c.catalog.buildings
                .filter((b: Data) => active.some((o) => o.building_id === b.id))
                .map((b: Data) => (
                  <article className="panel" key={b.id}>
                    <Building2 />
                    <h3>{b.name}</h3>
                    {Object.entries(totals)
                      .filter(([, d]) => d.buildings[b.name])
                      .map(([id, d]) => (
                        <button
                          className="ledger-line full"
                          key={id}
                          onClick={() => D(id)}
                        >
                          {d.name}
                          <b>{d.buildings[b.name]}</b>
                        </button>
                      ))}
                  </article>
                ))}
            </div>
          ) : (
            <div className="panel">
              {[...active]
                .sort((a, b) => a.status - b.status || b.created_at.localeCompare(a.created_at))
                .map((o: Data) => (
                  <div className="packet-row" key={o.id}>
                    <div className="between">
                      <b className="ref">{o.id}</b>
                      <Pill n={o.status} />
                    </div>
                    <p>
                      {o.lines.map((l: Data) => l.qty + " × " + l.name).join(", ")} ·{" "}
                      {rupees(o.total)} (
                      {o.payment_method === "online" ? "Online" : "Campus Pass"} ·{" "}
                      {paymentStatusLabel(o.payment_status)})
                    </p>
                    <small>
                      {o.building} · {o.point} · {niceDate(o.service_date)} ·{" "}
                      {o.slot} (Deadline {formatTime(o.start_min)} ·{" "}
                      {(o.priority || computePrepPriority(o)).urgency}) ·{" "}
                      {o.packets.filter((pk: Data) => pk.packed_at).length} of{" "}
                      {o.packets.length}{" "}
                      {o.packets.length === 1 ? "packet" : "packets"} packed ·
                      Placed{" "}
                      {formatCampusTime(o.created_at)}
                    </small>
                    <small>
                      Items:{" "}
                      {o.lines
                        .map((l: Data) => {
                          const st =
                            Number(l.packed_qty || 0) >= Number(l.qty)
                              ? "Packed"
                              : Number(l.prepared_qty || 0) > 0
                                ? "Prepared"
                                : Number(l.preparing_qty || 0) > 0
                                  ? "Preparing"
                                  : "Pending";
                          return `${l.qty}× ${l.name} (${st})`;
                        })
                        .join(" · ")}
                    </small>
                    {o.note && (
                      <p>
                        <strong>Special request:</strong> {o.note}
                      </p>
                    )}
                    <div className="actions">
                      {o.status < 2 && (
                        <button
                          className="btn primary small"
                          disabled={c.busy}
                          onClick={() =>
                            c.act(
                              "canteen/step",
                              { order: o.id, from: o.status },
                              "Order status updated.",
                            )
                          }
                        >
                          {o.status === 0
                            ? "Start preparing"
                            : "Mark ready for pickup"}
                        </button>
                      )}
                      {o.status === 0 && (
                        <button
                          className="btn outline small danger"
                          disabled={c.busy}
                          onClick={() =>
                            c.act(
                              "canteen/reject",
                              { order: o.id },
                              "Order rejected and refunded.",
                            )
                          }
                        >
                          Reject & refund
                        </button>
                      )}
                      <button
                        className="btn outline small"
                        onClick={() => {
                          L(o);
                          Q("");
                        }}
                      >
                        Packet labels
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}
          {!active.length && (
            <Empty>
              No {isPastDate ? "past" : "active"} orders for{" "}
              {day === "active" ? "this selection" : niceDate(day)}.
              {day === todayStr && activeUpcoming > 0 && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => Y("active")}
                  >
                    View all active dates ({activeUpcoming} upcoming)
                  </button>
                </>
              )}
            </Empty>
          )}
        </>
      )}
      {tab === "Pickup & handoff" && (
        <>
          <div className="section-head">
            <div>
              <h2>Ready for delivery pickup ({pickupReady.length})</h2>
              <p>
                Orders packed at the canteen counter waiting for the delivery
                partner to scan and collect.
              </p>
            </div>
          </div>
          <div className="panel">
            {!pickupReady.length ? (
              <Empty>No orders waiting for delivery pickup right now.</Empty>
            ) : (
              pickupReady.map((o: Data) => (
                <div className="packet-row" key={o.id}>
                  <div className="between">
                    <b className="ref">{o.id}</b>
                    <Pill n={o.status} />
                  </div>
                  <p>
                    {o.lines.map((l: Data) => l.qty + " × " + l.name).join(", ")}{" "}
                    · {o.building} ({o.point})
                  </p>
                  <small>
                    {niceDate(o.service_date)} · {o.slot} · Packets:{" "}
                    {o.packets.map((p: Data) => p.code).join(", ")}
                  </small>
                  <div className="actions">
                    <button
                      className="btn primary small"
                      onClick={() => {
                        L(o);
                        Q("");
                      }}
                    >
                      Packet labels & handoff
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="section-head">
            <div>
              <h2>Picked up by delivery partner ({pickedUp.length})</h2>
              <p>
                Orders already scanned and collected from your canteen, currently
                en route or awaiting student collection.
              </p>
            </div>
          </div>
          <div className="panel">
            {!pickedUp.length ? (
              <Empty>No orders have been picked up yet.</Empty>
            ) : (
              pickedUp.map((o: Data) => {
                const firstScan = o.packets.find((p: Data) => p.verified_at);
                return (
                  <div className="packet-row" key={o.id}>
                    <div className="between">
                      <b className="ref">{o.id}</b>
                      <Pill n={o.status} />
                    </div>
                    <p>
                      {o.lines
                        .map((l: Data) => l.qty + " × " + l.name)
                        .join(", ")}{" "}
                      · {o.building} ({o.point})
                    </p>
                    <small>
                      {niceDate(o.service_date)} · {o.slot}
                      {firstScan?.verified_at
                        ? " · Picked up at " +
                          new Date(firstScan.verified_at).toLocaleTimeString(
                            "en-IN",
                            {
                              hour: "2-digit",
                              minute: "2-digit",
                              timeZone: "Asia/Kolkata",
                            },
                          )
                        : ""}
                    </small>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
      {tab === "Needs review" && (
        <>
          <div className="section-head">
            <div>
              <h2>Needs review (previous-day unfinished orders)</h2>
              <p>
                Overdue orders from previous service dates cannot be prepared
                today. Review payment details and resolve each order with a
                recorded reason.
              </p>
            </div>
          </div>
          <div className="panel">
            {!needsReviewOrders.length ? (
              <Empty>No previous-day unfinished orders need review.</Empty>
            ) : (
              needsReviewOrders.map((o) => (
                <div className="packet-row" key={o.id}>
                  <div className="between">
                    <b className="ref">{o.id}</b>
                    <Pill n={o.status} />
                  </div>
                  <p>
                    {o.lines.map((l: Data) => l.qty + " × " + l.name).join(", ")}{" "}
                    · {rupees(o.total)} (
                    {o.payment_method === "online" ? "Online" : "Campus Pass"} ·{" "}
                    {paymentStatusLabel(o.payment_status)})
                  </p>
                  <small>
                    {o.building} · {o.point} · Service{" "}
                    {niceDate(o.service_date)} · {o.slot} · Placed{" "}
                    {niceDate(campusDay(o.created_at))}{" "}
                    {formatCampusTime(o.created_at)}
                  </small>
                  {o.status >= 3 && (
                    <small>
                      Already collected by delivery partner — traceable until
                      resolved.
                    </small>
                  )}
                  <div className="actions">
                    <button
                      className="btn primary small"
                      onClick={() => {
                        RV(o);
                        RA(o.status >= 3 ? "complete" : "cancel");
                        RR("");
                      }}
                    >
                      Resolve order
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}
      {tab === "Cancelled orders" && (
        <>
          <div className="section-head">
            <div>
              <h2>Cancelled orders & refunds</h2>
              <p>
                Track cancelled quantities, stock restoration, cancellation
                reasons, and refund status.
              </p>
            </div>
          </div>
          <div className="filter-panel compact">
            <label>
              Order ID
              <input
                value={cancelIdQ}
                onChange={(e) => CIQ(e.target.value)}
                placeholder="Search CE-..."
              />
            </label>
            <label>
              Reason
              <input
                value={cancelReasonQ}
                onChange={(e) => CRQ(e.target.value)}
                placeholder="Search reason..."
              />
            </label>
            <label>
              Date
              <select value={cancelDate} onChange={(e) => CD(e.target.value)}>
                <option value="all">All dates</option>
                {[
                  ...new Set(
                    all
                      .filter((o) => o.status === -1)
                      .map((o) => o.service_date),
                  ),
                ]
                  .sort()
                  .reverse()
                  .map((v) => (
                    <option key={v} value={v}>
                      {niceDate(v)} ({v})
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Refund status
              <select
                value={cancelRefund}
                onChange={(e) => CR(e.target.value)}
              >
                <option value="all">All statuses</option>
                <option value="refunded">Refunded</option>
                <option value="refund_pending">Refund pending</option>
                <option value="refund_failed">Refund failed</option>
              </select>
            </label>
          </div>
          <div className="panel">
            {!cancelledOrders.length ? (
              <Empty>No cancelled orders match these filters.</Empty>
            ) : (
              cancelledOrders.map((o) => (
                <div className="packet-row" key={o.id}>
                  <div className="between">
                    <b className="ref">{o.id}</b>
                    <Pill n={o.status} />
                  </div>
                  <p>
                    {o.lines
                      .map((l: Data) => l.qty + " × " + l.name)
                      .join(", ")}{" "}
                    · {rupees(o.total)} (
                    {o.payment_method === "online"
                      ? "Online (Simulated)"
                      : "Campus Pass"}{" "}
                    · {paymentStatusLabel(o.payment_status)})
                  </p>
                  <small>
                    Cancelled by: <strong>{o.cancelled_by || "system"}</strong>{" "}
                    · Reason: {o.cancel_reason || "Cancelled"} · Stock
                    restoration:{" "}
                    <strong>
                      {o.stockRestoration?.label ||
                        (o.stock_restored
                          ? "Restored"
                          : "Unknown historical status")}
                    </strong>
                    {o.stockRestoration?.qty
                      ? ` (${o.stockRestoration.qty} portions)`
                      : ""}{" "}
                    · Stage: {o.cancel_stage || "Order Confirmed"}
                  </small>
                  <small>
                    Refund ref: {o.refund_ref || o.id} · Date & time:{" "}
                    {o.cancelled_at
                      ? `${niceDate(campusDay(o.cancelled_at))} ${formatCampusTime(o.cancelled_at)}`
                      : niceDate(o.service_date)}
                    {o.payment_status === "refunded" && o.refund_at
                      ? ` · Completed ${formatCampusTime(o.refund_at)}`
                      : ""}
                  </small>
                  {o.payment_method === "online" &&
                    ["refund_pending", "refund_requested", "refund_failed"].includes(
                      o.payment_status,
                    ) && (
                      <div className="actions">
                        <button
                          className="btn primary small"
                          disabled={c.busy}
                          onClick={() =>
                            c.act(
                              "canteen/refund-step",
                              { order: o.id, status: "refunded" },
                              `Simulated online refund completed for ${o.id}.`,
                            )
                          }
                        >
                          Complete simulated refund
                        </button>
                        {o.payment_status !== "refund_failed" && (
                          <button
                            className="btn outline small danger"
                            disabled={c.busy}
                            onClick={() =>
                              c.act(
                                "canteen/refund-step",
                                { order: o.id, status: "refund_failed" },
                                `Marked simulated refund failed for ${o.id}.`,
                              )
                            }
                          >
                            Simulate refund failure
                          </button>
                        )}
                      </div>
                    )}
                </div>
              ))
            )}
          </div>
        </>
      )}
      {tab === "Payments" && (
        <>
          <div className="section-head">
            <div>
              <h2>Canteen payments & settlement</h2>
              <p>
                Financial summary for {vendor.name} only (configured 100%
                pass-through prototype settlement; no commission deducted).
              </p>
            </div>
            <button
              className="btn outline small"
              onClick={() => {
                const header =
                  "OrderID,ServiceDate,Slot,Status,PaymentMethod,PaymentStatus,Total,RefundRef,CancelledAt\n";
                const rows = payFiltered
                  .map((o) =>
                    [
                      o.id,
                      o.service_date,
                      `"${o.slot}"`,
                      o.status,
                      o.payment_method,
                      o.payment_status,
                      o.total,
                      o.refund_ref || "",
                      o.cancelled_at || "",
                    ].join(","),
                  )
                  .join("\n");
                const blob = new Blob([header + rows], {
                  type: "text/csv;charset=utf-8",
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `${vendor.id}-payments-${payFrom || "all"}-${payTo || "all"}.csv`;
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download CSV ({payFiltered.length})
            </button>
          </div>
          <div className="filter-panel compact">
            <label>
              From date
              <input
                type="date"
                value={payFrom}
                onChange={(e) => PF(e.target.value)}
              />
            </label>
            <label>
              To date
              <input
                type="date"
                value={payTo}
                onChange={(e) => PT(e.target.value)}
              />
            </label>
            <div className="actions">
              <button
                type="button"
                className="btn outline small"
                onClick={() => {
                  PF(todayStr);
                  PT(todayStr);
                }}
              >
                Today only
              </button>
              <button
                type="button"
                className="btn outline small"
                onClick={() => {
                  PF("");
                  PT("");
                }}
              >
                All dates
              </button>
            </div>
          </div>
          <div className="stats">
            <Stat
              label="Total order value"
              value={rupees(paySummary.totalOrderValue)}
            />
            <Stat
              label="Completed sales"
              value={rupees(paySummary.completedSales)}
            />
            <Stat
              label="Campus Pass payments"
              value={rupees(paySummary.campusPassPayments)}
            />
            <Stat
              label="Online payments"
              value={rupees(paySummary.onlinePayments)}
            />
            <Stat
              label="Cancelled order value"
              value={rupees(paySummary.cancelledOrderValue)}
            />
            <Stat
              label="Pending refunds"
              value={rupees(paySummary.pendingRefunds)}
            />
            <Stat
              label="Completed refunds"
              value={rupees(paySummary.completedRefunds)}
            />
            <Stat
              label="Estimated payable to canteen"
              value={rupees(paySummary.estimatedPayable)}
            />
          </div>
        </>
      )}
      {tab === "Past orders" && (
        <>
          <div className="section-head">
            <div>
              <h2>Past orders</h2>
              <p>
                Completed and cancelled orders across previous and current
                service dates.
              </p>
            </div>
            <div className="actions">
              <label>
                Status
                <select
                  value={pastStatus}
                  onChange={(e) => PS(e.target.value)}
                >
                  <option value="all">Completed & cancelled</option>
                  <option value="completed">Completed only</option>
                  <option value="cancelled">Cancelled only</option>
                </select>
              </label>
              <label>
                Filter by date
                <select value={pastDay} onChange={(e) => PY(e.target.value)}>
                  <option value="all">All dates</option>
                  {[
                    ...new Set(
                      all
                        .filter((o) => o.status === 7 || o.status === -1)
                        .map((o) => o.service_date),
                    ),
                  ]
                    .sort()
                    .reverse()
                    .map((v) => (
                      <option key={v} value={v}>
                        {niceDate(v)} ({v})
                      </option>
                    ))}
                </select>
              </label>
            </div>
          </div>
          <div className="panel">
            {!pastOrders.length ? (
              <Empty>No past orders for this date.</Empty>
            ) : (
              pastOrders.map((o: Data) => (
                <div className="packet-row" key={o.id}>
                  <div className="between">
                    <b className="ref">{o.id}</b>
                    <Pill n={o.status} />
                  </div>
                  <p>
                    {o.lines.map((l: Data) => l.qty + " × " + l.name).join(", ")}{" "}
                    · {rupees(o.total)} (
                    {o.payment_method === "online" ? "Online" : "Campus Pass"} ·{" "}
                    {paymentStatusLabel(o.payment_status)})
                  </p>
                  <small>
                    {o.building} · {o.point} · Service{" "}
                    {niceDate(o.service_date)} · {o.slot} · Placed{" "}
                    {niceDate(campusDay(o.created_at))}{" "}
                    {formatCampusTime(o.created_at)}
                    {o.handover_at
                      ? ` · Handed over ${niceDate(campusDay(o.handover_at))} ${formatCampusTime(o.handover_at)}`
                      : ""}
                    {o.cancelled_at
                      ? ` · Cancelled ${niceDate(campusDay(o.cancelled_at))} ${formatCampusTime(o.cancelled_at)}`
                      : ""}
                  </small>
                </div>
              ))
            )}
          </div>
        </>
      )}
      {tab === "Menu management" && (
        <>
          <div className="section-head">
            <h2>Kitchen menu</h2>
            <button className="btn primary small" onClick={() => M(menuBlank)}>
              <Plus size={15} />
              Add item
            </button>
          </div>
          <div className="menu-manage">
            {mine.map((m: Data) => (
              <div className="panel manage-row" key={m.id}>
                <img src={m.image} alt="" />
                <div>
                  <div className="between">
                    <h3>{m.name}</h3>
                    {(m.stock === 0 || !m.enabled) && (
                      <span className="pill off">
                        {!m.enabled ? "Paused" : "Sold out"}
                      </span>
                    )}
                    {m.enabled && m.stock > 0 && m.stock < 5 && (
                      <span className="pill wait">Low stock ({m.stock})</span>
                    )}
                  </div>
                  <small>
                    {m.category} · {rupees(m.price)} · {m.prep} min · {m.stock}{" "}
                    available
                  </small>
                </div>
                <div className="actions">
                  <button
                    className="btn outline small"
                    disabled={c.busy}
                    onClick={() =>
                      c.act(
                        "canteen/menu",
                        { action: "quick", id: m.id, stock: m.stock + 10 },
                        `Added +10 stock to ${m.name}.`,
                      )
                    }
                  >
                    +10
                  </button>
                  <button
                    className="btn outline small"
                    disabled={c.busy || m.stock === 0}
                    onClick={() =>
                      c.act(
                        "canteen/menu",
                        { action: "quick", id: m.id, stock: 0 },
                        `${m.name} marked sold out.`,
                      )
                    }
                  >
                    Sold out
                  </button>
                  <button
                    className="btn outline small"
                    disabled={c.busy}
                    onClick={() =>
                      c.act(
                        "canteen/menu",
                        m.paused
                          ? { action: "pause", id: m.id, resume: true }
                          : {
                              action: "pause",
                              id: m.id,
                              durationMinutes: 15,
                              pauseReason: "Temporary prep pause",
                            },
                        m.paused
                          ? `${m.name} resumed.`
                          : `${m.name} paused for 15 min.`,
                      )
                    }
                  >
                    {m.paused ? "Resume" : "Pause 15m"}
                  </button>
                  <button
                    className="btn outline small"
                    disabled={c.busy}
                    onClick={() =>
                      c.act(
                        "canteen/menu",
                        { action: "quick", id: m.id, enabled: !m.enabled },
                        m.enabled ? `${m.name} disabled.` : `${m.name} enabled.`,
                      )
                    }
                  >
                    {m.enabled ? "Disable" : "Enable"}
                  </button>
                  <button className="btn dark small" onClick={() => M(m)}>
                    Edit
                  </button>
                </div>
              </div>
            ))}
          </div>
          {stockHistory.length > 0 && (
            <div className="panel">
              <h3>Recent stock changes</h3>
              {stockHistory.map((sc: Data) => (
                <div className="ledger-line" key={sc.id}>
                  <div>
                    <b>
                      {sc.item_name} ({sc.delta > 0 ? `+${sc.delta}` : sc.delta})
                    </b>
                    <small>
                      {sc.reason} · {formatCampusTime(sc.at)}
                    </small>
                  </div>
                  {!sc.undone_by && !String(sc.reason).startsWith("Undo:") ? (
                    <button
                      className="btn outline small"
                      disabled={c.busy}
                      onClick={() =>
                        c.act(
                          "canteen/menu",
                          { action: "undo", changeId: sc.id },
                          `Undid stock change for ${sc.item_name}.`,
                        )
                      }
                    >
                      Undo
                    </button>
                  ) : (
                    <small>{sc.undone_by ? "Undone" : "Undo entry"}</small>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {tab === "Canteen assistant" && (
        <>
          <div className="panel">
            <div className="eyebrow">
              <ClipboardList size={16} /> CONFIRMED ORDERS
            </div>
            <h2>Current preparation quantities</h2>
            {confirmed.map((d: Data) => (
              <div className="ledger-line" key={d.id}>
                <b>{d.name}</b>
                <span>
                  {Object.entries(d.buildings)
                    .map(([k, v]) => k + " × " + v)
                    .join(" · ")}
                </span>
                <strong>
                  {d.orderCount ?? d.orders?.length ?? 0} orders · {d.quantity}{" "}
                  meals
                </strong>
              </div>
            ))}
            {!confirmed.length && <p>No active orders.</p>}
            <button className="text-btn" onClick={() => T("Preparation")}>
              Open preparation lists
            </button>
          </div>
          <div className="panel predictions">
            <div className="eyebrow">
              <Sparkles size={16} /> AI DEMAND PREDICTIONS
            </div>
            <h2>Estimated additional demand</h2>
            <p>
              Local estimates use average daily quantities from completed
              historical service days, less meals already booked for the
              selected date.
            </p>
            <label>
              Forecast date
              <select
                value={day === "active" ? c.catalog.slots[1].date : day}
                onChange={(e) => Y(e.target.value)}
              >
                {[
                  ...new Set<string>([
                    c.catalog.today,
                    c.catalog.slots[1].date,
                    ...all.map((o) => o.service_date),
                  ]),
                ]
                  .sort()
                  .reverse()
                  .map((date) => (
                    <option key={date}>{date}</option>
                  ))}
              </select>
            </label>
            {mine.map((m: Data) => {
              const forecast = c.overview.forecasts.find(
                (f: Data) => f.menu_id === m.id,
              );
              const booked = all
                .filter(
                  (o) =>
                    o.status >= 0 &&
                    o.service_date ===
                      (day === "active" ? c.catalog.slots[1].date : day),
                )
                .reduce(
                  (n, o) =>
                    n +
                    o.lines
                      .filter((l: Data) => l.menu_id === m.id)
                      .reduce((a: number, l: Data) => a + l.qty, 0),
                  0,
                );
              const est = forecast
                ? Math.max(0, Math.round(forecast.typical - booked))
                : null;
              return (
                <div className="ledger-line" key={m.id}>
                  <div>
                    <b>{m.name}</b>
                    <small>
                      {forecast
                        ? `Avg ${forecast.typical}/day (${forecast.days} days) · Booked ${booked} · Unreserved stock ${m.stock}`
                        : `Booked ${booked} · Stock ${m.stock} · No completed history`}
                    </small>
                  </div>
                  <b>
                    {est === null
                      ? "Insufficient history"
                      : `${est} additional · ${Math.max(0, est - m.stock) > 0 ? `${Math.max(0, est - m.stock)} shortage` : "Stock OK"}`}
                  </b>
                  {(m.stock < 8 || (est !== null && est >= m.stock)) && (
                    <span className="pill orange">
                      Stock risk · {m.stock} left
                    </span>
                  )}
                </div>
              );
            })}
            <button className="text-btn" onClick={() => T("Menu management")}>
              Adjust stock
            </button>
          </div>
        </>
      )}
      {detail && (
        <Modal
          wide
          title={`${detail.name} — ${detail.count} ${detail.count === 1 ? "meal" : "meals"} (${detail.orderCount} ${detail.orderCount === 1 ? "order" : "orders"})`}
          close={() => D(null)}
        >
          <p>
            <strong>{detail.urgency}</strong> · Deadline{" "}
            {formatTime(detail.deadlineMin)} ·{" "}
            {[
              detail.fresh ? `${detail.fresh} to prepare` : "",
              detail.preparing ? `${detail.preparing} preparing` : "",
              detail.prepared ? `${detail.prepared} prepared` : "",
              detail.packed ? `${detail.packed} packed` : "",
            ]
              .filter(Boolean)
              .join(" · ") || `${detail.count} total`}
          </p>
          <small>
            Buildings:{" "}
            {Object.entries(detail.buildings)
              .map(([k, v]) => `${k} (${v})`)
              .join(", ")}{" "}
            · Slots:{" "}
            {Object.entries(detail.slots)
              .map(([k, v]) => `${k} (${v})`)
              .join(", ")}
          </small>
          {detail.notes.length > 0 && (
            <div className="notice">
              <TriangleAlert size={16} />
              <span>
                <strong>Special instructions ({detail.notes.length}):</strong>{" "}
                {detail.notes
                  .map((n: Data) => `${n.id}: ${n.note}`)
                  .join(" · ")}
              </span>
            </div>
          )}
          {(() => {
            const openOrderIds = detail.rows
              .filter((o: Data) => o.line.packed < o.line.qty && o.status < 2)
              .map((o: Data) => o.id);
            if (openOrderIds.length <= 1) return null;
            const qtyParam =
              partialQty && Number(partialQty) > 0
                ? Number(partialQty)
                : undefined;
            const totalRemaining =
              detail.fresh + detail.preparing + detail.prepared;
            const dishPayload = (
              action: "start" | "prepare" | "pack" | "prepare_and_pack",
            ) => ({
              menuId: detail.id,
              action,
              orders: openOrderIds,
              slot: slot === "all" ? undefined : slot,
              date: day === "active" ? undefined : day,
              qty: qtyParam,
            });
            return (
              <div className="actions">
                {totalRemaining > 1 && (
                  <label>
                    Qty (optional)
                    <input
                      type="number"
                      min={1}
                      max={detail.count}
                      placeholder="All"
                      value={partialQty}
                      onChange={(e) => PQ(e.target.value)}
                      style={{ width: "84px" }}
                    />
                  </label>
                )}
                {totalRemaining > 0 && (
                  <button
                    className="btn primary small"
                    disabled={c.busy}
                    onClick={() =>
                      c.act(
                        "canteen/dish-step",
                        dishPayload("prepare_and_pack"),
                        `Prepared & packed ${detail.name}.`,
                      )
                    }
                  >
                    Prepare &amp; pack ({qtyParam || totalRemaining})
                  </button>
                )}
                {detail.fresh > 0 && (
                  <button
                    className="btn outline small"
                    disabled={c.busy}
                    onClick={() =>
                      c.act(
                        "canteen/dish-step",
                        dishPayload("start"),
                        `Started preparing ${detail.name}.`,
                      )
                    }
                  >
                    Start preparing ({qtyParam || detail.fresh})
                  </button>
                )}
                {detail.prepared > 0 && (
                  <button
                    className="btn outline small"
                    disabled={c.busy}
                    onClick={() =>
                      c.act(
                        "canteen/dish-step",
                        dishPayload("pack"),
                        `Packed ${detail.name} portions.`,
                      )
                    }
                  >
                    Pack prepared ({qtyParam || detail.prepared})
                  </button>
                )}
              </div>
            );
          })()}
          {detail.rows.map((o: Data) => {
            const linePacked = o.line.packed >= o.line.qty;
            const totalPackets = o.packets.length;
            const packedPackets = o.packets.filter(
              (pk: Data) => pk.packed_at,
            ).length;
            return (
              <div className="packet-row" key={o.id}>
                <div className="between">
                  <b className="ref">{o.id}</b>
                  <Pill n={o.status} />
                </div>
                <p>
                  {o.line.qty} × {o.line.name} · {o.line.prep} min ·{" "}
                  {o.line.packed} packed, {o.line.prepared} prepared,{" "}
                  {o.line.preparing} preparing, {o.line.pending} pending ·{" "}
                  {o.priority.urgency} ({formatTime(o.priority.deadlineMin)})
                </p>
                <small>
                  {o.building} · {o.point} · {niceDate(o.service_date)} ·{" "}
                  {o.slot} · {packedPackets} of {totalPackets} packets packed ·
                  Placed {formatCampusTime(o.created_at)}
                </small>
                {o.note && (
                  <p>
                    <strong>Special request:</strong> {o.note}
                  </p>
                )}
                <div className="actions">
                  {!linePacked && o.status < 2 && (() => {
                    const needsPrep =
                      Number(o.line.pending || 0) +
                        Number(o.line.preparing || 0) >
                      0;
                    const rowAction = needsPrep ? "prepare_and_pack" : "pack";
                    return (
                      <button
                        className="btn primary small"
                        disabled={c.busy}
                        onClick={() =>
                          c.act(
                            "canteen/dish-step",
                            {
                              menuId: detail.id,
                              action: rowAction,
                              orders: [o.id],
                            },
                            `${needsPrep ? "Prepared & packed" : "Packed"} ${detail.name} for ${o.id}.`,
                          )
                        }
                      >
                        {needsPrep ? "Prepare & pack" : "Pack"} {o.line.name}
                      </button>
                    );
                  })()}
                  <button
                    className="btn outline small"
                    onClick={() => {
                      L(o);
                      Q("");
                    }}
                  >
                    Labels &amp; checklist ({packedPackets}/{totalPackets})
                  </button>
                </div>
              </div>
            );
          })}
        </Modal>
      )}
      {activeLabels && (
        <Modal
          wide
          title={`Packing checklist & labels · ${activeLabels.id}`}
          close={() => L(null)}
        >
          <p>
            <strong>
              {activeLabels.packets.filter((pk: Data) => pk.packed_at).length}{" "}
              of {activeLabels.packets.length} packets packed
            </strong>{" "}
            · {activeLabels.building} ({activeLabels.point}) ·{" "}
            {activeLabels.slot} · {niceDate(activeLabels.service_date)}
          </p>
          {activeLabels.note && (
            <div className="notice">
              <TriangleAlert size={16} />
              <span>
                <strong>Special request:</strong> {activeLabels.note}
              </span>
            </div>
          )}
          {activeLabels.status < 2 &&
            activeLabels.packets.some((pk: Data) => !pk.packed_at) && (
              <div className="actions">
                <button
                  className="btn primary small"
                  disabled={c.busy}
                  onClick={() =>
                    c.act(
                      "canteen/pack-packet",
                      { order: activeLabels.id, packAll: true },
                      `All packets packed for ${activeLabels.id}.`,
                    )
                  }
                >
                  Pack all remaining packets
                </button>
              </div>
            )}
          {activeLabels.packets.map((p: Data) => (
            <div className="qr-panel packet-label" key={p.code}>
              <QR value={p.code} />
              <div>
                <b>
                  {p.name} · {activeLabels.building} ({activeLabels.point})
                </b>
                <span className="ref">{p.code}</span>
                <small>
                  Order {activeLabels.id} · {activeLabels.slot} ·{" "}
                  {niceDate(activeLabels.service_date)}
                </small>
                {activeLabels.note && (
                  <small>
                    <strong>Special request:</strong> {activeLabels.note}
                  </small>
                )}
                {p.packed_at ? (
                  <span className="pill ok">
                    Packed {formatCampusTime(p.packed_at)}
                  </span>
                ) : activeLabels.status < 2 ? (
                  <button
                    className="btn outline small"
                    disabled={c.busy}
                    onClick={() =>
                      c.act(
                        "canteen/pack-packet",
                        { order: activeLabels.id, code: p.code },
                        `Packet ${p.code} packed.`,
                      )
                    }
                  >
                    Mark packet packed
                  </button>
                ) : null}
              </div>
            </div>
          ))}
          <button className="btn outline" onClick={() => window.print()}>
            <Printer size={16} />
            Print labels
          </button>
          {activeLabels.status === 2 && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  await c.act(
                    "canteen/packet",
                    { order: activeLabels.id, code: verify },
                    "Packet handoff recorded.",
                  )
                ) {
                  L(null);
                  Q("");
                }
              }}
            >
              <label>
                Verified packet code
                <input
                  required
                  value={verify}
                  onChange={(e) => Q(e.target.value)}
                />
              </label>
              <button className="btn primary" disabled={c.busy}>
                Hand to delivery partner
              </button>
            </form>
          )}
        </Modal>
      )}
      {edit && <MenuEditor dish={edit} close={() => M(null)} />}
      {resolving && (
        <Modal title={`Resolve overdue order ${resolving.id}`} close={() => RV(null)}>
          <p>
            Service date: {niceDate(resolving.service_date)} · {resolving.slot} ·{" "}
            {rupees(resolving.total)} (
            {resolving.payment_method === "online" ? "Online" : "Campus Pass"} ·{" "}
            {paymentStatusLabel(resolving.payment_status)})
          </p>
          <label>
            Resolution action
            <select
              value={resAction}
              onChange={(e) =>
                RA(e.target.value === "complete" ? "complete" : "cancel")
              }
            >
              <option value="cancel">
                Cancel & refund (restores stock / processes refund)
              </option>
              <option value="complete">
                Mark completed (confirmed handoff)
              </option>
            </select>
          </label>
          <label>
            Recorded reason (minimum 5 characters)
            <textarea
              value={resReason}
              onChange={(e) => RR(e.target.value)}
              placeholder="Explain how this previous-day order was resolved..."
            />
          </label>
          <button
            className="btn primary"
            disabled={c.busy || resReason.trim().length < 5}
            onClick={async () => {
              if (
                await c.act(
                  "canteen/resolve",
                  {
                    order: resolving.id,
                    action: resAction,
                    reason: resReason.trim(),
                  },
                  `Order ${resolving.id} resolved.`,
                )
              ) {
                RV(null);
                RR("");
              }
            }}
          >
            Confirm resolution
          </button>
        </Modal>
      )}
    </div>
  );
}
