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
  formatCampusDate,
  formatCampusTime,
  niceDate,
  MealCard,
  Stat,
} from "./common";
import {
  campusClock,
  paymentStatusLabel,
  resolveOrderSchedule,
  rupees,
  stages,
  type Data,
} from "../shared";
export function Profile() {
  const c = useCampus(),
    u = c.user!;
  const [edit, setEdit] = useState(false);
  const b = c.catalog.buildings.find((r: Data) => r.id === u.building_id),
    point = c.catalog.points?.find((p: Data) => p.building_id === b.id),
    nextSlot =
      c.catalog.slots.find((r: Data) => r.id === c.catalog.nextSlotId) ||
      c.catalog.slots.find((r: Data) => !r.expired) ||
      c.catalog.slots.find((r: Data) => r.id === u.slot_id);
  const [building, B] = useState(b.id),
    [slot, S] = useState(nextSlot?.id || u.slot_id);
  const active =
    c.overview.orders?.filter(
      (o: Data) => o.status >= 0 && o.status < 7 && !o.overdue,
    ) || [];
  const currentActive = active[0] || null;
  const currentMin = campusClock().minute;
  const minsToPreorder =
    nextSlot && !nextSlot.expired ? Number(nextSlot.cutoff) - currentMin : 0;
  const [alerts, setAlerts] = useState(
    typeof Notification !== "undefined"
      ? Notification.permission
      : "unsupported",
  );
  return (
    <>
      <div className="student-intro">
        <div>
          <div className="eyebrow">
            <GraduationCap size={16} /> STUDENT PORTAL
          </div>
          <h1>Welcome back, {u.name.split(" ")[0]}</h1>
          <p>
            {u.name} · {c.catalog.colleges[0].name} · {b.name}
            {point ? ` (${point.name})` : ""}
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
          {nextSlot && !nextSlot.expired
            ? `${niceDate(nextSlot.date)} · ${nextSlot.label} (${minsToPreorder} min left to preorder)`
            : "All preorder slots closed for today"}
        </span>
        <button onClick={() => c.go("pass")}>
          <Ticket />
          Campus Pass {rupees(c.overview.pass?.balance || 0)}
        </button>
        <button onClick={() => c.go("orders")}>
          <ShoppingBag />
          {currentActive
            ? `${currentActive.id} · ${stages[currentActive.status]}`
            : `${active.length} active ${active.length === 1 ? "order" : "orders"}`}
        </button>
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            if (Object.keys(c.cart).length > 0) c.openCart();
            else c.go("menu");
          }}
        >
          Order Now
        </button>
        <button
          type="button"
          className="btn dark"
          onClick={() =>
            document
              .getElementById("menu")
              ?.scrollIntoView({ behavior: "smooth" }) || c.go("menu")
          }
        >
          Pre-order Lunch
        </button>
        <button
          type="button"
          className="btn outline"
          onClick={() => c.go("orders")}
        >
          Order Again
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
                <option value={s.id} key={s.id} disabled={s.expired}>
                  {s.label} ·{" "}
                  {s.expired
                    ? `Closed (${formatTime(s.cutoff)})`
                    : `Order by ${formatTime(s.cutoff)}`}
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
  const [amountInput, setAmountInput] = useState("500");
  const amount = Number(amountInput) || 0;
  const [payModal, setPayModal] = useState<"first" | "topup" | null>(null);
  const [channel, setChannel] = useState<"upi" | "card" | "netbanking">("upi");
  const [payRef, setPayRef] = useState("aarav@upi");
  const [paying, setPaying] = useState(false);
  const [payErr, setPayErr] = useState("");
  const [receipt, setReceipt] = useState<Data | null>(null);

  function openPay(mode: "first" | "topup") {
    setPayErr("");
    setReceipt(null);
    setPayModal(mode);
  }

  return (
    <div className="portal">
      <div className="eyebrow">
        <Ticket size={16} /> CAMPUS FOOD PASS
      </div>
      <h1>Campus Food Pass</h1>
      <p className="lead">
        Buy your Student Pass once (pay ₹1,000, get ₹1,200 balance) and recharge
        anytime to pay for campus meals in one tap.
      </p>
      <div className="pass-layout">
        <div className="passcard">
          <div className="between">
            <span>
              <Ticket size={16} /> CAMPUS FOOD PASS
            </span>
            <small>{claimed ? "ACTIVE PASS ✓" : "NOT ACTIVATED"}</small>
          </div>
          <small>Available balance</small>
          <strong>{rupees(balance)}</strong>
          <div className="between">
            <span>{c.user?.name}</span>
            <small>Prepaid student wallet</small>
          </div>
        </div>
        <div className="panel">
          {!claimed ? (
            <>
              <span className="eyebrow">STEP 1 · BUY FIRST CAMPUS PASS</span>
              <h3>Pay ₹1,000, get ₹1,200 balance</h3>
              <p>
                Activate your Campus Pass for <strong>₹1,000</strong> and get{" "}
                <strong>₹200 free bonus</strong> credited immediately.
              </p>
              <button
                className="btn primary full"
                disabled={c.busy}
                onClick={() => openPay("first")}
              >
                Buy Campus Pass · Pay ₹1,000 for ₹1,200
              </button>
            </>
          ) : (
            <>
              <span className="eyebrow">
                CAMPUS PASS ACTIVE · RECHARGE ANYTIME
              </span>
              <h3>Recharge Campus Pass</h3>
              <p>Top up your pass balance before placing meal orders.</p>
              <div className="chips">
                {[200, 500, 1000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={"chip" + (amount === v ? " on" : "")}
                    onClick={() => setAmountInput(String(v))}
                  >
                    {rupees(v)}
                    {v === 500 ? " (+₹25)" : v === 1000 ? " (+₹100)" : ""}
                  </button>
                ))}
              </div>
              <label>
                Custom amount (₹50 – ₹5,000)
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="Enter amount (50 – 5000)"
                  value={amountInput}
                  onChange={(e) =>
                    setAmountInput(
                      e.target.value
                        .replace(/[^0-9]/g, "")
                        .replace(/^0+(?=\d)/, ""),
                    )
                  }
                />
              </label>
              <button
                className="btn primary full"
                disabled={c.busy || amount < 50 || amount > 5000}
                onClick={() => openPay("topup")}
              >
                Recharge {rupees(Math.max(0, amount || 0))}
                {amount >= 1000
                  ? " (Get " + rupees(amount + 100) + ")"
                  : amount >= 500
                    ? " (Get " + rupees(amount + 25) + ")"
                    : ""}
              </button>
            </>
          )}
          <hr />
          <h3>Pass offers & benefits</h3>
          <p>
            <Check size={16} /> <strong>First Pass Offer:</strong> Pay ₹1,000 →
            Get ₹1,200 (₹200 free){claimed ? " — Claimed ✓" : ""}
          </p>
          <p>
            <Check size={16} /> <strong>Recharge Bonus:</strong> ₹500 → ₹525
            (+₹25) · ₹1,000 → ₹1,100 (+₹100)
          </p>
          <p>
            <Check size={16} /> <strong>Dosa Cashback:</strong> Earn ₹5 back per
            Masala Dosa after collection
          </p>
          <p>
            <Check size={16} /> Zero campus collection fees across all 11
            canteens
          </p>
        </div>
      </div>
      {payModal && (
        <Modal
          title={
            receipt
              ? "Pass payment successful"
              : payModal === "first"
                ? "Buy Campus Food Pass"
                : "Recharge Campus Food Pass"
          }
          close={() => {
            if (!paying) {
              setPayModal(null);
              setReceipt(null);
            }
          }}
        >
          {receipt ? (
            <>
              <div className="notice">
                <Check size={18} />
                <span>
                  {rupees(receipt.credited)} credited to your Campus Food Pass!
                </span>
              </div>
              <div className="totals">
                <span>
                  Transaction ID<b className="ref">{receipt.id}</b>
                </span>
                <span>
                  Paid via<b>{receipt.channel}</b>
                </span>
                <span>
                  Amount paid<b>{rupees(receipt.paid)}</b>
                </span>
                {receipt.bonus > 0 && (
                  <span>
                    First pass bonus<b>+{rupees(receipt.bonus)} FREE</b>
                  </span>
                )}
                <span className="grand">
                  New pass balance<b>{rupees(receipt.balance)}</b>
                </span>
              </div>
              <div className="actions">
                <button
                  className="btn primary full"
                  onClick={() => {
                    setPayModal(null);
                    setReceipt(null);
                    c.go("menu");
                  }}
                >
                  Browse meals & order now
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="totals">
                {payModal === "first" ? (
                  <>
                    <span>
                      Student Pass price<b>₹1,000</b>
                    </span>
                    <span>
                      Free bonus credit<b>+₹200</b>
                    </span>
                    <span>
                      Total credited to pass<b>₹1,200</b>
                    </span>
                    <span className="grand">
                      Amount to pay<b>₹1,000</b>
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      Current balance<b>{rupees(balance)}</b>
                    </span>
                    <span>
                      Recharge amount<b>+{rupees(amount)}</b>
                    </span>
                    {amount >= 500 && (
                      <span>
                        Recharge bonus
                        <b>+{rupees(amount >= 1000 ? 100 : 25)} FREE</b>
                      </span>
                    )}
                    <span>
                      Balance after recharge
                      <b>
                        {rupees(
                          balance +
                            amount +
                            (amount >= 1000 ? 100 : amount >= 500 ? 25 : 0),
                        )}
                      </b>
                    </span>
                    <span className="grand">
                      Amount to pay<b>{rupees(amount)}</b>
                    </span>
                  </>
                )}
              </div>
              <label>
                Pay using
                <div className="chips" role="radiogroup" aria-label="Pay using">
                  {(
                    [
                      ["upi", "UPI (GPay / PhonePe)"],
                      ["card", "Debit / Credit Card"],
                      ["netbanking", "Net Banking"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={"chip" + (channel === id ? " on" : "")}
                      onClick={() => {
                        setChannel(id);
                        setPayRef(
                          id === "upi"
                            ? "aarav@upi"
                            : id === "card"
                              ? "•••• 4242"
                              : "SBI NetBanking",
                        );
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </label>
              <label>
                {channel === "upi"
                  ? "UPI ID"
                  : channel === "card"
                    ? "Card reference"
                    : "Bank name"}
                <input
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  maxLength={60}
                  placeholder={
                    channel === "upi" ? "name@upi" : "Enter payment reference"
                  }
                />
              </label>
              {payErr && (
                <div className="error" role="alert">
                  {payErr}
                </div>
              )}
              <button
                className="btn primary full"
                disabled={paying || !payRef.trim()}
                onClick={async () => {
                  if (paying) return;
                  setPaying(true);
                  setPayErr("");
                  try {
                    const res = await api("student/pass", {
                      mode: payModal,
                      amount: payModal === "topup" ? amount : 1000,
                      channel,
                      paymentRef: payRef.trim(),
                    });
                    setReceipt(res);
                    await c.refresh();
                    c.toast(
                      payModal === "first"
                        ? "Campus Food Pass activated! ₹1,200 credited."
                        : `Recharged ${rupees(amount)} to your Campus Food Pass.`,
                    );
                  } catch (e) {
                    setPayErr((e as Error).message);
                  } finally {
                    setPaying(false);
                  }
                }}
              >
                {paying
                  ? "Processing payment…"
                  : `Pay ${rupees(payModal === "first" ? 1000 : amount)}`}
              </button>
            </>
          )}
        </Modal>
      )}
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
                  {l.order_id || "Student Pass"} · {formatCampusDate(l.at)}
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
  const initialSlot = (() => {
    const preferred =
      c.editing?.slot_id || c.user?.slot_id || c.catalog.nextSlotId || "lunch";
    const found = c.catalog.slots.find((r: Data) => r.id === preferred);
    if (found && !found.expired) return found.id;
    return c.catalog.nextSlotId || preferred;
  })();
  const [building, B] = useState(
      c.editing?.building_id || c.user?.building_id || "cotton",
    ),
    [slot, S] = useState(initialSlot),
    [point, P] = useState(""),
    [note, N] = useState(c.editing?.note || ""),
    [paymentMethod, PM] = useState<"pass" | "online">(
      c.editing?.payment_method === "online" ? "online" : "pass",
    ),
    [simOutcome, SO] = useState<"success" | "pending" | "failed">("success"),
    [pendingPay, PP] = useState<Data | null>(null),
    [orderMode, OM] = useState<"preorder" | "now">("preorder"),
    [pickupMode, PKM] = useState<"delivery" | "direct">("delivery"),
    [orderNowInfo, ONI] = useState<Data | null>(null),
    [err, E] = useState(""),
    [sending, F] = useState(false);
  const key = useRef(crypto.randomUUID());
  const activeBag = c.editing ? c.editCart : c.cart;
  const updateQty = c.editing ? c.setEditQty : c.setQty;
  const lines = Object.entries(activeBag)
    .map(([id, qty]) => ({
      m: c.catalog.menu.find((m: Data) => m.id === id),
      qty,
    }))
    .filter((l) => l.m);
  useEffect(() => {
    if (orderMode !== "now" || !lines.length) {
      ONI(null);
      return;
    }
    let alive = true;
    api("student/order-now-check", {
      items: lines.map((l) => ({ id: l.m.id, qty: l.qty })),
      building,
      point: pick?.id,
      slot,
      pickupMode,
    })
      .then((res) => {
        if (alive) ONI(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [orderMode, pickupMode, building, slot, JSON.stringify(activeBag)]);
  const total = lines.reduce((a, l) => a + l.m.price * l.qty, 0),
    points = c.catalog.points.filter((p: Data) => p.building_id === building),
    pick = points.find((p: Data) => p.id === point) || points[0],
    s = c.catalog.slots.find((s: Data) => s.id === slot),
    liveSchedule = resolveOrderSchedule({
      slots: c.catalog.slots || [],
      slotId: slot,
    }),
    slotExpired = liveSchedule.slotExpired || Boolean(s?.expired),
    allSlotsClosed = liveSchedule.allClosed || Boolean(c.catalog.allSlotsClosed),
    refundCredit =
      c.editing && c.editing.payment_method !== "online"
        ? c.editing.total
        : 0,
    balance = (c.overview.pass?.balance || 0) + refundCredit,
    extraPayable = c.editing ? Math.max(0, total - c.editing.total) : total,
    editRefundAmount = c.editing ? Math.max(0, c.editing.total - total) : 0;
  return (
    <Modal
      title={
        c.editing ? `Modify order ${c.editing.id}` : "Review your lunch order"
      }
      close={() => {
        if (!sending) close();
      }}
    >
      {c.editing && (
        <div className="actions">
          <button
            type="button"
            className="btn outline small"
            onClick={() => E("")}
          >
            Keep editing
          </button>
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              c.discardEdit();
              c.toast("Order changes discarded. Your new bag is untouched.");
            }}
          >
            Discard changes
          </button>
        </div>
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
                  aria-label={`Decrease ${m.name} quantity`}
                  onClick={() => updateQty(m.id, qty - 1)}
                >
                  <Minus size={14} aria-hidden="true" />
                </button>
                <span>{qty}</span>
                <button
                  aria-label={`Increase ${m.name} quantity`}
                  onClick={() => updateQty(m.id, qty + 1)}
                >
                  <Plus size={14} aria-hidden="true" />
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
                  <option value={s.id} key={s.id} disabled={s.expired}>
                    {s.label} ·{" "}
                    {s.expired
                      ? `Closed (${formatTime(s.cutoff)})`
                      : `Order by ${formatTime(s.cutoff)}`}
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
          {!c.editing && (
            <div className="checkout-group">
              <span className="checkout-label">Order timing</span>
              <div
                className="chips segmented"
                role="radiogroup"
                aria-label="Order mode"
              >
                <button
                  type="button"
                  className={"chip" + (orderMode === "preorder" ? " on" : "")}
                  onClick={() => OM("preorder")}
                >
                  Preorder for lunch slot
                </button>
                <button
                  type="button"
                  className={"chip" + (orderMode === "now" ? " on" : "")}
                  onClick={() => {
                    OM("now");
                    if (c.catalog.activeBreak) S(c.catalog.activeBreak.id);
                  }}
                >
                  Order Now (lunch break)
                </button>
              </div>
            </div>
          )}
          {orderMode === "now" && (
            <div className="checkout-group">
              <span className="checkout-label">Collection method</span>
              <div
                className="chips segmented"
                role="radiogroup"
                aria-label="Pickup mode"
              >
                <button
                  type="button"
                  className={"chip" + (pickupMode === "delivery" ? " on" : "")}
                  onClick={() => PKM("delivery")}
                >
                  Deliver to building
                </button>
                <button
                  type="button"
                  className={"chip" + (pickupMode === "direct" ? " on" : "")}
                  onClick={() => PKM("direct")}
                >
                  Direct canteen pickup
                </button>
              </div>
            </div>
          )}
          {orderMode === "now" && orderNowInfo ? (
            orderNowInfo.feasible ? (
              <div className="notice">
                <Clock3 size={16} />
                <span>
                  <strong>Order Now ready in ~{orderNowInfo.totalLeadMin} min</strong>{" "}
                  (Kitchen wait {orderNowInfo.kitchenWaitMin}m + Prep{" "}
                  {orderNowInfo.foodPrepMin}m + Pack {orderNowInfo.packingMin}m
                  {orderNowInfo.travelMin > 0
                    ? ` + Travel ${orderNowInfo.travelMin}m`
                    : ""}
                  ) · Collect by{" "}
                  {formatTime(orderNowInfo.expectedCollectionMin)} (Break ends{" "}
                  {formatTime(orderNowInfo.breakEndMin)}).
                </span>
              </div>
            ) : (
              <div className="error" role="alert">
                <p>{orderNowInfo.reason}</p>
                {orderNowInfo.alternatives?.directPickup?.supported && (
                  <button
                    type="button"
                    className="btn outline small"
                    onClick={() => PKM("direct")}
                  >
                    Switch to direct canteen pickup (ready ~
                    {formatTime(
                      orderNowInfo.alternatives.directPickup
                        .expectedCollectionMin,
                    )}
                    )
                  </button>
                )}
                {orderNowInfo.alternatives?.nextAvailableSlot && (
                  <button
                    type="button"
                    className="btn outline small"
                    onClick={() => {
                      OM("preorder");
                      S(orderNowInfo.alternatives.nextAvailableSlot.id);
                    }}
                  >
                    Switch to {orderNowInfo.alternatives.nextAvailableSlot.label}
                  </button>
                )}
                {orderNowInfo.alternatives?.fasterDishes?.length > 0 && (
                  <small>
                    Faster options:{" "}
                    {orderNowInfo.alternatives.fasterDishes
                      .map((d: Data) => `${d.name} (${d.vendor}, ${d.prep}m)`)
                      .join(" · ")}
                  </small>
                )}
                {orderNowInfo.alternatives?.lessBusyCanteens?.length > 0 && (
                  <small>
                    Less busy canteens:{" "}
                    {orderNowInfo.alternatives.lessBusyCanteens
                      .map((v: Data) => `${v.name} (~${v.waitMin}m wait)`)
                      .join(" · ")}
                  </small>
                )}
              </div>
            )
          ) : allSlotsClosed ? (
            <p className="error" role="alert">
              All preorder slots for today have closed.
            </p>
          ) : slotExpired ? (
            <p className="error" role="alert">
              Selected slot closed at {formatTime(s.cutoff)} IST. Choose an
              upcoming slot.
            </p>
          ) : (
            <p className="notice">
              <Clock3 size={16} /> {niceDate(s.date)} · Order by{" "}
              {formatTime(s.cutoff)} IST. Collect at {formatTime(s.start_min)}.
            </p>
          )}
          <label>
            Food request (optional)
            <input
              value={note}
              maxLength={220}
              onChange={(e) => N(e.target.value)}
              placeholder="e.g. Pack the chutney separately"
            />
          </label>
          <div className="checkout-group">
            <span className="checkout-label">Payment method</span>
            <div
              className="chips segmented"
              role="radiogroup"
              aria-label="Payment method"
            >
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
          </div>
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
            {c.editing && (
              <>
                <span>
                  Original order ID<b className="ref">{c.editing.id}</b>
                </span>
                <span>
                  Original items
                  <b>
                    {c.editing.lines
                      .map((l: Data) => `${l.qty} × ${l.name}`)
                      .join(", ")}
                  </b>
                </span>
                <span>
                  Updated items
                  <b>
                    {lines.map((l) => `${l.qty} × ${l.m.name}`).join(", ")}
                  </b>
                </span>
                <span>
                  Original payment<b>{rupees(c.editing.total)}</b>
                </span>
                <span>
                  Updated payment<b>{rupees(total)}</b>
                </span>
                {extraPayable > 0 && (
                  <span>
                    Additional amount payable<b>{rupees(extraPayable)}</b>
                  </span>
                )}
                {editRefundAmount > 0 && (
                  <span>
                    Refund amount<b>{rupees(editRefundAmount)}</b>
                  </span>
                )}
              </>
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
                  Payment method<b>Online (Simulated Demo)</b>
                </span>
                <span className="grand">
                  Order total<b>{rupees(total)}</b>
                </span>
                <label>
                  Simulate Payment (Prototype Demo)
                  <select
                    value={simOutcome}
                    onChange={(e) =>
                      SO(e.target.value as "success" | "pending" | "failed")
                    }
                  >
                    <option value="success">Simulate Payment: Success</option>
                    <option value="pending">Simulate Payment: Pending</option>
                    <option value="failed">Simulate Payment: Failed</option>
                  </select>
                </label>
              </>
            )}
          </div>
          {pendingPay && (
            <div className="notice">
              <span>
                <strong>Simulated payment pending</strong> (
                {pendingPay.payment_ref}) — No kitchen order has been placed
                yet.
              </span>
              <button
                type="button"
                className="btn primary small"
                disabled={sending}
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
                      paymentMethod: "online",
                      simulateOutcome: "success",
                      confirmed: true,
                      requestKey: key.current,
                    });
                    PP(null);
                    c.clear();
                    await c.refresh();
                    close();
                    c.go("orders");
                    c.toast("Order " + r.id + " confirmed.");
                  } catch (e) {
                    E((e as Error).message);
                  } finally {
                    F(false);
                  }
                }}
              >
                Complete simulated payment
              </button>
            </div>
          )}
          {err && (
            <div className="error" role="alert">
              {err}
            </div>
          )}
          <div className="sticky-action">
            <button
              disabled={
                sending ||
                (orderMode === "now"
                  ? !orderNowInfo?.feasible
                  : slotExpired || allSlotsClosed) ||
                (paymentMethod === "pass" && total > balance)
              }
              className="btn primary full"
              onClick={async () => {
                if (sending) return;
                if (orderMode === "preorder") {
                  const recheck = resolveOrderSchedule({
                    slots: c.catalog.slots || [],
                    slotId: slot,
                  });
                  if (recheck.allClosed || recheck.slotExpired || s?.expired) {
                    E(
                      "This lunch slot has closed for today. Choose an upcoming slot.",
                    );
                    return;
                  }
                }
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
                    orderMode,
                    pickupMode,
                    paymentMethod,
                    simulateOutcome:
                      paymentMethod === "online" ? simOutcome : undefined,
                    confirmed: true,
                    replaceOrder: c.editing?.id,
                    requestKey: key.current,
                  });
                  if (r.payment_status === "pending" && !r.id) {
                    PP(r);
                    c.toast("Simulated payment is pending.");
                    return;
                  }
                  PP(null);
                  if (c.editing) c.discardEdit();
                  else c.clear();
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
                : allSlotsClosed
                  ? "All slots closed for today"
                  : slotExpired
                    ? "Slot closed — choose another slot"
                    : paymentMethod === "online"
                      ? "Pay " + rupees(total) + " online"
                      : total > balance
                        ? "Insufficient pass balance"
                        : c.editing
                          ? "Confirm modified order (" + rupees(total) + ")"
                          : "Confirm & pay " + rupees(total)}
            </button>
            {paymentMethod === "pass" && total > balance && (
              <button
                type="button"
                className="btn outline full"
                style={{ marginTop: 8 }}
                onClick={() => {
                  close();
                  c.go("pass");
                }}
              >
                {c.overview.firstPassClaimed
                  ? "Recharge Campus Pass"
                  : "Buy Campus Pass (Pay ₹1,000 → Get ₹1,200)"}
              </button>
            )}
          </div>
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
    [reportCat, RC] = useState("Late delivery"),
    [report, R] = useState(""),
    [reportErr, RE] = useState(""),
    [cancel, C] = useState<string | null>(null),
    [cancelReason, CR] = useState(""),
    [reorderReview, RR] = useState<Data | null>(null);
  const orders: Data[] = c.overview.orders || [];
  const o = orders.find((o) => o.id === selected);
  const shown = orders.filter(
    (o) =>
      filter === "All" ||
      (filter === "Active" && o.status >= 0 && o.status < 7 && !o.overdue) ||
      (filter === "Needs Review" && o.overdue) ||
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
          value={
            c.overview.activeCount ??
            orders.filter((o) => o.status >= 0 && o.status < 7 && !o.overdue)
              .length
          }
        />
        <Stat
          label="Needs review"
          value={
            c.overview.needsReviewCount ??
            orders.filter((o) => o.overdue).length
          }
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
        {["All", "Active", "Needs Review", "Collected", "Cancelled"].map(
          (k) => (
            <button
              className={"chip " + (filter === k ? "on" : "")}
              key={k}
              onClick={() => set(k)}
            >
              {k}
            </button>
          ),
        )}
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
            {o.payment_method === "online" ? "Online payment" : "Campus Pass"} ·{" "}
            {paymentStatusLabel(o.payment_status)}
          </p>
          <small>
            {o.building} · {o.point} · {niceDate(o.service_date)} · {o.slot}
          </small>
          {o.overdue && (
            <small className="overdue-note">
              Previous-day order in Needs Review — staff will resolve or refund
              with a recorded reason.
            </small>
          )}
          <div className="actions">
            <button className="btn dark small" onClick={() => S(o.id)}>
              {o.status === -1 ? "View refund details" : "Track & view code"}
            </button>
            {o.status === 0 && !o.overdue && (
              <>
                <button
                  className="btn outline small"
                  onClick={() => c.editOrder(o)}
                >
                  Modify order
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
                  const lineChecks = o.lines.map((l: Data) => {
                    const m = c.catalog.menu.find(
                      (x: Data) => x.id === l.menu_id,
                    );
                    const available = Boolean(m && m.enabled && m.stock > 0);
                    const allowedQty = available
                      ? Math.min(l.qty, m.stock)
                      : 0;
                    const priceChanged = Boolean(m && m.price !== l.price);
                    return {
                      line: l,
                      menu: m,
                      available,
                      allowedQty,
                      priceChanged,
                    };
                  });
                  const validSlot =
                    c.catalog.slots.find(
                      (s: Data) => s.id === o.slot_id && !s.expired,
                    ) ||
                    c.catalog.slots.find((s: Data) => !s.expired) ||
                    null;
                  const pointOk = c.catalog.points.some(
                    (p: Data) => p.id === o.point_id,
                  );
                  RR({
                    order: o,
                    lineChecks,
                    validSlot,
                    slotChanged: validSlot && validSlot.id !== o.slot_id,
                    pointOk,
                  });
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
                RE("");
              }}
            >
              Report issue
            </button>
          </div>
        </article>
      ))}
      {!shown.length && <Empty>No {filter.toLowerCase()} orders yet.</Empty>}
      {o && (
        <Modal
          title={
            o.status === -1 ? "Cancellation & refund receipt" : "Order tracking"
          }
          close={() => S(null)}
        >
          <div className="between">
            <b className="ref">{o.id}</b>
            <Pill n={o.status} />
          </div>
          <p>
            {o.vendor} to {o.building} · {o.point}
          </p>
          {o.status === -1 ? (
            <div className="summary">
              <span>
                Original payment amount<b>{rupees(o.total)}</b>
              </span>
              <span>
                Payment method
                <b>
                  {o.payment_method === "online"
                    ? "Online payment (Simulated)"
                    : "Campus Pass"}
                </b>
              </span>
              <span>
                Cancelled by<b>{o.cancelled_by || "system"}</b>
              </span>
              <span>
                Preparation stage
                <b>{o.cancel_stage || "Order Confirmed"}</b>
              </span>
              <span>
                Cancellation reason
                <b>{o.cancel_reason || "Cancelled"}</b>
              </span>
              <span>
                Cancelled at
                <b>
                  {o.cancelled_at
                    ? `${formatCampusDate(o.cancelled_at)} ${formatCampusTime(o.cancelled_at)}`
                    : formatCampusDate(o.updated_at)}
                </b>
              </span>
              <span>
                Stock restored
                <b>
                  {o.stockRestoration?.label ||
                    (o.stock_restored ? "Restored" : "Unknown historical status")}
                  {o.stockRestoration?.qty
                    ? ` (${o.stockRestoration.qty} portions${o.stockRestoration.at ? " · " + formatCampusTime(o.stockRestoration.at) : ""})`
                    : ""}
                </b>
              </span>
              <span>
                Refund reference<b>{o.refund_ref || o.id}</b>
              </span>
              <span>
                Refund requested
                <b>
                  {o.refund_requested_at || o.cancelled_at
                    ? `${formatCampusDate(o.refund_requested_at || o.cancelled_at)} ${formatCampusTime(o.refund_requested_at || o.cancelled_at)}`
                    : "Recorded"}
                </b>
              </span>
              <span>
                Refund status<b>{paymentStatusLabel(o.payment_status)}</b>
              </span>
              {o.payment_status === "refunded" && o.refund_at && (
                <span>
                  Refund completed
                  <b>
                    {formatCampusDate(o.refund_at)}{" "}
                    {formatCampusTime(o.refund_at)}
                  </b>
                </span>
              )}
            </div>
          ) : (
            <>
              <small>
                Payment:{" "}
                {o.payment_method === "online"
                  ? "Online payment"
                  : "Campus Pass"}{" "}
                · {paymentStatusLabel(o.payment_status)} · Expected arrival{" "}
                {formatTime(o.start_min)} · Last update{" "}
                {formatCampusTime(o.updated_at)}
              </small>
              {(o.activeDelay || o.priority?.urgency === "Delayed" || o.exception) && (
                <div className="error" role="status">
                  {o.activeDelay
                    ? `Delivery delayed (${o.activeDelay.reason}) · Previous ETA ${formatTime(o.activeDelay.previous_eta_min)}, updated ETA ${formatTime(o.activeDelay.updated_eta_min)}`
                    : o.exception
                      ? `Route update: ${o.exception}`
                      : "Delayed: kitchen or route is running behind schedule."}
                </div>
              )}
              {o.uncollected?.status === "unavailable" && (
                <div className="notice" role="status">
                  <strong>Held for late collection:</strong> You were
                  unavailable at the collection point. Collect order {o.id} from{" "}
                  <strong>{o.uncollected.holding_location}</strong>.
                </div>
              )}
              {o.live_location && (
                <small>
                  {o.live_location.status === "live"
                    ? `${o.live_location.simulated ? "Simulated Demo Location" : "Live GPS"}: ${Number(o.live_location.lat).toFixed(4)}, ${Number(o.live_location.lng).toFixed(4)} (${formatCampusTime(o.live_location.updatedAt)})`
                    : o.live_location.status === "stale"
                      ? `Last known location (stale · ${formatCampusTime(o.live_location.updatedAt)})`
                      : o.live_location.status === "denied"
                        ? "Partner GPS: Location permission denied"
                        : o.live_location.status === "unavailable"
                          ? "Partner GPS: Location temporarily unavailable"
                          : "Partner GPS: Location sharing stopped"}
                </small>
              )}
              {o.status === 6 && (
                <div className="notice">
                  <strong>Ready for collection!</strong> Show code{" "}
                  <strong className="ref">{o.secret}</strong> at {o.building} ·{" "}
                  {o.point}.
                </div>
              )}
              {o.status >= 0 && o.status < 3 && (
                <small>
                  <Clock3 size={14} />{" "}
                  {o.status === 0
                    ? "Sent to kitchen · Est. prep ~" +
                      (o.lines?.length
                        ? Math.max(...o.lines.map((l: Data) => l.prep || 10))
                        : 10) +
                      " min"
                    : o.status === 1
                      ? "Kitchen is preparing your order (~" +
                        (o.lines?.length
                          ? Math.max(...o.lines.map((l: Data) => l.prep || 10))
                          : 10) +
                        " min)"
                      : "Packed & ready for delivery pickup"}
                </small>
              )}
              {o.live_location &&
                (o.live_location.status === "live" ||
                  o.live_location.status === "stale") &&
                Number.isFinite(Number(o.live_location.lat)) &&
                Number.isFinite(Number(o.live_location.lng)) &&
                o.status >= 3 &&
                o.status < 7 && (
                  <div className="notice">
                    <MapPin size={16} />
                    <span>
                      Live delivery GPS: {Number(o.live_location.lat).toFixed(4)},{" "}
                      {Number(o.live_location.lng).toFixed(4)} ·{" "}
                      <a
                        href={`https://www.google.com/maps?q=${Number(o.live_location.lat)},${Number(o.live_location.lng)}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open in Google Maps
                      </a>
                    </span>
                  </div>
                )}
              <div className="tracking">
                {(() => {
                  const evs: Data[] = Array.isArray(o.events) ? o.events : [];
                  const allPacketsPacked =
                    o.packets?.length > 0 &&
                    o.packets.every((pk: Data) => Boolean(pk.packed_at));
                  const milestones: {
                    label: string;
                    done: boolean;
                    at?: string | null;
                  }[] = [
                    {
                      label: "Order confirmed",
                      done: o.status >= 0,
                      at: evs.find((e: Data) => e.status === 0)?.at,
                    },
                    {
                      label: "Preparing",
                      done: o.status >= 1,
                      at: evs.find((e: Data) => e.status === 1)?.at,
                    },
                    {
                      label: "Packed",
                      done: o.status >= 2 || allPacketsPacked,
                      at:
                        o.packets?.find((pk: Data) => pk.packed_at)
                          ?.packed_at ||
                        evs.find((e: Data) => e.status === 2)?.at,
                    },
                    {
                      label: "Ready for delivery pickup",
                      done: o.status >= 2,
                      at: evs.find((e: Data) => e.status === 2)?.at,
                    },
                    {
                      label: "Picked up by delivery partner",
                      done: o.status >= 3,
                      at: evs.find((e: Data) => e.status === 3)?.at,
                    },
                    {
                      label: "On the way",
                      done: o.status >= 4,
                      at: evs.find((e: Data) => e.status === 4)?.at,
                    },
                    {
                      label: "Arrived at collection point",
                      done: o.status >= 5,
                      at: evs.find((e: Data) => e.status === 5)?.at,
                    },
                    {
                      label: "Ready for student collection",
                      done: o.status >= 6,
                      at: evs.find((e: Data) => e.status === 6)?.at,
                    },
                    {
                      label: "Collected by student",
                      done: o.status >= 7,
                      at: evs.find((e: Data) => e.status === 7)?.at,
                    },
                  ];
                  return milestones.map((m) => (
                    <div className={m.done ? "done" : ""} key={m.label}>
                      <i>{m.done ? <Check size={12} /> : null}</i>
                      <span>{m.label}</span>
                      {m.at && <small>{formatCampusTime(m.at)}</small>}
                    </div>
                  ));
                })()}
              </div>
              {o.status >= 0 && o.status < 7 && (
                <div className="qr-panel">
                  <QR value={o.id + "/" + o.secret} />
                  <div>
                    <b>Student collection code</b>
                    <strong className="ref">{o.secret}</strong>
                    <small>
                      Show this to the delivery partner at handover.
                    </small>
                  </div>
                </div>
              )}
            </>
          )}
        </Modal>
      )}
      {reorderReview && (
        <Modal
          title={`Review reorder · ${reorderReview.order.id}`}
          close={() => RR(null)}
        >
          <p>
            Review current availability, prices, and slot before adding items to
            your bag. No order or payment is placed until you confirm checkout.
          </p>
          <div className="summary">
            {reorderReview.lineChecks.map((lc: Data) => (
              <span key={lc.line.id}>
                {lc.line.name}
                <b>
                  {!lc.available
                    ? "Unavailable"
                    : `${lc.allowedQty} × ${rupees(lc.menu.price)}${lc.allowedQty < lc.line.qty ? ` (capped from ${lc.line.qty})` : ""}${lc.priceChanged ? ` (was ${rupees(lc.line.price)})` : ""}`}
                </b>
              </span>
            ))}
            <span>
              Lunch slot
              <b>
                {reorderReview.validSlot
                  ? `${reorderReview.validSlot.label}${reorderReview.slotChanged ? " (updated from expired slot)" : ""}`
                  : "All slots closed today"}
              </b>
            </span>
            <span>
              Collection point
              <b>
                {reorderReview.pointOk
                  ? `${reorderReview.order.building} · ${reorderReview.order.point}`
                  : "Select a new point at checkout"}
              </b>
            </span>
          </div>
          {Object.keys(c.cart).length > 0 && (
            <p className="notice">
              Confirming will replace your current bag with these available
              items.
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="btn outline"
              onClick={() => RR(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={
                !reorderReview.validSlot ||
                !reorderReview.lineChecks.some((lc: Data) => lc.allowedQty > 0)
              }
              onClick={() => {
                const nextBag = Object.fromEntries(
                  reorderReview.lineChecks
                    .filter((lc: Data) => lc.allowedQty > 0)
                    .map((lc: Data) => [lc.menu.id, lc.allowedQty]),
                );
                c.replaceCart(nextBag);
                RR(null);
                c.openCart();
                c.toast("Reviewed items added to your bag.");
              }}
            >
              Confirm & add to bag
            </button>
          </div>
        </Modal>
      )}
      {support && (
        <Modal
          title="Report an order issue"
          close={() => {
            U(null);
            RE("");
          }}
        >
          <p>
            Order <b className="ref">{support}</b>
          </p>
          <label>
            Complaint category
            <select
              value={reportCat}
              onChange={(e) => RC(e.target.value)}
            >
              {[
                "Late delivery",
                "Incorrect food",
                "Missing items",
                "Food quality",
                "Payment problem",
                "Refund problem",
                "Other",
              ].map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </label>
          <label>
            Describe the issue
            <textarea
              value={report}
              onChange={(e) => {
                R(e.target.value);
                if (reportErr) RE("");
              }}
              placeholder="Describe what went wrong (at least 4 characters)..."
              maxLength={500}
            />
          </label>
          {reportErr && <p className="error">{reportErr}</p>}
          <button
            type="button"
            className="btn primary"
            disabled={c.busy}
            onClick={async () => {
              if (report.trim().length < 4) {
                RE("Please describe the issue in at least 4 characters.");
                return;
              }
              RE("");
              if (
                await c.act(
                  "student/support",
                  {
                    order: support,
                    category: reportCat,
                    message: report.trim(),
                  },
                  "Complaint submitted for review.",
                )
              ) {
                U(null);
                R("");
              }
            }}
          >
            {c.busy ? "Submitting…" : "Submit complaint"}
          </button>
        </Modal>
      )}
      {cancel && (
        <Modal
          title="Cancel this order?"
          close={() => {
            C(null);
            CR("");
          }}
        >
          <p>
            Cancellations are allowed only before the kitchen starts preparing.
            Campus Pass orders are refunded immediately; online orders enter
            demo refund pending.
          </p>
          <label>
            Reason (optional)
            <input
              value={cancelReason}
              maxLength={200}
              onChange={(e) => CR(e.target.value)}
              placeholder="e.g. Change of schedule"
            />
          </label>
          <button
            className="btn primary"
            disabled={c.busy}
            onClick={async () => {
              if (
                await c.act(
                  "student/cancel",
                  { order: cancel, reason: cancelReason },
                  "Order cancelled.",
                )
              ) {
                C(null);
                CR("");
              }
            }}
          >
            Confirm cancellation
          </button>
        </Modal>
      )}
      {(c.overview.tickets || []).length > 0 && (
        <section className="panel" style={{ marginTop: 18 }}>
          <h2>My complaints</h2>
          {(c.overview.tickets || []).map((tk: Data) => (
            <div className="ledger-line" key={tk.id}>
              <div>
                <b className="ref">{tk.order_id}</b> · <b>{tk.category || "Other"}</b>
                <small>{tk.message}</small>
                {tk.response && <small>Admin response: {tk.response}</small>}
                {tk.resolution_note && (
                  <small>Resolution: {tk.resolution_note}</small>
                )}
              </div>
              <span
                className={
                  "pill " +
                  (tk.status === "Resolved" || tk.status === "Closed"
                    ? "green"
                    : tk.status === "Assigned" || tk.status === "Under review"
                      ? "blue"
                      : "orange")
                }
              >
                {tk.status || "Submitted"}
              </span>
            </div>
          ))}
        </section>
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
    [busy, B] = useState(false),
    [detailItem, setDetailItem] = useState<{
      dish: Data;
      msg: Data;
    } | null>(null),
    [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const bottom = useRef<HTMLDivElement>(null);
  async function ask(q: string) {
    if (!q.trim() || busy) return;
    B(true);
    T("");
    const previous = messages
      .filter((m) => m.user)
      .slice(-4)
      .map((m) => m.text);
    M((v) => [...v, { user: true, text: q }]);
    try {
      const a = await api("student/assistant", {
        message: q,
        context: previous,
        previousItems:
          messages.at(-1)?.referenceItems ??
          messages.at(-1)?.items?.map((item: Data) => item.id) ??
          [],
      });
      M((v) => (a.reset ? [a] : [...v, a]));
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
  const latestPrefs = [...messages]
    .reverse()
    .find((m) => !m.user && m.appliedPreferences)?.appliedPreferences;
  return (
    <div className="portal ai-page">
      <div className="eyebrow">
        <Sparkles size={16} aria-hidden="true" /> CAMPUS INTELLIGENCE
      </div>
      <h1>AI Meal Assistant</h1>
      <p className="lead">
        Find food, track your order or check your pass balance.
      </p>
      <div className="chat">
        <div className="chat-head">
          <span className="benefit-icon">
            <Sparkles aria-hidden="true" />
          </span>
          <div>
            <b>Campus Meal Assistant</b>
            <small>Live menu, workload, and Campus Pass</small>
          </div>
          <button
            type="button"
            className="btn light small"
            style={{ marginLeft: "auto" }}
            disabled={busy || !messages.length}
            onClick={() => {
              M([]);
              T("");
              setQtyMap({});
            }}
          >
            Start over
          </button>
        </div>
        {latestPrefs && (
          <div className="ai-prefs" aria-label="Active search preferences">
            {latestPrefs.veg && latestPrefs.veg !== "any" && (
              <button
                type="button"
                className="chip on"
                disabled={busy}
                onClick={() =>
                  ask(
                    latestPrefs.veg === "veg"
                      ? "show non-veg or all options"
                      : "only vegetarian",
                  )
                }
              >
                {latestPrefs.veg === "veg" ? "Veg only" : "Non-veg"} ✕
              </button>
            )}
            {latestPrefs.budget !== null && (
              <button
                type="button"
                className="chip"
                disabled={busy}
                onClick={() =>
                  ask(`make it under ₹${Math.max(40, latestPrefs.budget - 30)}`)
                }
              >
                Under ₹{latestPrefs.budget} (lower)
              </button>
            )}
            {latestPrefs.people > 1 && (
              <span className="pill orange">
                {latestPrefs.people}{" "}
                {latestPrefs.people === 1 ? "person" : "people"}
              </span>
            )}
            {latestPrefs.buildingName && (
              <span className="pill blue">{latestPrefs.buildingName}</span>
            )}
          </div>
        )}
        <div className="chat-body" aria-live="polite">
          {!messages.length && (
            <>
              <h2>What sounds good today?</h2>
              <p>
                Try a request below, then ask “only vegetarian” or “make it under
                ₹150”
              </p>
              <div className="suggestions">
                {[
                  "Vegetarian lunch under ₹80",
                  "Lunch for three under ₹300",
                  "I have only 15 minutes",
                  "What can I order with my Campus Pass balance?",
                  "Suggest something like yesterday",
                  "Find the fastest available fried rice",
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
                      <MapPin size={13} aria-hidden="true" /> {m.collection}
                    </small>
                  )}
                  {m.buildingChoices?.length > 0 && (
                    <div className="suggestions" style={{ margin: "10px 0" }}>
                      {m.buildingChoices.map((b: Data) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => ask(`Near ${b.name}`)}
                        >
                          {b.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.items?.map((d: Data) => {
                    const itemQty = qtyMap[d.id] ?? m.quantity ?? 1;
                    return (
                      <div className="ai-dish" key={d.id}>
                        <img src={d.image} alt={d.name} />
                        <div>
                          <b>{d.name}</b>
                          <small>
                            {d.vendor} · {d.prep}m prep
                            {d.totalLeadMin
                              ? ` · ~${d.totalLeadMin}m total`
                              : ""}
                            {d.expectedCollectionTime
                              ? ` · Collect ${d.expectedCollectionTime}`
                              : ""}
                          </small>
                          <b>
                            {itemQty} × {rupees(d.price)}
                            {itemQty > 1 && " = " + rupees(itemQty * d.price)}
                          </b>
                          {d.remainingPassAfter !== undefined && (
                            <small>
                              Pass balance after:{" "}
                              {rupees(
                                Math.max(
                                  0,
                                  (d.remainingPassAfter ?? 0) +
                                    ((m.quantity || 1) - itemQty) * d.price,
                                ),
                              )}
                            </small>
                          )}
                        </div>
                        <div className="ai-dish-actions">
                          <div className="stepper">
                            <button
                              type="button"
                              aria-label={`Decrease ${d.name} quantity`}
                              onClick={() =>
                                setQtyMap((prev) => ({
                                  ...prev,
                                  [d.id]: Math.max(1, itemQty - 1),
                                }))
                              }
                            >
                              <Minus size={13} aria-hidden="true" />
                            </button>
                            <span>{itemQty}</span>
                            <button
                              type="button"
                              aria-label={`Increase ${d.name} quantity`}
                              onClick={() =>
                                setQtyMap((prev) => ({
                                  ...prev,
                                  [d.id]: Math.min(d.stock || 10, itemQty + 1),
                                }))
                              }
                            >
                              <Plus size={13} aria-hidden="true" />
                            </button>
                          </div>
                          <button
                            type="button"
                            className="btn outline small"
                            onClick={() => setDetailItem({ dish: d, msg: m })}
                          >
                            Details
                          </button>
                          <button
                            className="add-btn"
                            aria-label={`Add ${d.name} from ${d.vendor} to bag`}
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
                                c.add(d.id, itemQty);
                              }
                            }}
                          >
                            Add <Plus size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {m.items?.length > 0 && (
                    <div className="suggestions" style={{ margin: "8px 0 0" }}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => ask("Show cheaper options")}
                      >
                        Show cheaper options
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => ask("Find alternatives")}
                      >
                        Find alternatives
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => ask("What are the pickup points and slots?")}
                      >
                        Collection details
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
          {busy && <p role="status">Checking your request…</p>}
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
            placeholder="Ask about food, orders or your pass…"
            maxLength={600}
          />
          <button
            className="btn primary"
            disabled={busy || !text.trim()}
            aria-label="Send meal request"
          >
            <Send size={18} aria-hidden="true" />
          </button>
        </form>
      </div>
      {detailItem && (
        <Modal
          title={detailItem.dish.name}
          close={() => setDetailItem(null)}
        >
          <img
            src={detailItem.dish.image}
            alt={detailItem.dish.name}
            style={{
              width: "100%",
              maxHeight: "200px",
              objectFit: "cover",
              borderRadius: "12px",
            }}
          />
          <div className="summary">
            <span>
              Canteen<b>{detailItem.dish.vendor}</b>
            </span>
            <span>
              Category<b>{detailItem.dish.category}</b>
            </span>
            <span>
              Price per person<b>{rupees(detailItem.dish.price)}</b>
            </span>
            <span>
              Quantity<b>{qtyMap[detailItem.dish.id] ?? detailItem.msg.quantity ?? 1}</b>
            </span>
            <span>
              Total cost
              <b>
                {rupees(
                  detailItem.dish.price *
                    (qtyMap[detailItem.dish.id] ?? detailItem.msg.quantity ?? 1),
                )}
              </b>
            </span>
            <span>
              Kitchen prep time<b>{detailItem.dish.prep} min</b>
            </span>
            {detailItem.dish.expectedCollectionTime && (
              <span>
                Expected collection
                <b>{detailItem.dish.expectedCollectionTime}</b>
              </span>
            )}
            {detailItem.msg.collection && (
              <span>
                Collection point<b>{detailItem.msg.collection}</b>
              </span>
            )}
          </div>
          <div className="actions">
            <button
              type="button"
              className="btn primary full"
              onClick={async () => {
                const q =
                  qtyMap[detailItem.dish.id] ?? detailItem.msg.quantity ?? 1;
                if (
                  await c.act("student/profile", {
                    building: detailItem.msg.building,
                    slot: detailItem.msg.slot,
                  })
                ) {
                  c.add(detailItem.dish.id, q);
                  setDetailItem(null);
                }
              }}
            >
              Add to bag
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
