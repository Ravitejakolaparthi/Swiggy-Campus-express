/** Server-only Food MCP discovery. The caller owns campus inventory and checkout. */
export interface SwiggyEnvironment {
  SWIGGY_ACCESS_TOKEN?: string;
  SWIGGY_LATITUDE?: string;
  SWIGGY_LONGITUDE?: string;
}

export interface DiscoveryItem {
  name: string;
  vendor: string;
  price: number | null;
  available: boolean | null;
}

export type DiscoveryResult = {
  source: "campus" | "swiggy";
  message: string;
  items: DiscoveryItem[];
};

type Fields = Record<string, unknown>;
const foodEndpoint = "https://mcp.swiggy.com/food";

function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Fields)
    : {};
}

function coordinate(value: string | undefined, limit: number) {
  if (!value?.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

async function liveMenu(
  token: string,
  latitude: number,
  longitude: number,
  query: string,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const headers = new Headers({
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  });
  let id = 0;

  async function request(
    method: string,
    params: Fields,
    notify = false,
  ): Promise<Fields> {
    const requestId = ++id;
    const body = {
      jsonrpc: "2.0",
      method,
      params,
      ...(notify ? {} : { id: requestId }),
    };
    const response = await fetch(foodEndpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw new Error("MCP unavailable");
    if (notify) return {};
    const rpc = fields(await response.json());
    if (rpc.id !== requestId || rpc.error || !rpc.result)
      throw new Error("MCP protocol error");
    return fields(rpc.result);
  }

  try {
    const handshake = await request("initialize", {
      protocolVersion: "2025-06-18",
      clientInfo: { name: "campus-express", version: "1.0.0" },
      capabilities: {},
    });
    const version = handshake.protocolVersion;
    if (version !== "2025-06-18" && version !== "2025-03-26")
      throw new Error("Unsupported MCP version");
    headers.set("MCP-Protocol-Version", version);
    await request("notifications/initialized", {}, true);
    let cursor: string | undefined;
    let advertised = false;
    const seen = new Set<string>();
    do {
      const page = await request("tools/list", cursor ? { cursor } : {});
      advertised =
        Array.isArray(page.tools) &&
        page.tools.some((t) => fields(t).name === "search_menu");
      if (advertised) break;
      cursor =
        typeof page.nextCursor === "string" ? page.nextCursor : undefined;
      if (cursor && seen.has(cursor)) break;
      if (cursor) seen.add(cursor);
    } while (cursor);
    if (!advertised) throw new Error("Menu search unavailable");

    const result = await request("tools/call", {
      name: "search_menu",
      arguments: { latitude, longitude, query },
    });
    if (result.isError) throw new Error("Menu search failed");
    let envelope = fields(result.structuredContent);
    if (!Object.keys(envelope).length && Array.isArray(result.content)) {
      const first = fields(result.content[0]);
      if (first.type === "text" && typeof first.text === "string")
        envelope = fields(JSON.parse(first.text));
    }
    if (envelope.success === false) throw new Error("Menu search failed");
    const payload = fields(envelope.data ?? envelope);
    if (!Array.isArray(payload.items))
      throw new Error("Unrecognized menu data");
    return payload.items.flatMap((value): DiscoveryItem[] => {
      const item = fields(value);
      if (typeof item.name !== "string" || !item.name.trim()) return [];
      const stock = item.inStock;
      return [
        {
          name: item.name,
          vendor:
            typeof item.restaurant_name === "string"
              ? item.restaurant_name
              : "",
          price:
            typeof item.price === "number" &&
            Number.isFinite(item.price) &&
            item.price >= 0
              ? item.price
              : null,
          available:
            stock === 1 || stock === true
              ? true
              : stock === 0 || stock === false
                ? false
                : null,
        },
      ];
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverSwiggy(
  env: SwiggyEnvironment,
  query: string,
  localItems: readonly DiscoveryItem[],
): Promise<DiscoveryResult> {
  const term = query.trim().slice(0, 120);
  const words = term.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  function campus(message: string): DiscoveryResult {
    const items = localItems.filter((item) => {
      const text = `${item.name} ${item.vendor}`.toLocaleLowerCase();
      return words.every((word) => text.includes(word));
    });
    return { source: "campus", message, items };
  }
  const latitude = coordinate(env.SWIGGY_LATITUDE, 90);
  const longitude = coordinate(env.SWIGGY_LONGITUDE, 180);
  const token = env.SWIGGY_ACCESS_TOKEN?.trim();
  if (!term || !token || latitude === null || longitude === null) {
    return campus("Showing the campus demo catalogue.");
  }
  try {
    const items = await liveMenu(token, latitude, longitude, term);
    return {
      source: "swiggy",
      message: "Live Swiggy Food results for the configured campus area.",
      items,
    };
  } catch {
    return campus(
      "Swiggy discovery is unavailable. Showing the campus demo catalogue.",
    );
  }
}
