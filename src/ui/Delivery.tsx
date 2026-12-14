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
} from "lucide-react";
import { useCampus } from "./context";
import { api } from "./api";
import { Stat, Empty, Pill, Modal, niceDate } from "./common";
import type { Data } from "../shared";

export function Delivery() {
  const c = useCampus();
  const [tab, T] = useState<"ready" | "active" | "done">("ready"),
    [vendor, G] = useState(""),
    [slotFilter, SL] = useState(""),
    [verify, V] = useState<Data | null>(null),
    [code, K] = useState(""),
    [partner, P] = useState(""),
    [gateOrder, GO] = useState<Data | null>(null),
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

  async function sendLocation(
    id: string,
    lat: number,
    lng: number,
    accuracy?: number,
  ) {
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

  const batches: Data[] = c.overview.batches || [];
  const allOrders: Data[] = batches.flatMap((b) =>
    b.orders.map((o: Data) => ({ ...o, batchMeta: b })),
  );
  const readyOrders = allOrders.filter((o) => o.status === 2);
  const pickedUpOrders = allOrders.filter(
    (o) => o.status >= 3 && o.status < 7,
  );
  const kitchenOrders = allOrders.filter((o) => o.status < 2);
  const doneOrders = allOrders.filter((o) => o.status === 7);

  const list =
    tab === "ready"
      ? readyOrders
      : tab === "active"
        ? pickedUpOrders
        : doneOrders;
  const shown = list.filter(
    (o) =>
      (!vendor || o.vendor === vendor) &&
      (!slotFilter || o.slot_id === slotFilter),
  );
  const canteenNames = [...new Set(allOrders.map((o) => o.vendor))];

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
        <Stat label="Ready at canteens" value={readyOrders.length} />
        <Stat label="Picked up / delivering" value={pickedUpOrders.length} />
        <Stat label="Preparing at kitchens" value={kitchenOrders.length} />
        <Stat
          label="Canteens with pickups"
          value={new Set(readyOrders.map((o) => o.vendor)).size}
        />
        <Stat label="Delivered today" value={doneOrders.length} />
      </div>

      <div className="tabs">
        <button
          className={tab === "ready" ? "active" : ""}
          onClick={() => T("ready")}
        >
          Ready at canteens ({readyOrders.length})
        </button>
        <button
          className={tab === "active" ? "active" : ""}
          onClick={() => T("active")}
        >
          Picked up & delivering ({pickedUpOrders.length})
        </button>
        <button
          className={tab === "done" ? "active" : ""}
          onClick={() => T("done")}
        >
          Delivered ({doneOrders.length})
        </button>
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

      {!shown.length && (
        <Empty>
          {tab === "ready"
            ? kitchenOrders.length
              ? `No orders ready yet. ${kitchenOrders.length} order(s) are still being prepared at canteens.`
              : "No orders waiting for pickup at any canteen."
            : tab === "active"
              ? "No picked-up orders in transit."
              : "No completed deliveries yet."}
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
                {o.lines.reduce((n: number, l: Data) => n + l.qty, 0)} meals (
                {o.lines.map((l: Data) => l.qty + " × " + l.name).join(", ")})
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
                      <Check size={13} />
                    ) : (
                      <ScanLine size={13} />
                    )}{" "}
                    {p.code}
                  </span>
                ))}
              </div>
              <div className="actions">
                {o.status === 2 && (
                  <>
                    <button
                      className="btn primary small"
                      disabled={c.busy}
                      onClick={() => {
                        if (o.route === "gate") {
                          GO(o);
                          P("");
                        } else {
                          c.act(
                            "delivery/pickup",
                            { order: o.id },
                            `Order ${o.id} marked picked up from ${o.vendor}.`,
                          );
                        }
                      }}
                    >
                      <PackageCheck size={15} />
                      Order picked up
                    </button>
                    <button
                      className="btn outline small"
                      onClick={() => prompt(o, true)}
                    >
                      <ScanLine size={15} />
                      Verify packet QR
                    </button>
                  </>
                )}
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
                  <button
                    className="btn primary small"
                    onClick={() => prompt(o, false)}
                  >
                    <ScanLine size={15} />
                    Verify student code & deliver
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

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

      {verify && (
        <Modal
          title={
            verify.packet
              ? "Verify packet label"
              : "Verify student collection code"
          }
          close={() => V(null)}
        >
          <p>{verify.o.id}</p>
          <label>
            {verify.packet ? "Packet code" : "Student collection code"}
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
          {verify.packet && verify.o.route === "gate" && (
            <label>
              Outside partner reference
              <input
                value={partner}
                onChange={(e) => P(e.target.value)}
                placeholder="Partner name or gate reference"
              />
            </label>
          )}
          <button
            className="btn primary full"
            disabled={c.busy || !code.trim()}
            onClick={async () => {
              if (
                await c.act(
                  verify.packet ? "delivery/packet" : "delivery/handoff",
                  {
                    order: verify.o.id,
                    code,
                    fromPartner: partner,
                  },
                  verify.packet
                    ? "Packet verified."
                    : "Handover verified and completed.",
                )
              )
                V(null);
            }}
          >
            Confirm verification
          </button>
        </Modal>
      )}
    </div>
  );
}
