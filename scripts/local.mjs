import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import app from "../dist/server/index.js";
const root = fileURLToPath(new URL("../", import.meta.url));
if (
  process.env.RENDER &&
  (!process.env.DATABASE_URL || !process.env.PUBLIC_ORIGIN)
)
  throw new Error("Set DATABASE_URL and PUBLIC_ORIGIN in Render");
const DB = process.env.DATABASE_URL
  ? await (await import("./postgres.mjs")).connect(process.env.DATABASE_URL)
  : sqlite();
function sqlite() {
  const file = process.env.CAMPUS_DB || path.join(root, ".data/campus.sqlite");
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000",
  );
  if (
    !db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='seed_versions'",
      )
      .get()
  )
    db.exec(readFileSync(path.join(root, "drizzle/0000_campus.sql"), "utf8"));
  function prepare(text, args = []) {
    return {
      bind(...values) {
        return prepare(text, values);
      },
      async first() {
        return db.prepare(text).get(...args) || null;
      },
      async all() {
        return { results: db.prepare(text).all(...args) };
      },
      run() {
        return db.prepare(text).run(...args);
      },
    };
  }
  const DB = {
    prepare,
    async batch(stmts) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const out = stmts.map((stmt) => stmt.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return DB;
}
const types = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".html": "text/html; charset=utf-8",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};
const ASSETS = {
  fetch(req) {
    const base = path.join(root, "dist/client");
    const pathname = decodeURIComponent(new URL(req.url).pathname);
    let dest = path.resolve(base, "." + pathname);
    if (!dest.startsWith(base + path.sep) && dest !== base)
      return new Response(null, { status: 404 });
    if (!existsSync(dest) || !statSync(dest).isFile()) {
      if (path.extname(dest)) return new Response(null, { status: 404 });
      dest = path.join(base, "index.html");
    }
    const isHtml = dest.endsWith(".html");
    return new Response(readFileSync(dest), {
      headers: {
        "content-type": types[path.extname(dest)] || "application/octet-stream",
        "cache-control": isHtml
          ? "no-cache"
          : dest.includes(`${path.sep}assets${path.sep}`)
            ? "public, max-age=31536000, immutable"
            : "public, max-age=3600",
      },
    });
  },
};
const server = createServer(async (req, res) => {
  try {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 1800000) {
        res.writeHead(413);
        res.end();
        return;
      }
      chunks.push(c);
    }
    const proto = String(req.headers["x-forwarded-proto"] || "http")
      .split(",")[0]
      .trim();
    const host = String(
      req.headers["x-forwarded-host"] || req.headers.host || "",
    )
      .split(",")[0]
      .trim();
    const url =
      (process.env.PUBLIC_ORIGIN
        ? new URL(process.env.PUBLIC_ORIGIN).origin
        : process.env.RAILWAY_PUBLIC_DOMAIN &&
            host === process.env.RAILWAY_PUBLIC_DOMAIN
          ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
          : `${proto}://${host}`) + req.url;
    const r = await app.fetch(
      new Request(url, {
        method: req.method,
        headers: req.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      }),
      { ...process.env, DB, ASSETS },
    );
    res.writeHead(r.status, Object.fromEntries(r.headers));
    if (r.body) await pipeline(Readable.fromWeb(r.body), res);
    else res.end();
  } catch (e) {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    console.error(e.message);
    res.writeHead(500);
    res.end("Request failed");
  }
});
const rawHost = process.env.HOST?.trim();
const listenHost =
  rawHost && rawHost !== "[::]"
    ? rawHost.replace(/^\[(.*)\]$/, "$1")
    : process.env.PORT || process.env.RAILWAY_ENVIRONMENT
      ? "0.0.0.0"
      : "127.0.0.1";
server.listen(
  Number(process.env.PORT || 4173),
  listenHost,
  () =>
    console.log(
      `Swiggy Campus Express listening on ${server.address().address}:${server.address().port} (${process.env.RENDER_GIT_COMMIT?.slice(0, 7) || "local"})`,
    ),
);
