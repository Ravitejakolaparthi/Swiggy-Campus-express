import {
  all,
  one,
  statement as q,
  check,
  str,
  integer,
  uid,
  type Row,
} from "./db";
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
  if (p.action === "quick") {
    check(existing, "Choose an item.");
    const stock =
      p.stock !== undefined
        ? integer(p.stock, 0, 10000)
        : Number(existing.stock);
    const enabled =
      p.enabled !== undefined ? (p.enabled ? 1 : 0) : Number(existing.enabled);
    await q(
      db,
      "UPDATE menu SET stock=?,enabled=? WHERE id=? AND vendor_id=?",
      stock,
      enabled,
      p.id,
      u.vendor_id,
    ).run();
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
