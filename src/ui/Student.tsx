import { useEffect, useRef, useState } from "react";
import {
  Clock3,
  MapPin,
  Ticket,
  Wallet,
  Sparkles,
  Send,
  ShoppingBag,
  Check,
  Plus,
  Minus,
  Utensils,
  Building2,
  Calendar,
  ChevronDown,
  GraduationCap,
  NotebookText,
  RefreshCw,
} from "lucide-react";
import { useCampus } from "./context";
import { api } from "./api";
import {
  Modal,
  Empty,
  Pill,
  QR,
  formatTime,
  niceDate,
  MealCard,
  Stat,
} from "./common";
import { rupees, stages, type Data } from "../shared";
export function Profile() {
  const c = useCampus(),
    u = c.user!;
  const [edit, setEdit] = useState(false);
  const b = c.catalog.buildings.find((r: Data) => r.id === u.building_id),
    s = c.catalog.slots.find((r: Data) => r.id === u.slot_id);
  const [building, B] = useState(b.id),
    [slot, S] = useState(s.id);
  const active =
    c.overview.orders?.filter((o: Data) => o.status >= 0 && o.status < 7) || [];
  const [alerts, setAlerts] = useState(
    typeof Notification !== "undefined" ? Notification.permission : "unsupported",
  );
  return (
    <>
      <div className="student-intro">
        <div>
          <div className="eyebrow">
            <GraduationCap size={16} /> STUDENT PORTAL
          </div>
          <h1>Lunch for {u.name.split(" ")[0]}.</h1>
          <p>
            {u.name} · {c.catalog.colleges[0].name}
          </p>
        </div>
        <button className="btn outline" onClick={() => setEdit(true)}>
          <MapPin size={16} />
          {b.name}
          <ChevronDown size={15} />
        </button>
      </div>
      <div className="student-strip">
        <span>
          <Clock3 />
          {niceDate(s.date)} · {s.label}
        </span>
        <button onClick={() => c.go("pass")}>
          <Ticket />
          Student Pass {rupees(c.overview.pass?.balance || 0)}
        </button>
        <button onClick={() => c.go("orders")}>
          <ShoppingBag />
          {active.length} active orders
        </button>
      </div>
      {c.overview.notifications?.[0] && (
        <div className="notice">
          {c.overview.notifications[0].order_id} ·{" "}
          {c.overview.notifications[0].message}
        </div>
      )}
      {alerts === "default" && (
        <div className="between">
          <small>Get instant browser alerts when your order arrives.</small>
          <button
            type="button"
            className="btn outline small"
            onClick={async () => {
              const res = await Notification.requestPermission();
              setAlerts(res);
              if (res === "granted") c.toast("Live order alerts enabled.");
            }}
          >
            Enable live alerts
          </button>
        </div>
      )}
      {edit && (
        <Modal title="Campus preferences" close={() => setEdit(false)}>
          <label>
            College
            <select>
              <option>Aditya University</option>
            </select>
          </label>
          <label>
            Destination building
            <select value={building} onChange={(e) => B(e.target.value)}>
              {c.catalog.buildings.map((b: Data) => (
                <option value={b.id} key={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Lunch break
            <select value={slot} onChange={(e) => S(e.target.value)}>
              {c.catalog.slots.map((s: Data) => (
                <option value={s.id} key={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn primary"
            onClick={async () => {
              if (
                await c.act(
                  "student/profile",
                  { slot, building },
                  "Campus preferences saved.",
                )
              )
                setEdit(false);
            }}
          >
            Save preferences
          </button>
        </Modal>
      )}
    </>
  );
}
export function Pass() {
  const c = useCampus();
  const balance = c.overview.pass?.balance || 0;
  const claimed = Boolean(c.overview.firstPassClaimed);
  const [amount, setAmount] = useState(500);
  return (
    <div className="portal">
      <div className="eyebrow">
        <Ticket size={16} /> STUDENT PASS WALLET
      </div>
      <h1>Student Pass</h1>
      <p className="lead">
        Recharge your Student Pass before ordering and pay seamlessly at
        checkout.
      </p>
      <div className="pass-layout">
        <div className="passcard">
          <div className="between">
            <Ticket /> STUDENT PASS
          </div>
          <small>Available balance</small>
          <strong>{rupees(balance)}</strong>
          <div className="between">
            <span>{c.user?.name}</span>
            <small>Prepaid campus wallet</small>
          </div>
        </div>
        <div className="panel">
          {!claimed ? (
            <>
              <span className="eyebrow">FIRST PASS CLAIM OFFER</span>
              <h3>Pay ₹900, get ₹1,000 balance</h3>
              <p>
                Claim your first Student Pass to get <strong>₹100 free</strong>{" "}
                credited immediately to your pass wallet.
              </p>
              <button
                className="btn primary full"
                disabled={c.busy}
                onClick={() =>
                  c.act(
                    "student/pass",
                    { mode: "first" },
                    "Student Pass activated! ₹1,000 credited (₹100 bonus).",
                  )
                }
              >
                {c.busy
                  ? "Processing…"
                  : "Claim First Student Pass · Pay ₹900 for ₹1,000"}
              </button>
            </>
          ) : (
            <>
              <span className="eyebrow">FIRST PASS CLAIMED ✓</span>
              <h3>Recharge Student Pass</h3>
              <p>Add balance to your Student Pass before placing meal orders.</p>
              <div className="chips">
                {[200, 500, 1000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={"chip" + (amount === v ? " on" : "")}
                    onClick={() => setAmount(v)}
                  >
                    {rupees(v)}
                  </button>
                ))}
              </div>
              <label>
                Custom amount (₹50 – ₹5,000)
                <input
                  type="number"
                  min={50}
                  max={5000}
                  step={10}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                />
              </label>
              <button
                className="btn primary full"
                disabled={c.busy || amount < 50 || amount > 5000}
                onClick={() =>
                  c.act(
                    "student/pass",
                    { mode: "topup", amount },
                    "Recharged " + rupees(amount) + " to your Student Pass.",
                  )
                }
              >
                {c.busy
                  ? "Recharging…"
                  : "Recharge " + rupees(Math.max(0, amount || 0))}
              </button>
            </>
          )}
          <hr />
          <h3>Pass benefits</h3>
          <p>
            <Check size={16} /> Zero campus collection fees
          </p>
          <p>
            <Check size={16} /> Full refund before preparation starts
          </p>
          <p>
            <Check size={16} /> Eligible across all campus canteens
          </p>
          <small>
            Pass offer · Earn ₹5 back for each Masala Dosa after verified
            collection. The reward appears in your pass history.
          </small>
        </div>
      </div>
      <h2>Pass transactions</h2>
      <div className="panel">
        {!c.overview.ledger?.length ? (
          <Empty>
            No pass transactions yet. Claim your First Student Pass above to get
            started.
          </Empty>
        ) : (
          c.overview.ledger.map((l: Data) => (
            <div className="ledger-line" key={l.id}>
              <span className="benefit-icon">
                <Wallet size={19} />
              </span>
              <div>
                <b>{l.reason}</b>
                <small>
                  {l.order_id || "Student Pass"} ·{" "}
                  {new Date(l.at).toLocaleDateString("en-IN")}
                </small>
              </div>
              <div>
                <b className={l.amount > 0 ? "positive" : ""}>
                  {l.amount > 0 ? "+" : "−"}
                  {rupees(Math.abs(l.amount))}
                </b>
                <small>Balance {rupees(l.balance)}</small>
              </div>
            </div>
          ))
        )}
      </div>
      <h2>Meals within your balance</h2>
      <div className="meal-grid">
        {c.catalog.menu
          .filter((m: Data) => m.price <= balance && m.stock && m.enabled)
          .slice(0, 4)
          .map((m: Data) => (
            <MealCard key={m.id} m={m} />
          ))}
      </div>
    </div>
  );
}
export function Checkout({ close }: { close: () => void }) {
  const c = useCampus();
  const [building, B] = useState(
      c.editing?.building_id || c.user?.building_id || "cotton",
    ),
    [slot, S] = useState(c.editing?.slot_id || c.user?.slot_id || "lunch"),
    [point, P] = useState(""),
    [note, N] = useState(c.editing?.note || ""),
    [paymentMethod, PM] = useState<"pass" | "online">(
      c.editing?.payment_method === "online" ? "online" : "pass",
    ),
    [err, E] = useState(""),
    [sending, F] = useState(false);
  const key = useRef(crypto.randomUUID());
  const lines = Object.entries(c.cart)
    .map(([id, qty]) => ({
      m: c.catalog.menu.find((m: Data) => m.id === id),
      qty,
    }))
    .filter((l) => l.m);
  const total = lines.reduce((a, l) => a + l.m.price * l.qty, 0),
    points = c.catalog.points.filter((p: Data) => p.building_id === building),
    pick = points.find((p: Data) => p.id === point) || points[0],
    s = c.catalog.slots.find((s: Data) => s.id === slot),
    refundCredit =
      c.editing && c.editing.payment_method !== "online"
        ? c.editing.total
        : 0,
    balance = (c.overview.pass?.balance || 0) + refundCredit;
  return (
    <Modal
      title={c.editing ? "Change your lunch order" : "Review your lunch order"}
      close={() => {
        if (!sending) close();
      }}
    >
      {c.editing && (
        <button
          className="text-btn"
          onClick={() => {
            c.clear();
            close();
          }}
        >
          Discard changes
        </button>
      )}
      {!lines.length ? (
        <Empty>Your bag is empty. Add a meal to start.</Empty>
      ) : (
        <>
          <span className="eyebrow">{lines[0].m.vendor}</span>
          {lines.map(({ m, qty }) => (
            <div key={m.id} className="cart-line">
              <img src={m.image} alt="" />
              <div>
                <b>{m.name}</b>
                <small>{rupees(m.price)} each</small>
              </div>
              <div className="stepper">
                <button
                  aria-label="Decrease quantity"
                  onClick={() => c.setQty(m.id, qty - 1)}
                >
                  <Minus size={14} />
                </button>
                {qty}
                <button
                  aria-label="Increase quantity"
                  onClick={() => c.add(m.id)}
                >
                  <Plus size={14} />
                </button>
              </div>
              <b>{rupees(m.price * qty)}</b>
            </div>
          ))}
          <div className="formgrid">
            <label>
              College
              <select>
                <option>Aditya University</option>
              </select>
            </label>
            <label>
              Building
              <select
                value={building}
                onChange={(e) => {
                  B(e.target.value);
                  P("");
                }}
              >
                {c.catalog.buildings.map((b: Data) => (
                  <option value={b.id} key={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Lunch slot
              <select value={slot} onChange={(e) => S(e.target.value)}>
                {c.catalog.slots.map((s: Data) => (
                  <option value={s.id} key={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Collection point
              <select value={pick.id} onChange={(e) => P(e.target.value)}>
                {points.map((p: Data) => (
                  <option value={p.id} key={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="notice">
            <Clock3 size={16} /> {niceDate(s.date)} · Order by{" "}
            {formatTime(s.cutoff)} IST. Collect at {formatTime(s.start_min)}.
          </p>
          <label>
            Food request (optional)
            <input
              value={note}
              maxLength={220}
              onChange={(e) => N(e.target.value)}
              placeholder="e.g. Pack the chutney separately"
            />
          </label>
          <label>
            Payment method
            <div className="chips" role="radiogroup" aria-label="Payment method">
              <button
                type="button"
                className={"chip" + (paymentMethod === "pass" ? " on" : "")}
                onClick={() => PM("pass")}
              >
                Campus Pass ({rupees(balance)})
              </button>
              <button
                type="button"
                className={"chip" + (paymentMethod === "online" ? " on" : "")}
                onClick={() => PM("online")}
              >
                Online Payment (UPI / Card)
              </button>
            </div>
          </label>
          <div className="totals">
            <span>
              Campus collection fee<b>₹0</b>
            </span>
            {lines.some((l) => l.m.id === "dosa") && (
              <span>
                Pass reward after collection
                <b>
                  +
                  {rupees(
                    5 *
                      lines
                        .filter((l) => l.m.id === "dosa")
                        .reduce((a, l) => a + l.qty, 0),
                  )}
                </b>
              </span>
            )}
            {c.editing && c.editing.payment_method !== "online" && (
              <span>
                Original payment refunded to pass on confirmation
                <b>+{rupees(c.editing.total)}</b>
              </span>
            )}
            {c.editing && c.editing.payment_method === "online" && (
              <span>
                Original online payment refunded on confirmation
                <b>+{rupees(c.editing.total)}</b>
              </span>
            )}
            {paymentMethod === "pass" ? (
              <>
                <span>
                  {c.editing ? "Available after refund" : "Campus Pass balance"}
                  <b>{rupees(balance)}</b>
                </span>
                <span className="grand">
                  Order total<b>{rupees(total)}</b>
                </span>
                <span>
                  Balance after payment<b>{rupees(balance - total)}</b>
                </span>
              </>
            ) : (
              <>
                <span>
                  Payment method<b>Online (UPI / Card)</b>
                </span>
                <span className="grand">
                  Order total<b>{rupees(total)}</b>
                </span>
              </>
            )}
          </div>
          {err && (
            <div className="error" role="alert">
              {err}
            </div>
          )}
          <button
            disabled={sending || (paymentMethod === "pass" && total > balance)}
            className="btn primary full"
            onClick={async () => {
              if (sending) return;
              F(true);
              E("");
              try {
                const r = await api("student/checkout", {
                  items: lines.map((l) => ({ id: l.m.id, qty: l.qty })),
                  college: "aditya",
                  building,
                  slot,
                  point: pick.id,
                  date: s.date,
                  total,
                  note,
                  paymentMethod,
                  confirmed: true,
                  replaceOrder: c.editing?.id,
                  requestKey: key.current,
                });
                c.clear();
                await c.refresh();
                close();
                c.go("orders");
                c.toast("Order " + r.id + " confirmed.");
              } catch (e) {
                E((e as Error).message);
                await c.refresh();
              } finally {
                F(false);
              }
            }}
          >
            {sending
              ? "Confirming…"
              : paymentMethod === "online"
                ? "Pay " + rupees(total) + " online"
                : total > balance
                  ? "Insufficient pass balance"
                  : "Confirm & pay " + rupees(total)}
          </button>
          {paymentMethod === "pass" && total > balance && (
            <button
              type="button"
              className="btn outline full"
              onClick={() => {
                close();
                c.go("pass");
              }}
            >
              Recharge Student Pass
            </button>
          )}
        </>
      )}
    </Modal>
  );
}
export function Orders() {
  const c = useCampus();
  const [filter, set] = useState("All"),
    [selected, S] = useState<string | null>(null),
    [support, U] = useState<string | null>(null),
    [report, R] = useState(""),
    [cancel, C] = useState<string | null>(null);
  const orders: Data[] = c.overview.orders || [];
  const o = orders.find((o) => o.id === selected);
  const shown = orders.filter(
    (o) =>
      filter === "All" ||
      (filter === "Active" && o.status >= 0 && o.status < 7) ||
      (filter === "Collected" && o.status === 7) ||
      (filter === "Cancelled" && o.status === -1),
  );
  return (
    <div className="portal">
      <div className="eyebrow">
        <ShoppingBag size={16} /> STUDENT PORTAL
      </div>
      <h1>My orders</h1>
      <p className="lead">
        Track your lunch from the kitchen to your collection point.
      </p>
      <div className="stats">
        <Stat
          label="Active orders"
          value={orders.filter((o) => o.status >= 0 && o.status < 7).length}
        />
        <Stat
          label="Total spending"
          value={rupees(
            orders
              .filter((o) => o.status >= 0)
              .reduce((a, o) => a + o.total, 0),
          )}
        />
        <Stat
          label="Campus Pass"
          value={rupees(c.overview.pass?.balance || 0)}
        />
      </div>
      <div className="chips">
        {["All", "Active", "Collected", "Cancelled"].map((k) => (
          <button
            className={"chip " + (filter === k ? "on" : "")}
            key={k}
            onClick={() => set(k)}
          >
            {k}
          </button>
        ))}
      </div>
      {shown.map((o) => (
        <article className="panel order-card" key={o.id}>
          <div className="between">
            <b className="ref">{o.id}</b>
            <Pill n={o.status} />
          </div>
          <h3>{o.lines.map((l: Data) => l.qty + " × " + l.name).join(", ")}</h3>
          <p>
            {o.vendor} · {rupees(o.total)} ·{" "}
            {o.payment_method === "online" ? "Online payment" : "Campus Pass"}
          </p>
          <small>
            {o.building} · {o.point} · {niceDate(o.service_date)} · {o.slot}
          </small>
          <div className="actions">
            <button className="btn dark small" onClick={() => S(o.id)}>
              Track & view code
            </button>
            {o.status === 0 && (
              <>
                <button
                  className="btn outline small"
                  onClick={() => {
                    if (Object.keys(c.cart).length) {
                      c.toast(
                        "Finish your current bag before changing an order.",
                      );
                      return;
                    }
                    c.editOrder(o);
                  }}
                >
                  Change order
                </button>
                <button className="btn outline small" onClick={() => C(o.id)}>
                  Cancel order
                </button>
              </>
            )}
            {(o.status === 7 || o.status === -1) && (
              <button
                className="btn outline small"
                onClick={() => {
                  if (Object.keys(c.cart).length) {
                    c.toast("Finish or clear your current bag first.");
                    return;
                  }
                  const available = o.lines.every((l: Data) =>
                    c.catalog.menu.some(
                      (m: Data) =>
                        m.id === l.menu_id && m.enabled && m.stock >= l.qty,
                    ),
                  );
                  if (!available) {
                    c.toast("One or more items are unavailable.");
                    return;
                  }
                  o.lines.forEach((l: Data) => c.setQty(l.menu_id, l.qty));
                  c.openCart();
                }}
              >
                Reorder
              </button>
            )}
            <button
              className="text-btn"
              onClick={() => {
                U(o.id);
                R("");
              }}
            >
              Report issue
            </button>
          </div>
        </article>
      ))}
      {!shown.length && <Empty>No {filter.toLowerCase()} orders yet.</Empty>}
      {o && (
        <Modal title="Order tracking" close={() => S(null)}>
          <div className="between">
            <b className="ref">{o.id}</b>
            <Pill n={o.status} />
          </div>
          <p>
            {o.vendor} to {o.building} · {o.point}
          </p>
          {o.status >= 0 && o.status < 3 && (
            <small>
              <Clock3 size={14} />{" "}
              {o.status === 0
                ? "Sent to kitchen · Est. prep ~" +
                  Math.max(...o.lines.map((l: Data) => l.prep || 10)) +
                  " min"
                : o.status === 1
                  ? "Kitchen is preparing your order (~" +
                    Math.max(...o.lines.map((l: Data) => l.prep || 10)) +
                    " min)"
                  : "Packed & ready for delivery partner pickup"}
            </small>
          )}
          {o.live_location && o.status >= 3 && o.status < 7 && (
            <div className="notice">
              <MapPin size={16} />
              <span>
                Live delivery GPS: {o.live_location.lat.toFixed(4)},{" "}
                {o.live_location.lng.toFixed(4)} ·{" "}
                <a
                  href={`https://www.google.com/maps?q=${o.live_location.lat},${o.live_location.lng}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open in Google Maps
                </a>
              </span>
            </div>
          )}
          <div className="tracking">
            {stages.map((s, i) => (
              <div className={i <= o.status ? "done" : ""} key={s}>
                <i>{i <= o.status ? <Check size={12} /> : null}</i>
                <span>{s}</span>
                {o.events.find((e: Data) => e.status === i) && (
                  <small>
                    {new Date(
                      o.events.find((e: Data) => e.status === i).at,
                    ).toLocaleTimeString("en-IN", {
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: "Asia/Kolkata",
                    })}
                  </small>
                )}
              </div>
            ))}
          </div>
          {o.status >= 0 && o.status < 7 && (
            <div className="qr-panel">
              <QR value={o.id + "/" + o.secret} />
              <div>
                <b>Student collection code</b>
                <strong className="ref">{o.secret}</strong>
                <small>Show this to the delivery partner at handover.</small>
              </div>
            </div>
          )}
        </Modal>
      )}
      {support && (
        <Modal title="Report an order issue" close={() => U(null)}>
          <p>{support}</p>
          <label>
            Describe the issue
            <textarea
              value={report}
              onChange={(e) => R(e.target.value)}
              maxLength={500}
            />
          </label>
          <button
            className="btn primary"
            disabled={c.busy || report.trim().length < 4}
            onClick={async () => {
              if (
                await c.act(
                  "student/support",
                  { order: support, message: report },
                  "Support report recorded.",
                )
              )
                U(null);
            }}
          >
            Submit report
          </button>
        </Modal>
      )}
      {cancel && (
        <Modal title="Cancel this order?" close={() => C(null)}>
          <p>The full payment for {cancel} will return to your Campus Pass.</p>
          <button
            className="btn primary"
            disabled={c.busy}
            onClick={async () => {
              if (
                await c.act(
                  "student/cancel",
                  { order: cancel },
                  "Order cancelled and pass refunded.",
                )
              )
                C(null);
            }}
          >
            Confirm cancellation
          </button>
        </Modal>
      )}
      <button className="text-btn" onClick={() => c.go("pass")}>
        View pass transactions
      </button>
    </div>
  );
}
export function Assistant() {
  const c = useCampus();
  const [messages, M] = useState<Data[]>([]),
    [text, T] = useState(""),
    [busy, B] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  async function ask(q: string) {
    if (!q.trim() || busy) return;
    B(true);
    T("");
    const previous = messages
      .filter((m) => m.user)
      .slice(-3)
      .map((m) => m.text);
    M((v) => [...v, { user: true, text: q }]);
    try {
      const a = await api("student/assistant", {
        message: q,
        context: previous,
      });
      M((v) => [...v, a]);
    } catch (e) {
      M((v) => [...v, { message: (e as Error).message }]);
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    if (messages.length)
      bottom.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, busy]);
  return (
    <div className="portal ai-page">
      <div className="eyebrow">
        <Sparkles size={16} /> CAMPUS INTELLIGENCE
      </div>
      <h1>AI Meal Assistant</h1>
      <p className="lead">
        Find a lunch that fits your budget, building and break.
      </p>
      <div className="chat">
        <div className="chat-head">
          <span className="benefit-icon">
            <Sparkles />
          </span>
          <div>
            <b>Campus Meal Assistant</b>
            <small>Connected to campus menu and stock</small>
          </div>
        </div>
        <div className="chat-body">
          {!messages.length && (
            <>
              <h2>What sounds good today?</h2>
              <p>
                Tell me what you like, how much you want to spend, or where
                you’ll be collecting.
              </p>
              <div className="suggestions">
                {[
                  "Suggest vegetarian food under ₹80",
                  "Which canteen has fried rice?",
                  "Lunch for two under ₹200 near Library",
                  "Show meals with 10 minutes of prep",
                ].map((q) => (
                  <button key={q} onClick={() => ask(q)}>
                    {q}
                  </button>
                ))}
              </div>
            </>
          )}
          {messages.map((m, i) => (
            <div
              key={i}
              className={m.user ? "bubble user-bubble" : "bubble bot-bubble"}
            >
              {m.user ? (
                m.text
              ) : (
                <>
                  <small>{m.mode || "Meal assistant"}</small>
                  <p>{m.message}</p>
                  {m.collection && (
                    <small>
                      <MapPin size={13} /> {m.collection}
                    </small>
                  )}
                  {m.items?.map((d: Data) => (
                    <div className="ai-dish" key={d.id}>
                      <img src={d.image} alt="" />
                      <div>
                        <b>{d.name}</b>
                        <small>
                          {d.vendor} · {d.prep} min prep
                        </small>
                        <b>
                          {m.quantity} × {rupees(d.price)}
                        </b>
                      </div>
                      <button
                        className="add-btn"
                        onClick={async () => {
                          if (
                            Object.keys(c.cart).some(
                              (id) =>
                                c.catalog.menu.find((x: Data) => x.id === id)
                                  ?.vendor_id !== d.vendor_id,
                            )
                          ) {
                            c.toast(
                              "Check out the current kitchen’s bag first.",
                            );
                            return;
                          }
                          if (
                            await c.act("student/profile", {
                              building: m.building,
                              slot: m.slot,
                            })
                          ) {
                            c.add(d.id, m.quantity);
                          }
                        }}
                      >
                        Add <Plus size={14} />
                      </button>
                    </div>
                  ))}
                </>
              )}
            </div>
          ))}
          {busy && <p role="status">Checking the campus menu…</p>}
          <div ref={bottom} />
        </div>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            ask(text);
          }}
        >
          <input
            aria-label="Meal request"
            value={text}
            onChange={(e) => T(e.target.value)}
            placeholder="Ask about a meal, budget or building…"
            maxLength={600}
          />
          <button
            className="btn primary"
            disabled={busy || !text.trim()}
            aria-label="Send meal request"
          >
            <Send size={18} />
          </button>
        </form>
      </div>
    </div>
  );
}
