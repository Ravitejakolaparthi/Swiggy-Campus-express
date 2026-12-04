import { build } from "esbuild";
import { cp, mkdir, readdir, readFile } from "node:fs/promises";
await mkdir("dist/server", { recursive: true });
await mkdir("dist/client", { recursive: true });
await mkdir("dist/.openai", { recursive: true });
await cp("public", "dist/client", { recursive: true });
await mkdir("dist/client/fonts", { recursive: true });
await cp(
  "node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
  "dist/client/fonts/dm-sans.woff2",
);
await cp(
  "node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2",
  "dist/client/fonts/instrument-serif-italic.woff2",
);
await cp(".openai/hosting.json", "dist/.openai/hosting.json").catch((error) => {
  if (error.code !== "ENOENT") throw error;
});
await cp("drizzle", "dist/.openai/drizzle", { recursive: true });
await build({
  entryPoints: ["src/ui/main.tsx"],
  outfile: "dist/client/app.js",
  bundle: true,
  minify: true,
  external: ["/fonts/*"],
  jsx: "automatic",
  format: "esm",
  platform: "browser",
  target: "es2022",
  define: { "process.env.NODE_ENV": '"production"' },
});
const mime = {
  html: "text/html; charset=utf-8",
  js: "text/javascript",
  css: "text/css",
  woff2: "font/woff2",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
};
const assets = {};
async function collect(folder, prefix = "") {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = folder + "/" + entry.name,
      key = prefix + "/" + entry.name;
    if (entry.isDirectory()) {
      await collect(path, key);
      continue;
    }
    const type = mime[entry.name.split(".").at(-1)];
    if (type) assets[key] = [type, (await readFile(path)).toString("base64")];
  }
}
await collect("dist/client");
await build({
  entryPoints: ["src/server/index.ts"],
  outfile: "dist/server/index.js",
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  define: { CAMPUS_ASSETS: JSON.stringify(assets) },
});
console.log("Built the client, API and database migrations.");
