import pg from "pg";
import { readFileSync } from "node:fs";

export const migration = readFileSync(
  new URL("../drizzle/postgres.sql", import.meta.url),
  "utf8",
);

// Only translate the application's fixed SQL templates. Values remain bound.
function translate(text) {
  if (text.includes("FROM json_each(?)")) {
    const [, table, cols] = text.match(/^INSERT INTO (\w+)\(([\w,]+)\)/);
    return (
      "INSERT INTO " +
      table +
      "(" +
      cols +
      ") SELECT " +
      cols +
      " FROM json_populate_recordset(NULL::" +
      table +
      ", $1::json)"
    );
  }
  if (text.startsWith("INSERT OR IGNORE"))
    text =
      text.replace("INSERT OR IGNORE", "INSERT") + " ON CONFLICT DO NOTHING";
  let i = 0;
  return text
    .replace(/\?/g, () => "$" + ++i)
    .replaceAll("instr(", "strpos(")
    .replace(
      /julianday\((e\d.at)\)/g,
      "(extract(epoch from $1::timestamptz)/86400)",
    )
    .replace(
      "datetime(e5.at)<=datetime(b.service_date,'+'||s.start_min||' minutes','-330 minutes')",
      "e5.at::timestamptz <= (b.service_date::timestamp AT TIME ZONE 'UTC') + (s.start_min-330)*interval '1 minute'",
    );
}
export function adapter(query, transaction) {
  function prepare(text, args = []) {
    const execute = (run = query) => run(translate(text), args);
    return {
      bind: (...values) => prepare(text, values),
      execute,
      async first() {
        return (await execute()).rows[0] ?? null;
      },
      async all() {
        return { results: (await execute()).rows };
      },
      run: () => execute(),
    };
  }
  return {
    prepare,
    batch: (stmts) =>
      transaction(async (run) => {
        await run("SELECT pg_advisory_xact_lock(9251701)");
        const out = [];
        for (const stmt of stmts) out.push(await stmt.execute(run));
        return out;
      }),
  };
}
export async function connect(connectionString) {
  const url = new URL(connectionString);
  const sslMode = url.searchParams.get("sslmode");
  const isInternal =
    url.hostname.endsWith(".railway.internal") ||
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1";
  const ssl =
    isInternal || sslMode === "disable"
      ? false
      : process.env.DB_CA
        ? {
            rejectUnauthorized: true,
            ca: process.env.DB_CA.replaceAll("\\n", "\n"),
          }
        : url.hostname.endsWith(".rlwy.net") || sslMode === "no-verify"
          ? { rejectUnauthorized: false }
          : { rejectUnauthorized: true };
  url.search = "";
  pg.types.setTypeParser(20, Number);
  pg.types.setTypeParser(1700, Number);
  const pool = new pg.Pool({
    connectionString: url.href,
    max: 4,
    connectionTimeoutMillis: 12000,
    ssl,
    onConnect: (client) => client.query("SET search_path TO campus,pg_catalog"),
  });
  pool.on("error", (err) =>
    console.error("Database connection error", err.code),
  );
  if (process.env.CAMPUS_SCHEMA_MANAGED === "true") {
    await pool.query("SELECT id FROM campus.seed_versions LIMIT 1");
  } else {
    await pool.query(migration);
  }
  return adapter(
    (s, a) => pool.query(s, a),
    async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn((s, a) => client.query(s, a));
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
  );
}
