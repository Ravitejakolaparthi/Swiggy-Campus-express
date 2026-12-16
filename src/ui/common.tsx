import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  X,
  MapPin,
  ChevronDown,
  ShoppingBag,
  LogOut,
  Menu,
  Check,
  GraduationCap,
  Flame,
  Sparkles,
  Ticket,
  Utensils,
  UserRound,
  Clock3,
  Star,
  Plus,
  Minus,
  Building2,
  ChevronRight,
  ChefHat,
  Bike,
  ChartNoAxesColumnIncreasing,
  CheckCircle2,
} from "lucide-react";
import { useCampus } from "./context";
import {
  CAMPUS_TIMEZONE,
  rupees,
  roles,
  statusName,
  type Data,
} from "../shared";
import { api } from "./api";
import QRCode from "qrcode";
export function Brand() {
  const { go } = useCampus();
  return (
    <button
      className="brand"
      onClick={() => go("home")}
      aria-label="Swiggy Campus Express home"
    >
      <img src="/mark.svg" alt="" />
      <span>
        Swiggy<small>CAMPUS EXPRESS</small>
      </span>
    </button>
  );
}
export function Header() {
  const c = useCampus();
  const [mobile, setMobile] = useState(false);
  const [account, setAccount] = useState(false);
  const staff = c.user && c.user.role !== "student";
  const links = staff
    ? [
        [c.user!.role, "Workspace"],
        ["how", "How it works"],
      ]
    : [
        ["home", "Discover"],
        ["pass", "Campus Pass"],
        ["assistant", "AI Assistant"],
        ...(c.user ? [["orders", "My orders"]] : []),
      ];
  const count = Object.values(c.cart).reduce((a, b) => a + b, 0);
  function nav(p: string) {
    setMobile(false);
    setAccount(false);
    c.go(p);
  }
  return (
    <header>
      <div className="navwrap">
        <Brand />
        <nav className={mobile ? "mobile-open" : ""}>
          {links.map(([p, n]) => {
            const isCurrent =
              c.page === p || (c.page === "menu" && p === "home");
            return (
              <button
                key={p}
                className={isCurrent ? "current" : ""}
                aria-current={isCurrent ? "page" : undefined}
                onClick={() => nav(p)}
              >
                {p === "assistant" && <Sparkles size={15} aria-hidden="true" />}{" "}
                {n}
              </button>
            );
          })}
        </nav>
        <div className="navright">
          <span className="campus-location">
            <MapPin size={16} aria-hidden="true" /> Aditya University
          </span>
          {!staff && c.user && (
            <button
              type="button"
              className={
                "mobile-pass-link" + (c.page === "pass" ? " current" : "")
              }
              onClick={() => nav("pass")}
              aria-label="Open Campus Pass"
            >
              <Ticket size={15} aria-hidden="true" /> Pass
            </button>
          )}
          {!staff && count > 0 && (
            <button
              className="cart-link"
              onClick={c.openCart}
              aria-label={`View bag (${count} ${count === 1 ? "item" : "items"})`}
            >
              <ShoppingBag size={18} aria-hidden="true" />
              {count}
            </button>
          )}
          {c.user ? (
            <div className="account">
              <button
                className="avatar"
                onClick={() => setAccount(!account)}
                aria-label="Account menu"
                aria-expanded={account}
              >
                {c.user.name.slice(0, 1)}
                <ChevronDown size={13} aria-hidden="true" />
              </button>
              {account && (
                <div className="account-pop">
                  <strong>{c.user.name}</strong>
                  <small>{c.user.email}</small>
                  {!staff && (
                    <button
                      onClick={() => nav("pass")}
                    >
                      <Ticket size={16} aria-hidden="true" /> Campus Pass
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setAccount(false);
                      void c.signout();
                    }}
                  >
                    <LogOut size={16} aria-hidden="true" /> Switch account
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button className="btn dark navlogin" onClick={() => c.login()}>
              <UserRound size={16} aria-hidden="true" /> Log in
            </button>
          )}
          {staff && (
            <button
              aria-label="Toggle navigation"
              aria-expanded={mobile}
              className="mobile-menu iconbtn"
              onClick={() => setMobile(!mobile)}
            >
              <Menu />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const { feedback } = useCampus();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const prev = document.activeElement as HTMLElement;
    dialog.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className={"dialog-inner " + (wide ? "wide" : "")}>
        <div className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button className="iconbtn" onClick={close} aria-label="Close">
            <X size={20} />
          </button>
        </div>
        {feedback && (
          <div className="notice" role="status">
            {feedback}
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}
export function Login({
  initial,
  close,
  success,
}: {
  initial: string;
  close: () => void;
  success: (r: string) => Promise<void>;
}) {
  const [role, setRole] = useState(initial || "student"),
    [email, setEmail] = useState((initial || "student") + "@campus.demo"),
    [password, setPassword] = useState("Campus2026!"),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  const icons = [GraduationCap, ChefHat, Bike, ChartNoAxesColumnIncreasing];
  return (
    <Modal title="Choose your campus portal" close={close}>
      <p className="muted">
        Sign in with a demo account to explore Aditya University.
      </p>
      <div className="role-grid">
        {Object.entries(roles).map(([r, n], i) => {
          const Icon = icons[i];
          return (
            <button
              key={r}
              className={role === r ? "selected" : ""}
              onClick={() => {
                setRole(r);
                setEmail(r + "@campus.demo");
                setPassword("Campus2026!");
                setErr("");
              }}
            >
              <Icon />
              {n}
            </button>
          );
        })}
      </div>
      {role === "canteen" && (
        <label>
          Demo kitchen
          <select value={email} onChange={(e) => setEmail(e.target.value)}>
            {[
              ["canteen", "Ball Canteen 1"],
              ["court", "Ball Canteen 2"],
              ["outside-a", "Bakery"],
              ["outside-b", "Snack Shop"],
              ["eat-play-1", "Eat and play 1"],
              ["eat-play-2", "Eat and play 2"],
              ["krishna-cafeteria", "Krishna Cafeteria (Boys Hostel)"],
              ["pencil-1", "Pencil canteen 1"],
              ["pencil-2", "Pencil canteen 2"],
              ["aparna", "Aparna Canteen"],
              ["kk", "KK canteen"],
            ].map(([id, name]) => (
              <option key={id} value={id + "@campus.demo"}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const x = await api("login", { email, password });
            await success(x.role);
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Email
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {err && (
          <p role="alert" className="error">
            {err}
          </p>
        )}
        <button disabled={busy} className="btn primary full">
          {busy
            ? "Signing in…"
            : "Enter " + (role === "canteen" ? "canteen" : role) + " portal"}
        </button>
      </form>
    </Modal>
  );
}
export function Diet({ veg }: { veg: boolean }) {
  return (
    <span
      className={"diet " + (!veg ? "meat" : "")}
      title={veg ? "Vegetarian" : "Non-vegetarian"}
      aria-label={veg ? "Vegetarian" : "Non-vegetarian"}
    >
      <i />
    </span>
  );
}
export function MealCard({ m }: { m: Data }) {
  const c = useCampus();
  const [details, setDetails] = useState(false);
  const qty = c.cart[m.id] || 0;
  const paused = Boolean(m.paused);
  const overloaded = m.workloadStatus === "OVERLOADED";
  const available = m.stock > 0 && m.enabled && !paused && !overloaded;
  const wait = Number(m.estimatedWaitMin || 0);
  const estCollection = Number(m.prep || 10) + wait + 6;
  return (
    <>
      <article className="meal-card">
        <div
          className="meal-photo"
          role="button"
          tabIndex={0}
          aria-label={`View details for ${m.name} from ${m.vendor}`}
          onClick={() => setDetails(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setDetails(true);
            }
          }}
          style={{ cursor: "pointer" }}
        >
          <img src={m.image} alt={m.name} loading="lazy" />
          <span className="photo-time">
            <Clock3 size={13} aria-hidden="true" />
            {m.prep + wait} min
          </span>
          {(!m.stock || !m.enabled) && <span className="sold-out">Sold out</span>}
          {m.stock > 0 && m.enabled && paused && (
            <span className="sold-out">
              Paused
              {m.paused_until ? ` until ${formatCampusTime(m.paused_until)}` : ""}
            </span>
          )}
          {m.stock > 0 && m.enabled && !paused && overloaded && (
            <span className="sold-out">Kitchen busy</span>
          )}
        </div>
        <div className="meal-details">
          <div
            className="food-title"
            role="button"
            tabIndex={0}
            aria-label={`View details for ${m.name} from ${m.vendor}`}
            onClick={() => setDetails(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setDetails(true);
              }
            }}
            style={{ cursor: "pointer" }}
          >
            <div>
              {m.veg !== null && m.veg !== undefined && <Diet veg={!!m.veg} />}
              <h3>{m.name}</h3>
            </div>
            <span className="rating" title="Sample rating">
              <Star size={11} fill="currentColor" aria-hidden="true" />
              {m.rating}
            </span>
          </div>
          <p className="vendor-line">
            {m.vendor}
            {m.workloadStatus === "BUSY" ? ` · Busy (+${wait}m)` : ""}
          </p>
          <div className="price-row">
            <b>{rupees(m.price)}</b>
            {qty ? (
              <div className="stepper">
                <button
                  onClick={() => c.setQty(m.id, qty - 1)}
                  aria-label={`Remove one ${m.name} from ${m.vendor}`}
                >
                  <Minus size={14} aria-hidden="true" />
                </button>
                <span>{qty}</span>
                <button
                  onClick={() => c.add(m.id)}
                  aria-label={`Add one ${m.name} from ${m.vendor}`}
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                className="add-btn"
                disabled={!available}
                aria-label={`Add ${m.name} from ${m.vendor} to bag`}
                onClick={() => c.add(m.id)}
              >
                Add <Plus size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </article>
      {details && (
        <Modal title={m.name} close={() => setDetails(false)}>
          <img
            src={m.image}
            alt={m.name}
            style={{
              width: "100%",
              maxHeight: "220px",
              objectFit: "cover",
              borderRadius: "12px",
            }}
          />
          <p>
            <strong>{m.vendor}</strong> · {m.category} ·{" "}
            {m.veg === 1 || m.veg === true
              ? "Vegetarian"
              : m.veg === 0 || m.veg === false
                ? "Non-vegetarian"
                : "Dietary info unavailable"}
          </p>
          {m.description && <p>{m.description}</p>}
          <div className="summary">
            <span>
              Price<b>{rupees(m.price)}</b>
            </span>
            {m.portion && (
              <span>
                Portion<b>{m.portion}</b>
              </span>
            )}
            <span>
              Kitchen preparation time<b>{m.prep} min</b>
            </span>
            <span>
              Estimated collection time<b>~{estCollection} min</b>
            </span>
            <span>
              Availability
              <b>
                {available
                  ? `${m.stock} available`
                  : paused
                    ? `Paused${m.paused_until ? ` until ${formatCampusTime(m.paused_until)}` : ""}`
                    : overloaded
                      ? "Kitchen overloaded"
                      : "Sold out"}
              </b>
            </span>
          </div>
          <div className="actions">
            {qty ? (
              <div className="stepper">
                <button
                  onClick={() => c.setQty(m.id, qty - 1)}
                  aria-label={`Remove one ${m.name} from ${m.vendor}`}
                >
                  <Minus size={14} aria-hidden="true" />
                </button>
                <span>{qty}</span>
                <button
                  onClick={() => c.add(m.id)}
                  aria-label={`Add one ${m.name} from ${m.vendor}`}
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                className="btn primary full"
                disabled={!available}
                aria-label={`Add ${m.name} from ${m.vendor} to bag`}
                onClick={() => c.add(m.id)}
              >
                {available ? `Add to bag · ${rupees(m.price)}` : "Unavailable"}
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <ShoppingBag />
      <p>{children}</p>
    </div>
  );
}
export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="stat">
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}
export function Pill({ n }: { n: number }) {
  return (
    <span
      className={
        "pill " +
        (n < 0 ? "red" : n >= 6 ? "green" : n >= 3 ? "blue" : "orange")
      }
    >
      {statusName(n)}
    </span>
  );
}
export function QR({ value }: { value: string }) {
  const [img, set] = useState("");
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, {
      width: 164,
      margin: 2,
      errorCorrectionLevel: "M",
    }).then((v) => alive && set(v));
    return () => {
      alive = false;
    };
  }, [value]);
  return img ? (
    <img
      width={150}
      height={150}
      src={img}
      alt="Scannable verification QR code"
    />
  ) : (
    <span>Generating QR…</span>
  );
}
export function Footer() {
  const c = useCampus();
  return (
    <footer>
      <div className="wrap footer-inner">
        <Brand />
        <p>
          Food for Thought 2.0 competition prototype · Simulated campus service
        </p>
        <button onClick={() => c.login()}>
          Demo portals <ChevronRight size={15} />
        </button>
      </div>
    </footer>
  );
}
export const formatTime = (m: number) =>
  String(Math.floor(m / 60) % 12 || 12) +
  ":" +
  String(m % 60).padStart(2, "0") +
  (m >= 720 ? " PM" : " AM");
export const niceDate = (s: string) =>
  new Date(s + "T12:00:00+05:30").toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: CAMPUS_TIMEZONE,
  });
export const formatCampusDate = (s: string | Date) =>
  new Date(s).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: CAMPUS_TIMEZONE,
  });
export const formatCampusTime = (s: string | Date) =>
  new Date(s).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: CAMPUS_TIMEZONE,
  });
