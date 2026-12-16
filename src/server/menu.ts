import {
  all,
  one,
  statement as q,
  atomic,
  guard,
  check,
  str,
  integer,
  uid,
  now,
  serverNow,
  type Row,
} from "./db";
import { broadcast } from "./realtime";
const categories = [
  "Breakfast",
  "Lunch",
  "Snacks",
  "Bakery",
  "Beverages",
  "Fast Food",
];
export async function manageMenu(db: D1Database, u: Row, p: Row, env: Row) {
  const existing = p.id
    ? await one(
        db,
        "SELECT id,stock,enabled,image FROM menu WHERE id=? AND vendor_id=? AND archived=0",
        str(p.id),
        u.vendor_id,
      )
    : null;
  if (p.id) check(existing, "Menu item unavailable.", 404);
  if (p.action === "delete") {
    check(existing, "Choose an item.");
    await q(db, "UPDATE menu SET archived=1,enabled=0 WHERE id=?", p.id).run();
    return;
  }
  if (p.action === "pause") {
    check(existing, "Choose an item.");
    if (p.resume === true) {
      await q(
        db,
        "UPDATE menu SET enabled=1,paused_until=NULL,pause_reason=NULL WHERE id=? AND vendor_id=?",
        p.id,
        u.vendor_id,
      ).run();
      return;
    }
    const mins =
      p.durationMinutes !== undefined
        ? integer(Number(p.durationMinutes), 1, 720)
        : null;
    const until = mins
      ? new Date(serverNow().getTime() + mins * 60000).toISOString()
      : str(p.pausedUntil, 60) || null;
    check(until, "Choose a pause duration or reopening time.");
    const reason = str(p.pauseReason, 160) || "Temporarily paused by kitchen";
    await q(
      db,
      "UPDATE menu SET paused_until=?,pause_reason=? WHERE id=? AND vendor_id=?",
      until,
      reason,
      p.id,
      u.vendor_id,
    ).run();
    return;
  }
  if (p.action === "adjust") {
    check(existing, "Choose an item.");
    const delta = integer(Number(p.delta), -5000, 5000);
    check(delta !== 0, "Enter a non-zero stock adjustment.");
    const reason = str(p.reason, 160) || (delta > 0 ? "Manual restock" : "Manual reduction");
    const newStock = Math.max(0, Number(existing.stock) + delta);
    const actualDelta = newStock - Number(existing.stock);
    const t = now();
    await atomic(db, [
      q(
        db,
        "UPDATE menu SET stock=MAX(0, stock+?) WHERE id=? AND vendor_id=?",
        delta,
        p.id,
        u.vendor_id,
      ),
      q(
        db,
        "INSERT INTO stock_changes(id,menu_id,vendor_id,delta,reason,actor,at) VALUES(?,?,?,?,?,?,?)",
        uid("SC"),
        p.id,
        u.vendor_id,
        actualDelta,
        reason,
        u.id,
        t,
      ),
    ]);
    return;
  }
  if (p.action === "undo") {
    const changeId = str(p.changeId);
    check(changeId, "Select a stock change to undo.");
    const ch = await one(
      db,
      "SELECT * FROM stock_changes WHERE id=? AND vendor_id=?",
      changeId,
      u.vendor_id,
    );
    check(ch, "Stock change not found.", 404);
    check(!ch.undone_by, "This stock change has already been undone.", 409);
    const undoId = uid("SC");
    const t = now();
    await atomic(db, [
      guard(
        db,
        "EXISTS(SELECT 1 FROM stock_changes WHERE id=? AND vendor_id=? AND undone_by IS NULL)",
        changeId,
        u.vendor_id,
      ),
      q(
        db,
        "UPDATE menu SET stock=MAX(0, stock-?) WHERE id=? AND vendor_id=?",
        Number(ch.delta),
        ch.menu_id,
        u.vendor_id,
      ),
      q(
        db,
        "INSERT INTO stock_changes(id,menu_id,vendor_id,delta,reason,actor,at) VALUES(?,?,?,?,?,?,?)",
        undoId,
        ch.menu_id,
        u.vendor_id,
        -Number(ch.delta),
        `Undo: ${ch.reason}`,
        u.id,
        t,
      ),
      q(
        db,
        "UPDATE stock_changes SET undone_by=? WHERE id=?",
        undoId,
        changeId,
      ),
    ]);
    return;
  }
  if (p.action === "quick") {
    check(existing, "Choose an item.");
    const stock =
      p.stock !== undefined
        ? integer(p.stock, 0, 10000)
        : Number(existing.stock);
    const enabled =
      p.enabled !== undefined ? (p.enabled ? 1 : 0) : Number(existing.enabled);
    const delta = stock - Number(existing.stock);
    const stmts = [
      q(
        db,
        "UPDATE menu SET stock=?,enabled=?,paused_until=CASE WHEN ?=1 THEN NULL ELSE paused_until END WHERE id=? AND vendor_id=?",
        stock,
        enabled,
        enabled,
        p.id,
        u.vendor_id,
      ),
    ];
    if (delta !== 0) {
      stmts.push(
        q(
          db,
          "INSERT INTO stock_changes(id,menu_id,vendor_id,delta,reason,actor,at) VALUES(?,?,?,?,?,?,?)",
          uid("SC"),
          p.id,
          u.vendor_id,
          delta,
          str(p.reason, 160) || (stock === 0 ? "Marked sold out" : "Quick stock update"),
          u.id,
          now(),
        ),
      );
    }
    await atomic(db, stmts);
    return;
  }
  const name = str(p.name, 80),
    category = str(p.category);
  check(
    name.length > 1 && categories.includes(category),
    "Enter a dish name and category.",
  );
  const slots = await all(db, "SELECT id FROM slots");
  check(
    Array.isArray(p.slots) &&
      p.slots.length &&
      p.slots.every((s: unknown) => slots.some((row) => row.id === s)),
    "Select at least one valid lunch slot.",
  );
  const img = str(p.image, 800000);
  check(
    (existing?.image === img &&
      img.startsWith("https://res.cloudinary.com/")) ||
      /^\/images\/[a-z-]+\.jpg$/.test(img) ||
      /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img),
    "Choose a JPG, PNG or WebP image below 550 KB.",
  );
  const values = [
    name,
    category,
    p.veg ? 1 : 0,
    integer(p.price, 1, 10000),
    integer(p.stock, 0, 10000),
    integer(p.prep, 1, 180),
    p.enabled ? 1 : 0,
    p.slots.join(","),
    img,
    str(p.description, 240),
  ];
  if (img.startsWith("data:") && env.CLOUDINARY_CLOUD_NAME)
    values[8] = await uploadPhoto(img, env);
  if (existing)
    await q(
      db,
      "UPDATE menu SET name=?,category=?,veg=?,price=?,stock=?,prep=?,enabled=?,slots=?,image=?,description=? WHERE id=? AND vendor_id=?",
      ...values,
      p.id,
      u.vendor_id,
    ).run();
  else
    await q(
      db,
      "INSERT INTO menu(name,category,veg,price,stock,prep,enabled,slots,image,description,id,vendor_id,rating) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ...values,
      uid("M"),
      u.vendor_id,
      "New",
    ).run();
  broadcast("sync", { kind: "stock_updated", vendorId: u.vendor_id, eventTime: now() });
}

async function uploadPhoto(image: string, env: Row) {
  const {
    CLOUDINARY_CLOUD_NAME: cloud,
    CLOUDINARY_API_KEY: key,
    CLOUDINARY_API_SECRET: secret,
  } = env;
  const clean = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, "$2");
  check(key && secret, "Image storage is not configured.", 503);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("timestamp=" + timestamp + clean(secret)),
  );
  const signature = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const body = new FormData();
  body.set("file", image);
  body.set("timestamp", timestamp);
  body.set("signature", signature);
  body.set("api_key", clean(key));
  const response = await fetch(
    "https://api.cloudinary.com/v1_1/" +
      encodeURIComponent(clean(cloud)) +
      "/image/upload",
    {
      method: "POST",
      body,
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as Row | null;
    const reason = String(
      data?.error?.message ?? response.headers.get("x-cld-error") ?? "",
    )
      .toLowerCase()
      .replace(/[_-]+/g, " ");
    const category =
      [
        "invalid signature",
        "unknown api key",
        "invalid api key",
        "invalid cloud name",
        "cloud name",
        "disabled",
        "invalid image",
        "invalid file",
        "upload preset",
        "timestamp",
        "not allowed",
        "api secret",
        "unauthorized",
        "invalid url",
        "missing required parameter",
        "cloudname",
        "cloud",
        "api key",
        "signature",
        "authentication",
        "access denied",
        "account",
        "expired",
        "credentials",
        "not enabled",
        "forbidden",
        "not found",
        "not active",
        "blocked",
        "restricted",
        "invalid",
        "missing",
      ].find((tag) => reason.includes(tag)) ??
      (reason ? "other" : "no message");
    console.error(
      "Cloudinary upload",
      response.status,
      category,
      /^\d+$/.test(clean(key)) ? "numeric key" : "invalid key format",
      /^[\w-]+$/.test(clean(cloud)) ? "simple name" : "invalid name format",
      /[*•\s]/.test(clean(secret)) ? "masked or spaced secret" : "unmasked",
    );
    check(false, "Photo upload failed.", 502);
  }
  const result = (await response.json()) as Row;
  check(
    result.secure_url?.startsWith("https://res.cloudinary.com/"),
    "Invalid image URL.",
    502,
  );
  return result.secure_url as string;
}
