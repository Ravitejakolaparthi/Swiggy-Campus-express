import { useState } from "react";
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
import { Empty, Modal, Pill, QR, Stat, niceDate } from "./common";
import { paymentStatusLabel, rupees, type Data } from "../shared";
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
    [pastDay, PY] = useState("all");
  const all: Data[] = c.overview.orders || [];
  const mine = c.catalog.menu.filter(
      (m: Data) => m.vendor_id === c.user?.vendor_id,
    ),
    vendor = c.catalog.vendors.find((v: Data) => v.id === c.user?.vendor_id);
  const todayStr = c.catalog.today;
  const isPastDate = day !== "active" && day < todayStr;
  const today = all.filter(
      (o) =>
        new Date(new Date(o.created_at).getTime() + 19800000)
          .toISOString()
          .slice(0, 10) === todayStr,
    ),
    active = all.filter(
      (o) =>
        (isPastDate ? o.status === 7 || o.status === -1 : o.status >= 0 && o.status < 7) &&
        (slot === "all" || o.slot_id === slot) &&
        (building === "all" || o.building_id === building) &&
        (day === "active" || o.service_date === day),
    ),
    pickupReady = all.filter((o) => o.status === 2),
    pickedUp = all.filter((o) => o.status >= 3 && o.status < 7),
    pastOrders = all.filter(
      (o) =>
        (o.status === 7 || o.status === -1 || o.service_date < todayStr) &&
        (pastDay === "all" || o.service_date === pastDay),
    );
  const activeUpcoming = all.filter((o) => o.status >= 0 && o.status < 7).length;
  const totals: Record<string, Data> = {};
  for (const o of active)
    for (const l of o.lines) {
      const d = (totals[l.menu_id] ??= {
        name: l.name,
        count: 0,
        fresh: 0,
        preparing: 0,
        ready: 0,
        buildings: {},
        rows: [],
      });
      d.count += l.qty;
      if (o.status === 0) d.fresh += l.qty;
      else if (o.status === 1) d.preparing += l.qty;
      else d.ready += l.qty;
      d.buildings[o.building] = (d.buildings[o.building] || 0) + l.qty;
      d.rows.push({ ...o, line: l });
    }
  const sortedTotals = Object.entries(totals).sort(
    ([, a], [, b]) =>
      b.fresh - a.fresh || b.preparing - a.preparing || b.count - a.count,
  );
  const totalFresh = sortedTotals.reduce((n, [, d]) => n + d.fresh, 0);
  const lowStock = mine.filter((m: Data) => m.enabled && m.stock < 5).length;
  const detail = selected ? totals[selected] : null;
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
        <Stat label="Orders placed today" value={today.length} />
        <Stat
          label="Confirmed today"
          value={today.filter((o) => o.status === 0).length}
        />
        <Stat
          label="Preparing today"
          value={today.filter((o) => o.status === 1).length}
        />
        <Stat
          label="Ready today"
          value={today.filter((o) => o.status === 2).length}
        />
        <Stat
          label="Estimated revenue today"
          value={rupees(
            today.filter((o) => o.status >= 0).reduce((a, o) => a + o.total, 0),
          )}
        />
      </div>
      <p className="substats">
        {today.filter((o) => o.status >= 3 && o.status < 7).length} picked up by
        delivery · {today.filter((o) => o.status === 7).length} completed today ·{" "}
        {today.filter((o) => o.status === -1).length} cancelled today ·{" "}
        {mine.filter((m: Data) => m.enabled && m.stock > 0).length} available
        menu items
      </p>
      <div className="tabs">
        {[
          "Preparation",
          "Pickup & handoff",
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
                ? `Preparation (${totalFresh} new)`
                : k === "Pickup & handoff"
                  ? `Pickup & handoff (${pickupReady.length} ready)`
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
                const toPrepare = d.fresh + d.preparing;
                return (
                  <button key={id} className="prep-card" onClick={() => D(id)}>
                    <div className="between">
                      <ChefHat size={21} />
                      <span
                        className={
                          d.fresh > 0 ? "pill wait" : toPrepare > 0 ? "pill" : "pill ok"
                        }
                      >
                        {d.fresh > 0
                          ? `${d.fresh} new ${d.fresh === 1 ? "order" : "orders"}`
                          : d.preparing > 0
                            ? `${d.preparing} preparing`
                            : "All ready ✓"}
                      </span>
                    </div>
                    <strong>{toPrepare > 0 ? toPrepare : d.count}</strong>
                    <h3>{d.name}</h3>
                    <small>
                      {[
                        d.fresh > 0 ? `${d.fresh} new` : "",
                        d.preparing > 0 ? `${d.preparing} preparing` : "",
                        d.ready > 0 ? `${d.ready} ready` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}{" "}
                      · Total {d.count}
                    </small>
                    <small>
                      {Object.entries(d.buildings)
                        .map(([k, v]) => k + " · " + v)
                        .join("  /  ")}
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
                        {slotOrders.length} orders · {readyCount} ready for
                        pickup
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
                              `Marked all ${pendingIds.length} orders in ${s.label} ready for pickup.`,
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
                      {o.slot} · Placed{" "}
                      {new Date(o.created_at).toLocaleTimeString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: "Asia/Kolkata",
                      })}
                    </small>
                    {o.note && <p>Food request · {o.note}</p>}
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
            <label>
              Filter by date
              <select value={pastDay} onChange={(e) => PY(e.target.value)}>
                <option value="all">All dates</option>
                {[
                  ...new Set(
                    all
                      .filter(
                        (o) =>
                          o.status === 7 ||
                          o.status === -1 ||
                          o.service_date < todayStr,
                      )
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
                    {o.building} · {o.point} · {niceDate(o.service_date)} ·{" "}
                    {o.slot} ·{" "}
                    {new Date(o.created_at).toLocaleTimeString("en-IN", {
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: "Asia/Kolkata",
                    })}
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
                        { action: "quick", id: m.id, enabled: !m.enabled },
                        m.enabled ? `${m.name} paused.` : `${m.name} enabled.`,
                      )
                    }
                  >
                    {m.enabled ? "Pause" : "Enable"}
                  </button>
                  <button className="btn dark small" onClick={() => M(m)}>
                    Edit
                  </button>
                </div>
              </div>
            ))}
          </div>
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
                <strong>{d.quantity} meals</strong>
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
                        ? forecast.days + " historical service days"
                        : "No completed history"}
                    </small>
                  </div>
                  <b>
                    {est === null ? "Insufficient history" : est + " estimated"}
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
          title={"Prepare " + detail.count + " " + detail.name + " meals"}
          close={() => D(null)}
        >
          {(() => {
            const confirmedIds = detail.rows
              .filter((o: Data) => o.status === 0)
              .map((o: Data) => o.id);
            const preparingIds = detail.rows
              .filter((o: Data) => o.status === 1)
              .map((o: Data) => o.id);
            const pendingIds = detail.rows
              .filter((o: Data) => o.status < 2)
              .map((o: Data) => o.id);
            if (!pendingIds.length) return null;
            return (
              <div className="actions">
                {confirmedIds.length > 0 && (
                  <button
                    className="btn outline small"
                    disabled={c.busy}
                    onClick={() =>
                      c.act(
                        "canteen/batch",
                        { orders: confirmedIds, target: 1 },
                        `Started preparing ${confirmedIds.length} orders.`,
                      )
                    }
                  >
                    Start preparing all ({confirmedIds.length})
                  </button>
                )}
                <button
                  className="btn primary small"
                  disabled={c.busy}
                  onClick={() =>
                    c.act(
                      "canteen/batch",
                      { orders: pendingIds, target: 2 },
                      `Marked all ${pendingIds.length} orders ready for pickup.`,
                    )
                  }
                >
                  {preparingIds.length === pendingIds.length
                    ? `Mark all ready for pickup (${pendingIds.length})`
                    : `All prepared & ready for pickup (${pendingIds.length})`}
                </button>
              </div>
            );
          })()}
          {detail.rows.map((o: Data) => (
            <div className="packet-row" key={o.id}>
              <div className="between">
                <b className="ref">{o.id}</b>
                <Pill n={o.status} />
              </div>
              <p>
                {o.line.qty} × {o.line.name} · {o.line.prep} min · Ref{" "}
                {o.reference} ·{" "}
                {o.payment_method === "online" ? "Online" : "Campus Pass"}
              </p>
              <small>
                {o.building} · {o.point} · {niceDate(o.service_date)} · {o.slot}{" "}
                ·{" "}
                {new Date(o.created_at).toLocaleTimeString("en-IN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: "Asia/Kolkata",
                })}
              </small>
              {o.note && <p>Food request · {o.note}</p>}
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
                  Packet labels & handoff
                </button>
              </div>
            </div>
          ))}
        </Modal>
      )}
      {labels && (
        <Modal title="Individual packet labels" close={() => L(null)}>
          {labels.packets.map((p: Data) => (
            <div className="qr-panel packet-label" key={p.code}>
              <QR value={p.code} />
              <div>
                <b>
                  {p.name} · {labels.building}
                </b>
                <span className="ref">{p.code}</span>
                <small>
                  {labels.point} · {labels.slot} ·{" "}
                  {niceDate(labels.service_date)}
                </small>
              </div>
            </div>
          ))}
          <button className="btn outline" onClick={() => window.print()}>
            <Printer size={16} />
            Print labels
          </button>
          {labels.status === 2 && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  await c.act(
                    "canteen/packet",
                    { order: labels.id, code: verify },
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
    </div>
  );
}
