export type LiveLocation = {
  batch: string;
  lat: number;
  lng: number;
  accuracy?: number;
  updatedAt: string;
  partner: string;
};

export type StreamRecipient = {
  userId: string;
  role: string;
  vendorId?: string | null;
};

export type EventScope = {
  studentId?: string;
  studentIds?: string[];
  vendorId?: string;
  partnerId?: string;
};

type Client = {
  ctrl: ReadableStreamDefaultController<Uint8Array>;
  recipient: StreamRecipient;
};

const clients = new Set<Client>();
const locations = new Map<string, LiveLocation>();
const encoder = new TextEncoder();

function matches(recipient: StreamRecipient, scope?: EventScope) {
  if (!scope) return true;
  if (recipient.role === "admin") return true;
  if (recipient.role === "student") {
    if (scope.studentId && recipient.userId === scope.studentId) return true;
    if (scope.studentIds && scope.studentIds.includes(recipient.userId))
      return true;
    return false;
  }
  if (recipient.role === "canteen")
    return Boolean(scope.vendorId && recipient.vendorId === scope.vendorId);
  if (recipient.role === "delivery")
    return Boolean(scope.partnerId && recipient.userId === scope.partnerId);
  return false;
}

export function setLiveLocation(loc: LiveLocation, scope?: EventScope) {
  locations.set(loc.batch, loc);
  broadcast("location", loc, scope);
}

export function getLiveLocation(batch: string) {
  return locations.get(batch) || null;
}

export function broadcast(
  event: string,
  data: Record<string, unknown> = {},
  scope?: EventScope,
) {
  if (!clients.size) return;
  const payload = encoder.encode(
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
  );
  for (const client of clients) {
    if (!matches(client.recipient, scope)) continue;
    try {
      client.ctrl.enqueue(payload);
    } catch {
      clients.delete(client);
    }
  }
}

export function emitOrderEvent(
  kind: string,
  data: {
    orderId?: string;
    batchId?: string;
    status?: number;
    paymentStatus?: string;
    eventTime: string;
  },
  scope?: EventScope,
) {
  broadcast("sync", { kind, ...data }, scope);
}

export function subscribe(recipient: StreamRecipient) {
  let active: Client | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      active = { ctrl, recipient };
      clients.add(active);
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
          if (active) clients.delete(active);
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
