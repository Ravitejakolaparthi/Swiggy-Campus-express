import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CheckCircle2, ShoppingBag, X, RefreshCcw } from "lucide-react";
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
const personal = ["pass", "orders", "assistant"];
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
    [liveState, L] = useState<"live" | "reconnecting">("live"),
    [waking, W] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
      undefined,
    ),
    generation = useRef(0),
    owner = useRef(""),
    after = useRef(""),
    pendingItem = useRef<{ id: string; qty: number } | null>(null),
    locking = useRef(false),
    lastNotif = useRef("");
  function toast(message: string) {
    E(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => E(""), 5200);
  }
  function navigate(next: string) {
    location.hash = next;
    P(next);
    window.scrollTo({ top: 0, behavior: "instant" });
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
    const [session, catalog] = await Promise.all([
      api("session"),
      api("catalog"),
    ]);
    const data = session.user ? await api(session.user.role + "/overview") : {};
    if (seq !== generation.current) return;
    const id = session.user?.id || "";
    if (owner.current !== id) {
      owner.current = id;
      lastNotif.current =
        session.user?.role === "student"
          ? data.notifications?.[0]?.id || ""
          : session.user?.role === "canteen"
            ? String(
                data.orders?.filter((o: Data) => o.status === 0).length || 0,
              )
            : session.user?.role === "delivery"
              ? String(
                  data.batches?.reduce(
                    (n: number, b: Data) =>
                      n + b.orders.filter((o: Data) => o.status === 2).length,
                    0,
                  ) || 0,
                )
              : "";
      Q({});
      edit(null);
      A(false);
    } else if (session.user?.role === "student") {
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
    } else if (session.user?.role === "canteen") {
      const pending =
        data.orders?.filter((o: Data) => o.status === 0).length || 0;
      if (pending > Number(lastNotif.current || 0))
        toast("New student order received in kitchen!");
      lastNotif.current = String(pending);
    } else if (session.user?.role === "delivery") {
      const ready =
        data.batches?.reduce(
          (n: number, b: Data) =>
            n + b.orders.filter((o: Data) => o.status === 2).length,
          0,
        ) || 0;
      if (ready > Number(lastNotif.current || 0))
        toast("New order packed and ready for pickup!");
      lastNotif.current = String(ready);
    }
    U(session.user);
    C(catalog);
    O(data);
    F("");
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
      };
    window.addEventListener("hashchange", h);
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearTimeout(wakeTimer);
      clearInterval(id);
      clearTimeout(midnightTimer);
      window.removeEventListener("hashchange", h);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [refresh]);
  useEffect(() => {
    if (!user?.id || typeof EventSource === "undefined") return;
    let syncTimer: ReturnType<typeof setTimeout> | undefined;
    let lost = false;
    const onLive = () => {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        refresh().catch((e) => F(e.message));
      }, 120);
    };
    const es = new EventSource("/api/stream");
    es.onopen = () => {
      L("live");
      if (lost) {
        lost = false;
        refresh().catch((e) => F(e.message));
      }
    };
    es.onerror = () => {
      lost = true;
      L("reconnecting");
    };
    es.addEventListener("sync", onLive);
    es.addEventListener("location", onLive);
    return () => {
      clearTimeout(syncTimer);
      es.close();
      L("live");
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
      await refresh();
      if (message) toast(message);
      return true;
    } catch (e) {
      toast((e as Error).message);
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
      <Header />
      <main className="wrap">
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
          <div className="page" key={page}>
            {failure && (
              <p className="error">
                Updates interrupted. Reconnecting to the campus service…
              </p>
            )}
            {!failure && user && liveState === "reconnecting" && (
              <div className="notice" role="status">
                Live updates disconnected — reconnecting and syncing latest
                state…
              </div>
            )}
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
      {!!n && !cartOpen && user?.role === "student" && (
        <button className="floating-cart" onClick={() => A(true)}>
          <ShoppingBag size={18} />
          {n} {n === 1 ? "item" : "items"} ·{" "}
          {rupees(
            Object.entries(cart).reduce(
              (a, [id, q]) =>
                a + (cat?.menu.find((m: Data) => m.id === id)?.price || 0) * q,
              0,
            ),
          )}
          <b>View bag</b>
        </button>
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
