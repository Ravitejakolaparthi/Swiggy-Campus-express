// The build embeds client assets so the same Worker also runs without an asset binding.
declare const CAMPUS_ASSETS: Record<string, [string, string]>;
export function staticResponse(req: Request) {
  const path = new URL(req.url).pathname;
  const asset = CAMPUS_ASSETS[path === "/" ? "/index.html" : path];
  if (!asset) return new Response("Page not found", { status: 404 });
  const [mime, base64] = asset;
  return new Response(
    req.method === "HEAD"
      ? null
      : Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)),
    {
      headers: {
        "content-type": mime,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control":
          path.startsWith("/images/") || path.startsWith("/fonts/")
            ? "public, max-age=86400"
            : "no-cache",
      },
    },
  );
}
