import {
  one,
  statement,
  check,
  str,
  passwordHash,
  digest,
  uid,
  type Row,
} from "./db";
export async function identity(db: D1Database, req: Request) {
  const cookie = req.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)campus_session=([a-zA-Z0-9-]+)/)?.[1];
  if (!cookie) return null;
  return one(
    db,
    "SELECT u.id,u.name,u.email,u.role,u.vendor_id,u.building_id,u.slot_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?",
    await digest(cookie),
    Date.now(),
  );
}
export async function login(db: D1Database, req: Request, p: Row) {
  const email = str(p.email).toLowerCase(),
    password = str(p.password);
  const u = await one(db, "SELECT * FROM users WHERE email=?", email);
  check(
    u && u.pass_hash === (await passwordHash(email, password)),
    "Email or password is incorrect.",
    401,
  );
  const token = uid("");
  await statement(
    db,
    "INSERT INTO sessions VALUES(?,?,?)",
    await digest(token),
    u.id,
    Date.now() + 86400000,
  ).run();
  return new Response(JSON.stringify({ role: u.role }), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Set-Cookie":
        "campus_session=" +
        token +
        "; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400" +
        (req.url.startsWith("https:") ? "; Secure" : ""),
    },
  });
}
export async function logout(db: D1Database, req: Request) {
  const token = req.headers
    .get("cookie")
    ?.match(/campus_session=([\w-]+)/)?.[1];
  if (token)
    await statement(
      db,
      "DELETE FROM sessions WHERE token=?",
      await digest(token),
    ).run();
  return new Response("{}", {
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie":
        "campus_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
    },
  });
}
