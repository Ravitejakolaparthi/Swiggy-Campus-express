import { useEffect, useRef, useState } from "react";
import {
  Bike,
  MapPin,
  PackageCheck,
  ScanLine,
  Store,
  Flag,
  Route,
  Check,
  Clock3,
  Navigation,
} from "lucide-react";
import { api } from "./api";
import { useCampus } from "./context";
import { Stat, Empty, Pill, Modal, niceDate } from "./common";
import type { Data } from "../shared";
export function Delivery() {
  const c = useCampus();
  const [finished, F] = useState(false),
    [batchId, B] = useState<string | null>(null),
    [verify, V] = useState<Data | null>(null),
    [code, K] = useState(""),
    [partner, P] = useState(""),
    [vendor, G] = useState(""),
    [sharing, S] = useState<string | null>(null);
  const watchRef = useRef<number | null>(null);
  function stopShare() {
    if (watchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current);
      watchRef.current = null;
    }
    S(null);
  }
  useEffect(() => () => stopShare(), []);
  async function sendLocation(id: string, lat: number, lng: number, accuracy?: number) {
    try {
      await api("delivery/location", { batch: id, lat, lng, accuracy });
    } catch (e) {
      c.toast((e as Error).message);
      stopShare();
    }
  }
  function toggleShare(id: string) {
    if (sharing === id) {
      stopShare();
      c.toast("Live GPS sharing stopped.");
      return;
    }
    stopShare();
    if (!navigator.geolocation) {
      S(id);
      sendLocation(id, 17.0895, 82.0668);
      c.toast("Sharing campus GPS coordinates.");
      return;
    }
    S(id);
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        sendLocation(
          id,
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy,
        );
      },
      () => {
        sendLocation(id, 17.0895, 82.0668);
        c.toast("Browser GPS unavailable; sent campus coordinates.");
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
    );
  }
  const all: Data[] = c.overview.batches || [],
    active = all.filter((b) => b.orders.some((o: Data) => o.status < 7)),
    done = all.filter((b) => b.orders.every((o: Data) => o.status === 7));
  const list = finished ? done : active;
  const b = all.find((b) => b.id === batchId);
  const orders: Data[] = b?.orders || [];
  const pending = orders.filter((o) => o.status < 7);
  const state = pending[0]?.status;
  const together = pending.length && pending.every((o) => o.status === state);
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
      <h1>Scheduled lunch routes</h1>
      <p className="lead">
        Collect labelled packets, follow your building route and verify each
        student handover.
      </p>
      <div className="stats">
        <Stat label="Assigned batches" value={active.length} />
        <Stat
          label="Packets pending pickup"
          value={active.reduce((n, b) => n + b.packets - b.verified, 0)}
        />
        <Stat
          label="Vendors to visit"
          value={
            new Set(
              active.flatMap((b) =>
                b.orders
                  .filter((o: Data) => o.status < 3)
                  .map((o: Data) => o.vendor),
              ),
            ).size
          }
        />
        <Stat
          label="Building stops"
          value={new Set(active.map((b) => b.building)).size}
        />
        <Stat
          label="Completed handovers"
          value={all.reduce(
            (n, b) => n + b.orders.filter((o: Data) => o.status === 7).length,
            0,
          )}
        />
      </div>
      <div className="tabs">
        <button className={!finished ? "active" : ""} onClick={() => F(false)}>
          Pending routes
        </button>
        <button className={finished ? "active" : ""} onClick={() => F(true)}>
          Completed routes
        </button>
      </div>
      <div className="route-list">
        {list.map((b) => (
          <button
            className="route-card"
            key={b.id}
            onClick={() => {
              B(b.id);
              G("");
            }}
          >
            <div className="route-icon">
              <Route size={25} />
            </div>
            <div>
              <small>
                {niceDate(b.date)} · {b.slot}
              </small>
              <h3>{b.building}</h3>
              <span>
                <MapPin size={14} />
                {b.point}
              </span>
            </div>
            <div className="route-count">
              <strong>{b.packets}</strong>
              <small>packets</small>
            </div>
          </button>
        ))}
      </div>
      {!list.length && <Empty>No routes in this view.</Empty>}
      {b && (
        <Modal wide title={b.building + " route"} close={() => B(null)}>
          <p>
            {niceDate(b.date)} · {b.slot} · {b.point}
          </p>
          <div className="route-diagram">
            <Store />
            <span /> <Bike />
            <span />
            <MapPin />
          </div>
          <small>Simulated route · vendor collection to building pickup</small>
          <div className="notice">
            <PackageCheck size={18} />
            {b.verified} of {b.packets} packets verified
          </div>
          {pending.length > 0 && (
            <div className="between">
              <small>
                <Navigation size={14} />{" "}
                {b.live_location
                  ? `Live GPS: ${b.live_location.lat.toFixed(4)}, ${b.live_location.lng.toFixed(4)}`
                  : "Live GPS not shared yet"}
              </small>
              <button
                type="button"
                className={
                  "btn small " + (sharing === b.id ? "dark" : "outline")
                }
                onClick={() => toggleShare(b.id)}
              >
                {sharing === b.id ? "Stop live GPS" : "Share live GPS"}
              </button>
            </div>
          )}
          <p>
            {Object.entries(b.distribution)
              .map(([k, v]) => k + " × " + v)
              .join(" · ")}
          </p>
          {b.exception && <p>Authorized exception · {b.exception}</p>}
          <label>
            Vendor collection list
            <select value={vendor} onChange={(e) => G(e.target.value)}>
              <option value="">All vendors</option>
              {[...new Set(orders.map((o) => o.vendor))].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          {orders
            .filter((o) => !vendor || o.vendor === vendor)
            .map((o) => (
              <article className="packet-row" key={o.id}>
                <div className="between">
                  <b className="ref">{o.id}</b>
                  <Pill n={o.status} />
                </div>
                <p>
                  {o.vendor} ·{" "}
                  {o.lines.map((l: Data) => l.qty + " × " + l.name).join(", ")}
                </p>
                {o.status < 2 && (
                  <small>
                    {o.status === 0
                      ? "Waiting for kitchen to accept"
                      : "Kitchen is preparing this order in parallel"}
                  </small>
                )}
                {o.route === "gate" && (
                  <small>Main gate handover from outside partner</small>
                )}
                {o.route === "approved" && (
                  <small>Approved outside partner · direct campus access</small>
                )}
                <div className="packet-codes">
                  {o.packets.map((p: Data) => (
                    <span key={p.code}>
                      {p.verified_at ? (
                        <Check size={13} />
                      ) : (
                        <ScanLine size={13} />
                      )}{" "}
                      {p.code}
                    </span>
                  ))}
                </div>
                {o.status === 2 && (
                  <button
                    className="btn primary small"
                    onClick={() => prompt(o, true)}
                  >
                    <ScanLine size={15} />
                    Verify packet
                  </button>
                )}
                {o.status === 6 && (
                  <button
                    className="btn primary small"
                    onClick={() => prompt(o, false)}
                  >
                    <ScanLine size={15} />
                    Verify student code
                  </button>
                )}
              </article>
            ))}
          {pending.length > 0 && (
            <div className="sticky-action">
              {together && [3, 4, 5].includes(state) ? (
                <button
                  disabled={c.busy}
                  className="btn primary full"
                  onClick={() =>
                    c.act(
                      "delivery/route",
                      { batch: b.id, from: state },
                      "Route updated.",
                    )
                  }
                >
                  {state === 3
                    ? "Depart for " + b.building
                    : state === 4
                      ? "Mark batch arrived"
                      : "Notify students · Ready to collect"}
                </button>
              ) : (
                state < 4 && (
                  <div className="notice">
                    Departure opens after every required packet is verified.
                  </div>
                )
              )}
            </div>
          )}
        </Modal>
      )}
      {verify && (
        <Modal
          title={
            verify.packet ? "Verify a vendor packet" : "Verify student handover"
          }
          close={() => V(null)}
        >
          <p>
            {verify.o.id} · {verify.o.building}
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await c.act(
                  "delivery/" + (verify.packet ? "packet" : "handoff"),
                  { order: verify.o.id, code, fromPartner: partner },
                  verify.packet
                    ? "Packet verified."
                    : "Meal collected by student.",
                )
              )
                V(null);
            }}
          >
            <label>
              {verify.packet
                ? "Packet label code"
                : "Student QR value or collection code"}
              <input
                autoFocus
                value={code}
                onChange={(e) => K(e.target.value)}
                required
                placeholder="Scan with a reader or type the code"
              />
            </label>
            {verify.packet && verify.o.route === "gate" && (
              <label>
                Outside partner reference
                <input
                  required
                  value={partner}
                  onChange={(e) => P(e.target.value)}
                  placeholder="Partner reference at the main gate"
                />
              </label>
            )}
            <button className="btn primary full" disabled={c.busy}>
              Verify & confirm {verify.packet ? "pickup" : "collection"}
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
