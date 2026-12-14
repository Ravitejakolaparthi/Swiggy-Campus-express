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
export async function manageMenu(db: D1Database, u: Row, p: Row) {
  const existing = p.id
    ? await one(
        db,
        "SELECT id,stock,enabled FROM menu WHERE id=? AND vendor_id=? AND archived=0",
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
      p.stock !== undefined ? integer(p.stock, 0, 10000) : Number(existing.stock);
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
