export type LiveLocation = {
  batch: string;
  lat: number;
  lng: number;
  accuracy?: number;
  updatedAt: string;
  partner: string;
};

const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
const locations = new Map<string, LiveLocation>();
const encoder = new TextEncoder();

export function setLiveLocation(loc: LiveLocation) {
  locations.set(loc.batch, loc);
  broadcast("location", loc);
}

export function getLiveLocation(batch: string) {
  return locations.get(batch) || null;
}

export function broadcast(event: string, data: Record<string, unknown> = {}) {
  if (!clients.size) return;
  const payload = encoder.encode(
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
  );
  for (const ctrl of clients) {
    try {
      ctrl.enqueue(payload);
    } catch {
      clients.delete(ctrl);
    }
  }
}

export function subscribe() {
  let active: ReadableStreamDefaultController<Uint8Array> | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      active = ctrl;
      clients.add(ctrl);
      ctrl.enqueue(
        encoder.encode(
          `event: connected\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`,
        ),
      );
      timer = setInterval(() => {
        try {
          ctrl.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          clearInterval(timer);
          clients.delete(ctrl);
        }
      }, 25000);
    },
    cancel() {
      clearInterval(timer);
      if (active) clients.delete(active);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
