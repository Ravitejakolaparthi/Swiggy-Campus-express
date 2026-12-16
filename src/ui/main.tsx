import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CheckCircle2,
  ShoppingBag,
  X,
  RefreshCcw,
  Home,
  Search,
  Sparkles,
  ReceiptText,
  UserRound,
} from "lucide-react";
import { Context } from "./context";
import { api } from "./api";
import { Header, Footer, Login, Modal } from "./common";
import { Hero, Menu, How, Kitchens, Recommendations } from "./Discover";
import { Profile, Pass, Checkout, Orders, Assistant } from "./Student";
import { Kitchen } from "./Kitchen";
import { Delivery } from "./Delivery";
import { Admin } from "./Admin";
import {
  msUntilNextCampusMidnight,
  rupees,
  type Data,
} from "../shared";
import "./styles.css";
const route = () => location.hash.slice(1) || "home";
const staff = ["canteen", "delivery", "admin"];
const personal = ["pass", "orders", "assistant", "profile"];
const defaultRoute = (r: string) => (staff.includes(r) ? r : "home");
function App() {
  const [editing, edit] = useState<Data | null>(null);
  const [user, U] = useState<Data | null>(null),
    [cat, C] = useState<Data | null>(null),
    [overview, O] = useState<Data>({}),
    [page, P] = useState(route),
    [dialog, D] = useState(""),
    [cartOpen, A] = useState(false),
    [cart, Q] = useState<Record<string, number>>({}),
    [editCart, EQ] = useState<Record<string, number>>({}),
    [switchPrompt, SW] = useState<Data | null>(null),
    [alert, E] = useState(""),
    [failure, F] = useState(""),
    [busy, B] = useState(false),
    [kitchen, K] = useState(""),
    [liveState, L] = useState<"connected" | "reconnecting" | "offline">(
      typeof navigator !== "undefined" && !navigator.onLine
        ? "offline"
        : "connected",
    ),
    [lastUpdated, LU] = useState<string>(""),
    [waking, W] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
      undefined,
    ),
    generation = useRef(0),
    owner = useRef(""),
    after = useRef(""),
    pendingItem = useRef<{ id: string; qty: number } | null>(null),
    locking = useRef(false),
    userRef = useRef<Data | null>(null),
    lastActionAt = useRef(0),
    lastNotif = useRef(""),
    orderSnapshots = useRef<
      Map<
        string,
        {
          status: number;
          paymentStatus: string;
          updatedAt: string;
          delayId: string;
          unavailable: boolean;
        }
      >
    >(new Map());
  function toast(message: string) {
    E(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => E(""), 5200);
  }
  function navigate(next: string) {
    location.hash = next;
    P(next);
    if (window.scrollY > 24) window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function login(role = "student") {
    D(role);
  }
  function go(next: string) {
    if (!user && (personal.includes(next) || staff.includes(next))) {
      after.current = next;
      login(staff.includes(next) ? next : "student");
      return;
    }
    if (user && staff.includes(user.role) && personal.includes(next)) {
      toast("Sign in with a student account to use this feature.");
      return;
    }
    if (next !== "menu") K("");
    navigate(next);
  }
  function openKitchen(id: string) {
    K(id);
    if (id) go("menu");
  }
  const refresh = useCallback(async () => {
    const seq = ++generation.current;
    const cachedRole = userRef.current?.role || "";
    const [session, catalog, preData] = await Promise.all([
      api("session"),
      api("catalog"),
      cachedRole ? api(cachedRole + "/overview").catch(() => null) : Promise.resolve(null),
    ]);
    const data = session.user
      ? session.user.role === cachedRole && preData
        ? preData
        : await api(session.user.role + "/overview")
      : {};
    if (seq !== generation.current) return;
    userRef.current = session.user || null;
    const id = session.user?.id || "";
    const role = session.user?.role || "";
    const snapOrders: Data[] =
      role === "delivery"
        ? data.orders ||
          data.batches?.flatMap((b: Data) => b.orders || []) ||
          []
        : data.orders || [];
    if (owner.current !== id) {
      owner.current = id;
      lastNotif.current =
        role === "student" ? data.notifications?.[0]?.id || "" : "";
      orderSnapshots.current = new Map(
        snapOrders.map((o: Data) => [
          o.id,
          {
            status: Number(o.status),
            paymentStatus: String(o.payment_status || ""),
            updatedAt: String(o.updated_at || ""),
            delayId: String(o.activeDelay?.id || ""),
            unavailable: o.uncollected?.status === "unavailable",
          },
        ]),
      );
      Q({});
      edit(null);
      A(false);
    } else if (role === "student") {
      const latest = data.notifications?.[0];
      if (latest && latest.id !== lastNotif.current) {
        lastNotif.current = latest.id;
        const msg = `${latest.order_id} · ${latest.message}`;
        toast(msg);
        if (
          typeof Notification !== "undefined" &&
          Notification.permission === "granted"
        ) {
          try {
            new Notification("Swiggy Campus Express", { body: msg });
          } catch {}
        }
      }
    } else if (role === "canteen" || role === "delivery" || role === "admin") {
      const updates: string[] = [];
      const nextMap = new Map<
        string,
        {
          status: number;
          paymentStatus: string;
          updatedAt: string;
          delayId: string;
          unavailable: boolean;
        }
      >();
      for (const o of snapOrders) {
        const cur = {
          status: Number(o.status),
          paymentStatus: String(o.payment_status || ""),
          updatedAt: String(o.updated_at || ""),
          delayId: String(o.activeDelay?.id || ""),
          unavailable: o.uncollected?.status === "unavailable",
        };
        nextMap.set(o.id, cur);
        const prev = orderSnapshots.current.get(o.id);
        if (!prev) {
          if (role !== "delivery" || cur.status === 2) {
            updates.push(`New order ${o.id}`);
          }
        } else if (prev.status !== cur.status) {
          if (cur.status === -1) updates.push(`Order ${o.id} cancelled`);
          else if (role === "delivery" && cur.status === 2)
            updates.push(`Order ${o.id} ready for pickup`);
          else if (cur.status === 3) updates.push(`Order ${o.id} picked up`);
          else if (cur.status === 7) updates.push(`Order ${o.id} collected`);
        } else if (prev.paymentStatus !== cur.paymentStatus) {
          updates.push(`Payment/refund updated on ${o.id}`);
        } else if (cur.delayId && prev.delayId !== cur.delayId) {
          updates.push(`Delay reported on ${o.id}`);
        } else if (cur.unavailable && !prev.unavailable) {
          updates.push(`Student unavailable for ${o.id}`);
        } else if (prev.updatedAt !== cur.updatedAt) {
          updates.push(`Order ${o.id} modified`);
        }
      }
      orderSnapshots.current = nextMap;
      if (updates.length) toast(updates.slice(0, 2).join(" · "));
    }
    U(session.user);
    C(catalog);
    O(data);
    F("");
    LU(
      new Date().toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
      }),
    );
  }, []);
  useEffect(() => {
    const wakeTimer = setTimeout(() => W(true), 3000);
    refresh()
      .catch((e) => F(e.message))
      .finally(() => clearTimeout(wakeTimer));
    const id = setInterval(() => {
      if (document.visibilityState === "visible")
        refresh().catch((e) => F(e.message));
    }, 15000);
    let midnightTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleMidnightRefresh = () => {
      const delay = Math.min(msUntilNextCampusMidnight(), 2147483647);
      midnightTimer = setTimeout(() => {
        refresh().catch((e) => F(e.message));
        scheduleMidnightRefresh();
      }, delay);
    };
    scheduleMidnightRefresh();
    const h = () => P(route()),
      vis = () => {
        if (!document.hidden) refresh().catch((e) => F(e.message));
      },
      onOnline = () => {
        L("reconnecting");
        refresh()
          .then(() => L("connected"))
          .catch((e) => F(e.message));
      },
      onOffline = () => L("offline");
    window.addEventListener("hashchange", h);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearTimeout(wakeTimer);
      clearInterval(id);
      clearTimeout(midnightTimer);
      window.removeEventListener("hashchange", h);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [refresh]);
  useEffect(() => {
    if (!user?.id || typeof EventSource === "undefined") return;
    let syncTimer: ReturnType<typeof setTimeout> | undefined;
    let lost = false;
    const onLive = () => {
      if (Date.now() - lastActionAt.current < 1000) return;
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        refresh().catch((e) => F(e.message));
      }, 120);
    };
    const es = new EventSource("/api/stream");
    es.onopen = () => {
      L(navigator.onLine ? "connected" : "offline");
      if (lost) {
        lost = false;
        refresh().catch((e) => F(e.message));
      }
    };
    es.onerror = () => {
      lost = true;
      L(navigator.onLine ? "reconnecting" : "offline");
    };
    es.addEventListener("sync", onLive);
    es.addEventListener("location", onLive);
    return () => {
      clearTimeout(syncTimer);
      es.close();
      L(navigator.onLine ? "connected" : "offline");
    };
  }, [user?.id, refresh]);
  useEffect(() => {
    if (!cat) return;
    if (!user && (personal.includes(page) || staff.includes(page))) {
      after.current = page;
      D(staff.includes(page) ? page : "student");
      navigate("home");
    } else if (
      user &&
      ((staff.includes(page) && page !== user.role) ||
        (staff.includes(user.role) && !["how", user.role].includes(page)))
    )
      navigate(defaultRoute(user.role));
    else if (!["home", "menu", "how", ...staff, ...personal].includes(page))
      navigate("home");
  }, [page, user?.id, cat === null]);
  async function signout() {
    await api("logout", {});
    await refresh();
    Q({});
    A(false);
    after.current = "";
    pendingItem.current = null;
    navigate("home");
    D("student");
  }
  async function act(path: string, p: Data, message?: string) {
    if (locking.current) return false;
    locking.current = true;
    B(true);
    try {
      await api(path, p);
      lastActionAt.current = Date.now();
      await refresh();
      lastActionAt.current = Date.now();
      if (message) toast(message);
      return true;
    } catch (e) {
      toast((e as Error).message);
      lastActionAt.current = Date.now();
      await refresh().catch(() => {});
      return false;
    } finally {
      locking.current = false;
      B(false);
    }
  }
  function setQty(id: string, qty: number) {
    const m = cat!.menu.find((m: Data) => m.id === id);
    if (
      !m ||
      qty >
        Math.min(
          m.stock +
            (editing?.lines.find((l: Data) => l.menu_id === id)?.qty || 0),
          30,
        ) ||
      qty < 0
    ) {
      toast("That quantity is unavailable.");
      return;
    }
    Q((old) => {
      const next = { ...old, [id]: qty };
      if (qty === 0) delete next[id];
      return next;
    });
  }
  function setEditQty(id: string, qty: number) {
    const m = cat!.menu.find((m: Data) => m.id === id);
    if (
      !m ||
      qty >
        Math.min(
          m.stock +
            (editing?.lines.find((l: Data) => l.menu_id === id)?.qty || 0),
          30,
        ) ||
      qty < 0
    ) {
      toast("That quantity is unavailable.");
      return;
    }
    EQ((old) => {
      const next = { ...old, [id]: qty };
      if (qty === 0) delete next[id];
      return next;
    });
  }
  function add(id: string, qty = 1) {
    if (!user) {
      pendingItem.current = { id, qty };
      login();
      return;
    }
    if (user.role !== "student") {
      toast("Use a student account to order.");
      return;
    }
    const m = cat!.menu.find((m: Data) => m.id === id);
    if (!m?.enabled || m.stock <= 0) {
      toast("This dish is unavailable.");
      return;
    }
    const currentEntries = Object.entries(cart)
      .map(([cid, cqty]) => ({
        m: cat!.menu.find((d: Data) => d.id === cid),
        qty: cqty,
      }))
      .filter((x) => x.m && x.qty > 0);
    if (
      currentEntries.length > 0 &&
      currentEntries.some((x) => x.m.vendor_id !== m.vendor_id)
    ) {
      SW({
        item: m,
        qty,
        currentVendor: currentEntries[0].m.vendor,
        currentItems: currentEntries,
        currentTotal: currentEntries.reduce(
          (a, x) => a + x.m.price * x.qty,
          0,
        ),
      });
      return;
    }
    setQty(id, (cart[id] || 0) + qty);
  }
  const n = Object.values(cart).reduce((a, b) => a + b, 0);
  const isStaff = Boolean(user && staff.includes(user.role));
  const showStudentBottomNav = !isStaff;
  const showFloatingCart = !!n && !cartOpen && user?.role === "student";
  const cartTotal = Object.entries(cart).reduce(
    (a, [id, q]) =>
      a + (cat?.menu.find((m: Data) => m.id === id)?.price || 0) * q,
    0,
  );
  const ctx = {
    user,
    catalog: cat || {},
    overview,
    refresh,
    go,
    login,
    signout,
    toast,
    act,
    cart,
    add,
    setQty,
    replaceCart: (items: Record<string, number>) => {
      Q(items);
    },
    clear: () => {
      Q({});
    },
    openCart: () => A(true),
    page,
    busy,
    feedback: alert,
    editing,
    editCart,
    setEditQty,
    editOrder: (order: Data) => {
      edit(order);
      EQ(Object.fromEntries(order.lines.map((l: Data) => [l.menu_id, l.qty])));
      A(true);
    },
    discardEdit: () => {
      edit(null);
      EQ({});
      A(false);
    },
    kitchen,
    openKitchen,
  };
  return (
    <Context.Provider value={ctx}>
      {busy && <div className="busy-bar" aria-hidden="true" />}
      <Header />
      <main
        className={
          "wrap" +
          (showStudentBottomNav ? " with-bottom-nav" : "") +
          (showFloatingCart ? " with-floating-cart" : "")
        }
      >
        {!cat ? (
          failure ? (
            <div className="empty">
              <h2>Campus service unavailable</h2>
              <p>{failure}</p>
              <button
                className="btn primary"
                onClick={() => refresh().catch((e) => F(e.message))}
              >
                <RefreshCcw size={16} />
                Retry
              </button>
            </div>
          ) : (
            <>
              {waking && (
                <div className="notice" role="status">
                  Waking up campus server… this can take 20–30 seconds on free
                  hosting.
                </div>
              )}
              <div className="skeleton" aria-label="Loading campus menu" />
            </>
          )
        ) : (
          <>
            {failure && (
              <p className="error">
                Updates interrupted. Reconnecting to the campus service…
              </p>
            )}
            {user && (
              <div className="conn-bar" role="status" aria-live="polite">
                <span
                  className={
                    "pill " +
                    (liveState === "connected"
                      ? "green"
                      : liveState === "reconnecting"
                        ? "orange"
                        : "red")
                  }
                >
                  {liveState === "connected"
                    ? "Connected"
                    : liveState === "reconnecting"
                      ? "Reconnecting…"
                      : "Offline"}
                </span>
                {lastUpdated && <small>Last updated {lastUpdated}</small>}
                {(liveState !== "connected" || failure) && (
                  <button
                    type="button"
                    className="btn outline small"
                    onClick={() => {
                      L("reconnecting");
                      refresh()
                        .then(() => L("connected"))
                        .catch((e) => F(e.message));
                    }}
                  >
                    <RefreshCcw size={13} aria-hidden="true" /> Retry
                  </button>
                )}
              </div>
            )}
            <div className="page" key={page}>
            {page === "home" && (
              <>
                {user?.role === "student" ? <Profile /> : <Hero />}
                <Menu />
                {user?.role === "student" && (
                  <div className="ai-invite">
                    <strong>Need help choosing lunch?</strong>
                    <button
                      className="btn outline"
                      onClick={() => go("assistant")}
                    >
                      Ask the Meal Assistant
                    </button>
                  </div>
                )}
                {user?.role === "student" && <Recommendations />}
                <Kitchens />
                <How />
              </>
            )}
            {page === "menu" && <Menu all />}
            {page === "how" && <How />}
            {user?.role === "student" && (
              <>
                {page === "pass" && <Pass />}
                {page === "orders" && <Orders />}
                {page === "assistant" && <Assistant />}
                {page === "profile" && (
                  <>
                    <Profile />
                    <Pass />
                  </>
                )}
              </>
            )}
            {user?.role === page && (
              <>
                {page === "canteen" && <Kitchen />}
                {page === "delivery" && <Delivery />}
                {page === "admin" && <Admin />}
              </>
            )}
            </div>
          </>
        )}
      </main>
      <Footer />
      {dialog && (
        <Login
          initial={dialog}
          close={() => {
            D("");
            pendingItem.current = null;
            after.current = "";
          }}
          success={async (role) => {
            await refresh();
            D("");
            navigate(
              role === "student" && personal.includes(after.current)
                ? after.current
                : defaultRoute(role),
            );
            if (role === "student" && pendingItem.current) {
              const item = pendingItem.current;
              Q({ [item.id]: item.qty });
              toast("Meal added to your bag.");
            }
            pendingItem.current = null;
            after.current = "";
          }}
        />
      )}
      {cartOpen && user?.role === "student" && (
        <Checkout close={() => A(false)} />
      )}
      {switchPrompt && (
        <Modal
          title="Replace current bag?"
          close={() => SW(null)}
        >
          <p>
            Each order is packed by one canteen. Your current bag has items from{" "}
            <strong>{switchPrompt.currentVendor}</strong>.
          </p>
          <div className="summary">
            <span>
              Current canteen<b>{switchPrompt.currentVendor}</b>
            </span>
            <span>
              Current items
              <b>
                {switchPrompt.currentItems
                  .map((x: Data) => `${x.qty} × ${x.m.name}`)
                  .join(", ")}
              </b>
            </span>
            <span>
              Current total<b>{rupees(switchPrompt.currentTotal)}</b>
            </span>
            <span>
              New canteen<b>{switchPrompt.item.vendor}</b>
            </span>
            <span>
              New item
              <b>
                {switchPrompt.qty} × {switchPrompt.item.name}
              </b>
            </span>
          </div>
          <div className="actions">
            <button
              type="button"
              className="btn outline"
              onClick={() => SW(null)}
            >
              Keep current bag
            </button>
            <button
              type="button"
              className="btn dark"
              onClick={() => {
                SW(null);
                A(true);
              }}
            >
              View current bag
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                const latest = cat?.menu.find(
                  (m: Data) => m.id === switchPrompt.item.id,
                );
                if (!latest?.enabled || latest.stock < switchPrompt.qty) {
                  toast("This dish is no longer available.");
                  SW(null);
                  return;
                }
                Q({ [latest.id]: switchPrompt.qty });
                SW(null);
                toast(`Started a new bag from ${latest.vendor}.`);
              }}
            >
              Start a new bag
            </button>
          </div>
        </Modal>
      )}
      {showFloatingCart && (
        <button
          className="floating-cart"
          onClick={() => A(true)}
          aria-label={`View bag, ${n} ${n === 1 ? "item" : "items"}, ${rupees(cartTotal)}`}
        >
          <span className="floating-cart-info">
            <ShoppingBag size={18} />
            <span>
              {n} {n === 1 ? "item" : "items"} · {rupees(cartTotal)}
            </span>
          </span>
          <b>View bag</b>
        </button>
      )}
      {showStudentBottomNav && (
        <nav className="bottom-nav" aria-label="Student navigation">
          {[
            { id: "home", label: "Home", Icon: Home },
            { id: "menu", label: "Search", Icon: Search },
            { id: "assistant", label: "AI Assistant", Icon: Sparkles },
            { id: "orders", label: "My Orders", Icon: ReceiptText },
            { id: "profile", label: "Profile", Icon: UserRound },
          ].map(({ id, label, Icon }) => {
            const active =
              page === id || (id === "profile" && page === "pass");
            return (
              <button
                key={id}
                type="button"
                className={active ? "active" : ""}
                aria-current={active ? "page" : undefined}
                onClick={() => go(id)}
              >
                <Icon size={20} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      )}
      {alert && (
        <div className="toast" role="status">
          <span>{alert}</span>
          <button aria-label="Dismiss notification" onClick={() => E("")}>
            <X size={16} />
          </button>
        </div>
      )}
    </Context.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
