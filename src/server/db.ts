export type Row = Record<string, any>;
export type Env = { DB: D1Database; [key: string]: any };
export const statement = (db: D1Database, sql: string, ...values: any[]) =>
  db.prepare(sql).bind(...values);
export async function all(
  db: D1Database,
  sql: string,
  ...values: any[]
): Promise<Row[]> {
  return (await statement(db, sql, ...values).all<Row>()).results;
}
export const one = (db: D1Database, sql: string, ...values: any[]) =>
  statement(db, sql, ...values).first<Row>();
export const uid = (prefix: string) => prefix + crypto.randomUUID();
export const now = () => new Date().toISOString();
export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function check(
  value: unknown,
  message: string,
  status = 400,
): asserts value {
  if (!value) throw new Problem(status, message);
}
export function str(value: unknown, max = 180) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
export function integer(value: unknown, min: number, max: number) {
  check(
    Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max,
    "Enter a valid whole number.",
  );
  return Number(value);
}
export function clock(date = new Date()) {
  const local = new Date(date.getTime() + 19800000);
  return {
    day: local.toISOString().slice(0, 10),
    minute: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}
export function dayOffset(day: string, n: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function nextDate(cutoff: number) {
  const c = clock();
  return c.minute < cutoff ? c.day : dayOffset(c.day, 1);
}
export async function digest(value: string) {
  const b = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(b)]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
export async function passwordHash(email: string, password: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bytes = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: enc.encode("campus-demo/v1/" + email),
      iterations: 60000,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return [...new Uint8Array(bytes)]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
export const guard = (db: D1Database, expression: string, ...args: any[]) =>
  statement(
    db,
    "INSERT INTO guards(ok) SELECT CASE WHEN (" +
      expression +
      ") THEN 1 ELSE 0 END",
    ...args,
  );
export async function atomic(
  db: D1Database,
  statements: D1PreparedStatement[],
) {
  try {
    await db.batch([...statements, db.prepare("DELETE FROM guards")]);
  } catch (e) {
    if (/constraint|unique|check failed/i.test(String(e)))
      throw new Problem(
        409,
        "The order, stock, pass balance or route changed. Refresh and try again.",
      );
    throw e;
  }
}
