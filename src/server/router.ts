import {
  all,
  one,
  statement as q,
  check,
  Problem,
  str,
  uid,
  now,
  type Env,
  type Row,
} from "./db";
import { seed } from "./seed";
import { identity, login, logout } from "./auth";
import {
  catalog,
  studentView,
  kitchenView,
  orderView,
  batchGroups,
  adminView,
} from "./views";
import {
  checkout,
  cancel,
  rechargePass,
  kitchenStep,
  kitchenReject,
  verifyPacket,
  routeStep,
  handoff,
  defer,
} from "./orders";
import { manageMenu } from "./menu";
import { recommend } from "./assistant";
import { discoverSwiggy } from "../integrations/swiggy";
import { broadcast, setLiveLocation, subscribe } from "./realtime";
export async function api(req: Request, env: Env) {
  const url = new URL(req.url),
    path = url.pathname.slice(5),
    db = env.DB;
  await seed(db);
  const post = req.method === "POST";
  check(post || req.method === "GET", "Method unavailable.", 405);
  if (post) {
    const origin = req.headers.get("Origin");
    check(
      !origin || origin === url.origin,
      "Request origin does not match.",
      403,
    );
    check(
      req.headers.get("content-type")?.includes("application/json"),
      "JSON is required.",
      415,
    );
  }
  let p: Row = {};
  if (post) {
    const body = await req.text();
    check(body.length <= 1000000, "Request too large.", 413);
    try {
      p = JSON.parse(body);
    } catch {
      throw new Problem(400, "Invalid JSON.");
    }
    check(p && typeof p === "object" && !Array.isArray(p), "Invalid request.");
  }
  if (path === "login" && post) return await login(db, req, p);
  if (path === "logout" && post) return await logout(db, req);
  const u = await identity(db, req);
  if (path === "session" && !post) return { user: u };
  if (path === "catalog" && !post) return catalog(db);
  if (path === "stream" && !post) return subscribe();
  check(u, "Sign in to continue.", 401);
  const [role, action] = path.split("/");
  check(role === u.role, "This account cannot access this portal.", 403);
  if (!post && action === "overview") {
    if (role === "student") return studentView(db, u);
    if (role === "canteen") return kitchenView(db, u);
    if (role === "delivery")
      return { batches: batchGroups(await orderView(db, role, u)) };
    if (role === "admin") return adminView(db);
  }
  check(post, "Unknown endpoint.", 404);
  const notify = (result: unknown = { ok: true }) => {
    broadcast("sync", { action: path, at: now() });
    return result;
  };
  if (role === "student") {
    if (action === "checkout") return notify(await checkout(db, u, p));
    if (action === "cancel") {
      await cancel(db, u, str(p.order));
      return notify();
    } else if (action === "pass") return notify(await rechargePass(db, u, p));
    else if (action === "assistant") return recommend(env, u, p);
    else if (action === "discover") {
      const { menu } = await catalog(db);
      return discoverSwiggy(
        env as any,
        str(p.query, 120),
        menu.map((m) => ({
          name: m.name,
          vendor: m.vendor,
          price: m.price,
          available: Boolean(m.enabled && m.stock),
          id: m.id,
        })),
      );
    } else if (action === "profile") {
      const ok = await one(
        db,
        "SELECT b.id FROM buildings b, slots s WHERE b.id=? AND s.id=?",
        str(p.building),
        str(p.slot),
      );
      check(ok, "Invalid building or slot.");
      await q(
        db,
        "UPDATE users SET building_id=?,slot_id=? WHERE id=?",
        p.building,
        p.slot,
        u.id,
      ).run();
    } else if (action === "support") {
      check(str(p.message, 500).length >= 4, "Describe the issue.");
      check(
        await one(
          db,
          "SELECT id FROM orders WHERE id=? AND student_id=?",
          str(p.order),
          u.id,
        ),
        "Order unavailable.",
        404,
      );
      await q(
        db,
        "INSERT INTO tickets VALUES(?,?,?,?,?)",
        uid("S"),
        p.order,
        u.id,
        str(p.message, 500),
        now(),
      ).run();
      return notify();
    } else throw new Problem(404, "Unknown student action.");
  } else if (role === "canteen") {
    if (action === "step") await kitchenStep(db, u, p);
    else if (action === "reject") await kitchenReject(db, u, p);
    else if (action === "menu") await manageMenu(db, u, p);
    else if (action === "packet") await verifyPacket(db, u, p);
    else throw new Problem(404, "Unknown kitchen action.");
    return notify();
  } else if (role === "delivery") {
    if (action === "location") {
      const batch = str(p.batch, 120);
      check(
        typeof p.lat === "number" &&
          Number.isFinite(p.lat) &&
          p.lat >= -90 &&
          p.lat <= 90 &&
          typeof p.lng === "number" &&
          Number.isFinite(p.lng) &&
          p.lng >= -180 &&
          p.lng <= 180,
        "Valid GPS coordinates are required.",
      );
      const row = await one(
        db,
        "SELECT id FROM batches WHERE id=? AND partner_id=?",
        batch,
        u.id,
      );
      check(row, "Route batch unavailable.", 404);
      setLiveLocation({
        batch,
        lat: p.lat,
        lng: p.lng,
        accuracy:
          typeof p.accuracy === "number" && Number.isFinite(p.accuracy)
            ? Math.round(p.accuracy)
            : undefined,
        updatedAt: now(),
        partner: u.name,
      });
      return { ok: true };
    }
    if (action === "packet") await verifyPacket(db, u, p);
    else if (action === "route") await routeStep(db, u, p);
    else if (action === "handoff") await handoff(db, u, p);
    else throw new Problem(404, "Unknown delivery action.");
    return notify();
  } else if (role === "admin" && action === "exception") {
    await defer(db, u, p);
    return notify();
  } else throw new Problem(404, "Unknown action.");
  return { ok: true };
}
