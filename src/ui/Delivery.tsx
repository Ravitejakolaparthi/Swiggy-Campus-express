import { useEffect, useRef, useState } from "react";
import {
  Bike,
  MapPin,
  PackageCheck,
  ScanLine,
  Store,
  Flag,
  Check,
  Clock3,
  Navigation,
  Camera,
  CameraOff,
  AlertTriangle,
} from "lucide-react";
import { useCampus } from "./context";
import { api } from "./api";
import { Stat, Empty, Pill, Modal, niceDate } from "./common";
import { campusDay, type Data } from "../shared";

function CameraQRScanner({
  onDetect,
  activeLabel,
}: {
  onDetect: (value: string) => void;
  activeLabel: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setOpen(false);
    setStatus("");
  }

  useEffect(() => () => stopCamera(), []);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    let timer: ReturnType<typeof setInterval> | undefined;

    async function start() {
      setError("");
      setStatus("Requesting camera permission…");
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          "Camera access is unavailable in this browser. Use manual code entry below.",
        );
        setOpen(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (!alive) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const Detector = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => {
              detect: (
                src: HTMLVideoElement,
              ) => Promise<Array<{ rawValue?: string }>>;
            };
          }
        ).BarcodeDetector;
        if (!Detector) {
          setStatus(
            "Camera preview active. Automatic QR decoding is unsupported in this browser—enter the code below.",
          );
          return;
        }
        const detector = new Detector({ formats: ["qr_code"] });
        setStatus(activeLabel);
        timer = setInterval(async () => {
          if (!alive || !videoRef.current || videoRef.current.readyState < 2)
            return;
          try {
            const codes = await detector.detect(videoRef.current);
            const raw = codes.find((c) => c.rawValue)?.rawValue?.trim();
            if (raw) {
              stopCamera();
              onDetect(raw);
            }
          } catch {}
        }, 350);
      } catch (e) {
        if (!alive) return;
        const msg =
          (e as Error)?.name === "NotAllowedError"
            ? "Camera permission denied. Allow camera access or use manual code entry below."
            : "Could not start camera. Use manual code entry below.";
        setError(msg);
        stopCamera();
      }
    }

    void start();
    return () => {
      alive = false;
      clearInterval(timer);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [open]);

  return (
    <div className="scanner-box">
      <div className="actions">
        {!open ? (
          <button
            type="button"
            className="btn outline small"
            onClick={() => setOpen(true)}
          >
            <Camera size={15} aria-hidden="true" /> Scan QR with camera
          </button>
        ) : (
          <button
            type="button"
            className="btn dark small"
            onClick={stopCamera}
          >
            <CameraOff size={15} aria-hidden="true" /> Close camera
          </button>
        )}
      </div>
      {open && (
        <div className="scanner-preview">
          <video ref={videoRef} playsInline muted />
          {status && <small>{status}</small>}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function Delivery() {
  const c = useCampus();
  const [tab, T] = useState<
      "ready" | "runs" | "picked" | "delivering" | "done" | "history" | "review"
    >("ready"),
    [vendor, G] = useState(""),
    [slotFilter, SL] = useState(""),
    [verify, V] = useState<Data | null>(null),
    [code, K] = useState(""),
    [partner, P] = useState(""),
    [gateOrder, GO] = useState<Data | null>(null),
    [sharing, S] = useState<string | null>(null),
    [delayBatch, DB] = useState<Data | null>(null),
    [delayReason, DR] = useState("Food preparation delayed"),
    [delayMinutes, DM] = useState(10),
    [delayNotes, DN] = useState(""),
    [unavailOrder, UO] = useState<Data | null>(null),
    [holdingLoc, HL] = useState("Main Gate Security Desk");
  const watchRef = useRef<number | null>(null);

  function stopShare(batchId?: string) {
    if (watchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current);
      watchRef.current = null;
    }
    const target = batchId || sharing;
    if (target) {
      api("delivery/location", { batch: target, status: "stopped" }).catch(
        () => {},
      );
    }
    S(null);
  }
  useEffect(() => () => stopShare(), []);

  async function sendLocation(
    id: string,
    payload: {
      status: "live" | "denied" | "unavailable" | "stopped";
      lat?: number;
      lng?: number;
      accuracy?: number;
      simulated?: boolean;
      reason?: string;
    },
  ) {
    try {
      await api("delivery/location", { batch: id, ...payload });
    } catch (e) {
      c.toast((e as Error).message);
      stopShare(id);
    }
  }

  function toggleShare(id: string) {
    if (sharing === id) {
      stopShare(id);
      c.toast("Location sharing stopped.");
      return;
    }
    stopShare();
    if (!navigator.geolocation) {
      void sendLocation(id, {
        status: "unavailable",
        reason: "Browser geolocation unsupported",
      });
      c.toast("Location temporarily unavailable in this browser.");
      return;
    }
    S(id);
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        void sendLocation(id, {
          status: "live",
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
      },
      (err) => {
        const denied = err?.code === 1;
        void sendLocation(id, {
          status: denied ? "denied" : "unavailable",
          reason: err?.message,
        });
        c.toast(
          denied
            ? "Location permission denied. Live GPS not shared."
            : "Location temporarily unavailable.",
        );
        if (watchRef.current !== null) {
          navigator.geolocation.clearWatch(watchRef.current);
          watchRef.current = null;
        }
        S(null);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
    );
  }

  const batches: Data[] = c.overview.batches || [];
  const allOrders: Data[] =
    c.overview.orders?.map((o: Data) => ({
      ...o,
      batchMeta: batches.find((b) => b.id === o.batch_id) || {
        id: o.batch_id,
        orders: [],
      },
    })) ||
    batches.flatMap((b) =>
      b.orders.map((o: Data) => ({ ...o, batchMeta: b })),
    );
  const stats = c.overview.stats || {};
  const todayStr = c.catalog.today || campusDay();
  const confirmedOrders = allOrders.filter(
    (o) => o.status === 0 && !o.overdue,
  );
  const preparingOrders = allOrders.filter(
    (o) => o.status === 1 && !o.overdue,
  );
  const readyOrders = allOrders.filter((o) => o.status === 2 && !o.overdue);
  const pickedUpOrders = allOrders.filter((o) => o.status === 3 && !o.overdue);
  const deliveringOrders = allOrders.filter(
    (o) => o.status >= 4 && o.status < 7 && !o.overdue,
  );
  const deliveredTodayOrders = allOrders.filter(
    (o) =>
      o.status === 7 &&
      (o.completedToday ?? campusDay(o.handover_at || o.updated_at) === todayStr),
  );
  const previousHistoryOrders = allOrders.filter(
    (o) =>
      o.status === 7 &&
      (o.historicalDelivery ??
        campusDay(o.handover_at || o.updated_at) < todayStr),
  );
  const needsReviewOrders = allOrders.filter((o) => o.overdue);

  const list =
    tab === "ready"
      ? readyOrders
      : tab === "picked"
        ? pickedUpOrders
        : tab === "delivering"
          ? deliveringOrders
          : tab === "done"
            ? deliveredTodayOrders
            : tab === "history"
              ? previousHistoryOrders
              : needsReviewOrders;
  const shown = list.filter(
    (o) =>
      (!vendor || o.vendor === vendor) &&
      (!slotFilter || o.slot_id === slotFilter),
  );
  const canteenNames = [...new Set(list.map((o) => o.vendor))];

  function prompt(o: Data, packet: boolean) {
    V({ o, packet });
    K("");
    P("");
  }

  return (
    <div className="portal">
      <div className="eyebrow">
        <Bike size={17} /> DELIVERY PARTNER
      </div>
      <h1>Canteen pickups & deliveries</h1>
      <p className="lead">
        Orders appear here as soon as a canteen marks them ready. Collect from
        the canteen, mark picked up, and hand over to the student.
      </p>
      <div className="stats">
        <Stat
          label="Orders ready at canteens"
          value={stats.ready ?? readyOrders.length}
        />
        <Stat
          label="Canteens waiting"
          value={
            stats.readyCanteens ??
            new Set(readyOrders.map((o) => o.vendor_id)).size
          }
        />
        <Stat
          label="Packets to collect"
          value={
            stats.packetsToCollect ??
            readyOrders.reduce(
              (n, o) =>
                n + o.packets.filter((pk: Data) => !pk.verified_at).length,
              0,
            )
          }
        />
        <Stat
          label="Packets collected"
          value={stats.packetsCollected ?? 0}
        />
        <Stat
          label="Active delivery runs"
          value={stats.activeRuns ?? batches.length}
        />
        <Stat
          label="Pending handovers"
          value={
            stats.pendingHandovers ??
            deliveringOrders.filter((o) => o.status === 6).length
          }
        />
        <Stat
          label="Delivered today"
          value={stats.deliveredToday ?? deliveredTodayOrders.length}
        />
        <Stat
          label="Delayed deliveries"
          value={stats.delayedDeliveries ?? 0}
        />
      </div>

      <div className="tabs">
        <button
          className={tab === "ready" ? "active" : ""}
          onClick={() => T("ready")}
        >
          Ready for pickup ({readyOrders.length})
        </button>
        <button
          className={tab === "runs" ? "active" : ""}
          onClick={() => T("runs")}
        >
          Building runs ({batches.filter((b) => b.orders.some((o: Data) => o.status >= 2 && o.status < 7)).length})
        </button>
        <button
          className={tab === "picked" ? "active" : ""}
          onClick={() => T("picked")}
        >
          Picked up ({pickedUpOrders.length})
        </button>
        <button
          className={tab === "delivering" ? "active" : ""}
          onClick={() => T("delivering")}
        >
          Delivering ({deliveringOrders.length})
        </button>
        <button
          className={tab === "done" ? "active" : ""}
          onClick={() => T("done")}
        >
          Delivered today ({deliveredTodayOrders.length})
        </button>
        <button
          className={tab === "history" ? "active" : ""}
          onClick={() => T("history")}
        >
          Previous history ({previousHistoryOrders.length})
        </button>
        {needsReviewOrders.length > 0 && (
          <button
            className={tab === "review" ? "active" : ""}
            onClick={() => T("review")}
          >
            Needs review ({needsReviewOrders.length})
          </button>
        )}
      </div>

      <div className="filter-panel compact">
        <label>
          Filter by time slot
          <select
            value={slotFilter}
            onChange={(e) => SL(e.target.value)}
          >
            <option value="">All time slots</option>
            {c.catalog.slots.map((s: Data) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Filter by canteen
          <select value={vendor} onChange={(e) => G(e.target.value)}>
            <option value="">All canteens</option>
            {canteenNames.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      </div>

      {tab === "runs" ? (
        <div className="panel">
          {!batches.filter((b) =>
            b.orders.some((o: Data) => o.status >= 2 && o.status < 7),
          ).length ? (
            <Empty>No active building delivery runs right now.</Empty>
          ) : (
            batches
              .filter((b) =>
                b.orders.some((o: Data) => o.status >= 2 && o.status < 7),
              )
              .map((b) => {
                const activeInBatch = b.orders.filter(
                  (x: Data) => x.status >= 0 && x.status < 7,
                );
                const minStatus = Math.min(
                  ...activeInBatch.map((x: Data) => x.status),
                );
                const together =
                  activeInBatch.length > 0 &&
                  activeInBatch.every((x: Data) => x.status === minStatus);
                return (
                  <article className="packet-row" key={b.id}>
                    <div className="between">
                      <div>
                        <span className="eyebrow">
                          <MapPin size={13} aria-hidden="true" /> {b.building} (
                          {b.point})
                        </span>
                        <h3>
                          {activeInBatch.length}{" "}
                          {activeInBatch.length === 1 ? "order" : "orders"} ·{" "}
                          {b.packets}{" "}
                          {b.packets === 1 ? "packet" : "packets"} ·{" "}
                          {b.canteens?.length || 1}{" "}
                          {(b.canteens?.length || 1) === 1
                            ? "canteen"
                            : "canteens"}
                        </h3>
                      </div>
                      <span className={"pill " + (b.delayed ? "red" : "green")}>
                        {b.delayed ? "Delayed" : `Due ${b.expectedDeliveryTime || b.slot}`}
                      </span>
                    </div>
                    <small>
                      {niceDate(b.date)} · {b.slot} · Verified {b.verified} of{" "}
                      {b.packets} packets
                    </small>
                    {b.canteens?.length > 0 && (
                      <div className="packet-codes">
                        {b.canteens.map((ct: Data) => (
                          <span key={ct.id}>
                            <Store size={12} aria-hidden="true" /> {ct.name}:{" "}
                            {ct.verifiedPackets}/{ct.totalPackets} pkts
                            {ct.remainingPickups > 0
                              ? ` (${ct.remainingPickups} ready)`
                              : ""}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="actions">
                      {minStatus >= 3 && minStatus < 6 && (
                        <button
                          type="button"
                          className={
                            "btn small " + (sharing === b.id ? "dark" : "outline")
                          }
                          onClick={() => toggleShare(b.id)}
                        >
                          <Navigation size={14} aria-hidden="true" />
                          {sharing === b.id ? "Stop live GPS" : "Share live GPS"}
                        </button>
                      )}
                      {together && minStatus >= 3 && minStatus < 6 && (
                        <button
                          className="btn primary small"
                          disabled={c.busy}
                          onClick={() =>
                            c.act(
                              "delivery/route",
                              { batch: b.id, from: minStatus },
                              minStatus === 3
                                ? "Marked on the way."
                                : minStatus === 4
                                  ? "Marked arrived at collection point."
                                  : "Students notified for collection.",
                            )
                          }
                        >
                          <Flag size={15} aria-hidden="true" />
                          {minStatus === 3
                            ? `Start delivery to ${b.building}`
                            : minStatus === 4
                              ? `Mark arrived at ${b.building}`
                              : `Notify ${b.building} students`}
                        </button>
                      )}
                      {minStatus < 3 && (
                        <button
                          type="button"
                          className="btn outline small"
                          onClick={() => T("ready")}
                        >
                          Verify canteen pickups ({activeInBatch.filter((x: Data) => x.status === 2).length} ready)
                        </button>
                      )}
                      {b.activeDelay ? (
                        <button
                          type="button"
                          className="btn outline small"
                          disabled={c.busy}
                          onClick={() =>
                            c.act(
                              "delivery/delay-resolve",
                              { batch: b.id },
                              "Active delay warning resolved.",
                            )
                          }
                        >
                          Resolve delay
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn outline small"
                          onClick={() => {
                            DB(b);
                            DR("Food preparation delayed");
                            DM(10);
                            DN("");
                          }}
                        >
                          <AlertTriangle size={14} aria-hidden="true" /> Report delay
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
          )}
        </div>
      ) : (
        <>
          {!shown.length && (
            <Empty>
              {list.length
                ? `No matching orders for the selected filters (${list.length} total in this tab).`
                : tab === "ready"
                  ? confirmedOrders.length + preparingOrders.length > 0
                    ? `No orders ready yet. ${confirmedOrders.length} confirmed and ${preparingOrders.length} preparing at canteens.`
                    : "No orders waiting for pickup at any canteen."
                  : tab === "picked"
                    ? "No picked-up orders awaiting departure."
                    : tab === "delivering"
                      ? "No orders currently out for delivery."
                      : tab === "done"
                        ? "No deliveries completed today yet."
                        : tab === "history"
                          ? "No previous delivery history."
                          : "No previous-day orders need review."}
            </Empty>
          )}

          <div className="panel">
        {shown.map((o) => {
          const b = o.batchMeta;
          const batchActive = b.orders.filter((x: Data) => x.status < 7);
          const together =
            batchActive.length > 0 &&
            batchActive.every((x: Data) => x.status === o.status);
          return (
            <article className="packet-row" key={o.id}>
              <div className="between">
                <div>
                  <span className="eyebrow">
                    <Store size={13} /> {o.vendor}
                  </span>{" "}
                  <b className="ref">{o.id}</b>
                </div>
                <Pill n={o.status} />
              </div>
              <p>
                {(() => {
                  const totalMeals = o.lines.reduce(
                    (n: number, l: Data) => n + l.qty,
                    0,
                  );
                  return `${totalMeals} ${totalMeals === 1 ? "meal" : "meals"}`;
                })()}{" "}
                ({o.lines.map((l: Data) => l.qty + " × " + l.name).join(", ")})
              </p>
              <small>
                <MapPin size={13} /> Deliver to: <strong>{o.building}</strong> (
                {o.point}) · {niceDate(o.service_date)} · {o.slot}
              </small>
              {o.note && <small>Handling note · {o.note}</small>}
              {o.route === "gate" && (
                <small>Main gate handover from outside partner</small>
              )}
                <div className="packet-codes">
                  {o.packets.map((p: Data) => (
                    <span key={p.code}>
                      {p.verified_at ? (
                        <Check size={13} aria-hidden="true" />
                      ) : (
                        <ScanLine size={13} aria-hidden="true" />
                      )}{" "}
                      {p.code}
                    </span>
                  ))}
                </div>
                {o.status === 2 && (
                  <small>
                    Expected packets = {o.packets.length} · Verified ={" "}
                    {o.packets.filter((p: Data) => p.verified_at).length} ·
                    Remaining ={" "}
                    {o.packets.filter((p: Data) => !p.verified_at).length}
                  </small>
                )}
                <div className="actions">
                  {o.status === 2 && (() => {
                    const remainingCount = o.packets.filter(
                      (p: Data) => !p.verified_at,
                    ).length;
                    return (
                      <>
                        <button
                          className="btn outline small"
                          onClick={() => prompt(o, true)}
                        >
                          <ScanLine size={15} aria-hidden="true" />
                          Verify packets ({o.packets.length - remainingCount}/
                          {o.packets.length})
                        </button>
                        <button
                          className="btn primary small"
                          disabled={c.busy || remainingCount > 0}
                          onClick={() => {
                            if (o.route === "gate") {
                              GO(o);
                              P("");
                            } else {
                              c.act(
                                "delivery/pickup",
                                {
                                  order: o.id,
                                  requirePacketVerification: true,
                                },
                                `Order ${o.id} marked picked up from ${o.vendor}.`,
                              );
                            }
                          }}
                        >
                          <PackageCheck size={15} aria-hidden="true" />
                          Confirm pickup
                        </button>
                        {remainingCount > 0 && (
                          <button
                            type="button"
                            className="text-btn"
                            disabled={c.busy}
                            onClick={() => {
                              if (o.route === "gate") {
                                GO(o);
                                P("");
                              } else {
                                c.act(
                                  "delivery/pickup",
                                  { order: o.id, manualFallback: true },
                                  `Manual fallback: all ${o.packets.length} packets verified & picked up for ${o.id}.`,
                                );
                              }
                            }}
                          >
                            Manual fallback pickup
                          </button>
                        )}
                      </>
                    );
                  })()}
                {o.status >= 3 && o.status < 6 && (
                  <>
                    <button
                      type="button"
                      className={
                        "btn small " + (sharing === b.id ? "dark" : "outline")
                      }
                      onClick={() => toggleShare(b.id)}
                    >
                      <Navigation size={14} />
                      {sharing === b.id ? "Stop live GPS" : "Share live GPS"}
                    </button>
                    {together ? (
                      <button
                        className="btn primary small"
                        disabled={c.busy}
                        onClick={() =>
                          c.act(
                            "delivery/route",
                            { batch: b.id, from: o.status },
                            o.status === 3
                              ? "Marked on the way."
                              : o.status === 4
                                ? "Marked arrived at collection point."
                                : "Students notified for collection.",
                          )
                        }
                      >
                        <Flag size={15} />
                        {o.status === 3
                          ? `Depart to ${o.building} (${o.slot})`
                          : o.status === 4
                            ? `Mark arrived at ${o.building}`
                            : `Notify ${o.building} students`}
                      </button>
                    ) : (
                      <small>
                        <Clock3 size={14} /> Waiting for other orders in{" "}
                        {o.building} batch before departing.
                      </small>
                    )}
                  </>
                )}
                {o.status === 6 && (
                  <>
                    <button
                      className="btn primary small"
                      onClick={() => prompt(o, false)}
                    >
                      <ScanLine size={15} aria-hidden="true" />
                      Verify student code & deliver
                    </button>
                    <button
                      type="button"
                      className="btn outline small"
                      disabled={c.busy}
                      onClick={() =>
                        c.act(
                          "delivery/unavailable",
                          { order: o.id, action: "remind" },
                          `Reminder sent to student for ${o.id}.`,
                        )
                      }
                    >
                      Send reminder
                    </button>
                    <button
                      type="button"
                      className="btn outline small"
                      onClick={() => {
                        UO(o);
                        HL("Main Gate Security Desk");
                      }}
                    >
                      Mark unavailable
                    </button>
                  </>
                )}
              </div>
              {o.uncollected?.status === "unavailable" && (
                <small className="danger">
                  Marked unavailable · Held at {o.uncollected.holding_location}
                </small>
              )}
            </article>
          );
        })}
          </div>
        </>
      )}

      {delayBatch && (
        <Modal
          title={`Report delivery delay · ${delayBatch.building}`}
          close={() => DB(null)}
        >
          <p>
            {delayBatch.slot} · Current ETA{" "}
            {delayBatch.expectedDeliveryTime || delayBatch.slot}
          </p>
          <label>
            Delay reason
            <select
              value={delayReason}
              onChange={(e) => DR(e.target.value)}
            >
              {[
                "Food preparation delayed",
                "Waiting for remaining packets",
                "Campus gate delay",
                "Heavy campus movement",
                "Technical issue",
                "Other",
              ].map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <label>
            Additional delay (minutes)
            <input
              type="number"
              min={1}
              max={120}
              value={delayMinutes}
              onChange={(e) => DM(Number(e.target.value) || 10)}
            />
          </label>
          <label>
            Notes (optional)
            <input
              value={delayNotes}
              onChange={(e) => DN(e.target.value)}
              placeholder="Optional note for students & staff"
            />
          </label>
          <button
            className="btn primary full"
            disabled={c.busy}
            onClick={async () => {
              if (
                await c.act(
                  "delivery/delay",
                  {
                    batch: delayBatch.id,
                    reason: delayReason,
                    delayMinutes,
                    notes: delayNotes,
                  },
                  "Delay reported and students notified.",
                )
              )
                DB(null);
            }}
          >
            Notify students & staff
          </button>
        </Modal>
      )}
      {unavailOrder && (
        <Modal
          title={`Student unavailable · ${unavailOrder.id}`}
          close={() => UO(null)}
        >
          <p>
            Other students in this run continue normally. Move this meal to an
            authorised holding location for late collection verification.
          </p>
          <label>
            Authorised holding location
            <select
              value={holdingLoc}
              onChange={(e) => HL(e.target.value)}
            >
              {[
                "Main Gate Security Desk",
                "Canteen Holding Counter",
                "Student Affairs Helpdesk",
              ].map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn primary full"
            disabled={c.busy}
            onClick={async () => {
              if (
                await c.act(
                  "delivery/unavailable",
                  {
                    order: unavailOrder.id,
                    action: "mark_unavailable",
                    holdingLocation: holdingLoc,
                  },
                  `Order ${unavailOrder.id} recorded at ${holdingLoc}.`,
                )
              )
                UO(null);
            }}
          >
            Record uncollected meal
          </button>
        </Modal>
      )}
      {gateOrder && (
        <Modal
          title="Confirm pickup from outside partner"
          close={() => GO(null)}
        >
          <p>
            {gateOrder.id} · {gateOrder.vendor}
          </p>
          <label>
            Outside partner reference
            <input
              value={partner}
              onChange={(e) => P(e.target.value)}
              placeholder="Partner name or gate reference"
            />
          </label>
          <button
            className="btn primary full"
            disabled={c.busy || partner.trim().length < 2}
            onClick={async () => {
              if (
                await c.act(
                  "delivery/pickup",
                  { order: gateOrder.id, fromPartner: partner },
                  `Order ${gateOrder.id} marked picked up.`,
                )
              )
                GO(null);
            }}
          >
            Confirm order picked up
          </button>
        </Modal>
      )}

      {verify && (() => {
        const liveOrder =
          allOrders.find((x) => x.id === verify.o.id) || verify.o;
        const totalPkts = liveOrder.packets?.length || 0;
        const verifiedPkts =
          liveOrder.packets?.filter((p: Data) => p.verified_at).length || 0;
        const remainingPkts = Math.max(0, totalPkts - verifiedPkts);
        const missingDishes = (liveOrder.lines || []).filter((l: Data) =>
          (liveOrder.packets || []).some(
            (pk: Data) => !pk.verified_at && pk.line_id === l.id,
          ),
        );
        return (
          <Modal
            title={
              verify.packet
                ? `Verify packets · ${liveOrder.id}`
                : `Verify student collection · ${liveOrder.id}`
            }
            close={() => V(null)}
          >
            <p>
              <strong>{liveOrder.vendor}</strong> → {liveOrder.building} (
              {liveOrder.point})
            </p>
            {verify.packet && (
              <div className="totals">
                <span>
                  Expected packets<b>{totalPkts}</b>
                </span>
                <span>
                  Verified packets<b>{verifiedPkts}</b>
                </span>
                <span className="grand">
                  Remaining packets<b>{remainingPkts}</b>
                </span>
              </div>
            )}
            {verify.packet && missingDishes.length > 0 && (
              <div className="notice">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>
                  Missing:{" "}
                  {missingDishes
                    .map((l: Data) => `${l.qty} × ${l.name}`)
                    .join(", ")}
                </span>
              </div>
            )}
            <CameraQRScanner
              activeLabel={
                verify.packet
                  ? "Camera active — point at packet QR label"
                  : "Camera active — point at student collection QR"
              }
              onDetect={(scanned) => {
                K(scanned);
              }}
            />
            <label>
              {verify.packet
                ? "Packet QR code (manual fallback)"
                : "Student collection code or QR value"}
              <input
                value={code}
                onChange={(e) => K(e.target.value)}
                placeholder={
                  verify.packet
                    ? "Scan or enter packet code"
                    : "Enter student code or QR value"
                }
              />
            </label>
            {verify.packet && liveOrder.route === "gate" && (
              <label>
                Outside partner reference
                <input
                  value={partner}
                  onChange={(e) => P(e.target.value)}
                  placeholder="Partner name or gate reference"
                />
              </label>
            )}
            <div className="sticky-action">
              <button
                className="btn primary full"
                disabled={c.busy || !code.trim()}
                onClick={async () => {
                  const okRes = await c.act(
                    verify.packet ? "delivery/packet" : "delivery/handoff",
                    {
                      order: liveOrder.id,
                      code,
                      fromPartner: partner,
                    },
                    verify.packet
                      ? "Packet verified."
                      : "Handover verified and completed.",
                  );
                  if (okRes) {
                    K("");
                    if (!verify.packet || remainingPkts <= 1) V(null);
                  }
                }}
              >
                Confirm verification
              </button>
            </div>
          </Modal>
        );
      })()}
    </div>
  );
}
