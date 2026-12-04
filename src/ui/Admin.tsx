import { useState } from "react";
import {
  ChartNoAxesColumnIncreasing,
  Activity,
  Building2,
  TriangleAlert,
  Route,
} from "lucide-react";
import { useCampus } from "./context";
import { Stat, Modal } from "./common";
import type { Data } from "../shared";
function Bars({ values }: { values: Record<string, number> }) {
  const max = Math.max(1, ...Object.values(values));
  return (
    <div className="bars">
      {Object.entries(values).map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <div>
            <i style={{ width: (100 * v) / max + "%" }} />
          </div>
          <b>{v}</b>
        </div>
      ))}
      {!Object.keys(values).length && <small>No recorded demand.</small>}
    </div>
  );
}
export function Admin() {
  const c = useCampus(),
    a = c.overview;
  const [batch, B] = useState<Data | null>(null),
    [reason, R] = useState("");
  const buildings: Data[] = a.buildings || [],
    batches: Data[] = a.batches || [];
  return (
    <div className="portal">
      <div className="eyebrow">
        <ChartNoAxesColumnIncreasing size={16} /> COLLEGE ADMINISTRATION
      </div>
      <h1>Campus operations</h1>
      <p className="lead">
        Aditya University · Aggregate service activity across campus.
      </p>
      <div className="stats">
        <Stat label="Orders placed today" value={a.today} />
        <Stat label="Active orders" value={a.active} />
        <Stat label="Completed today" value={a.completed} />
        <Stat label="Active batches" value={batches.length} />
      </div>
      <div className="two-grid">
        <section className="panel">
          <div className="eyebrow">
            <Building2 size={15} /> BUILDING DEMAND
          </div>
          <h2>Orders by building</h2>
          <Bars
            values={Object.fromEntries(
              buildings.map((b) => [b.building, b.orders]),
            )}
          />
        </section>
        <section className="panel">
          <div className="eyebrow">
            <Activity size={15} /> LUNCH SLOTS
          </div>
          <h2>Demand by lunch slot</h2>
          <Bars values={a.slots || {}} />
          <small>Orders placed today, excluding cancellations</small>
        </section>
      </div>
      <section className="panel">
        <h2>Collection point monitoring</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {[
                  "Building & point",
                  "Active packets",
                  "Slot capacity",
                  "Peak slot load",
                  "Status",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {buildings.map((b) => (
                <tr key={b.id}>
                  <td>
                    <b>{b.building}</b>
                    <small>{b.name}</small>
                  </td>
                  <td>{b.assigned}</td>
                  <td>{b.capacity}</td>
                  <td>{Math.round((100 * b.peakLoad) / b.capacity)}%</td>
                  <td>
                    <span
                      className={
                        "pill " +
                        (b.peakLoad / b.capacity >= 0.8 ? "orange" : "green")
                      }
                    >
                      {b.peakLoad / b.capacity >= 0.8
                        ? "Congestion alert"
                        : "Normal"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="two-grid">
        <section className="panel">
          <h2>Historical demand</h2>
          <Bars
            values={
              Object.fromEntries(
                Object.entries(a.history || {})
                  .sort(([x], [y]) => x.localeCompare(y))
                  .slice(-7),
              ) as Record<string, number>
            }
          />
          <small>Orders by service date · includes seeded demo history</small>
        </section>
        <section className="panel">
          <h2>Peak ordering periods</h2>
          <Bars values={a.peakHours || {}} />
          <small>Today’s orders by hour, IST</small>
        </section>
      </div>
      <section className="panel">
        <h2>Active meals by building</h2>
        {buildings.map((b) => (
          <div key={b.id} className="ledger-line">
            <b>{b.building}</b>
            <span>
              {a.foodDemand
                ?.filter((d: Data) => d.building === b.building)
                .map((d: Data) => d.dish + " × " + d.quantity)
                .join(" · ") || "No active meals"}
            </span>
          </div>
        ))}
      </section>
      <section className="panel">
        <h2>Service performance</h2>
        <small>
          Calculated from recorded events, including simulated historical
          orders.
        </small>
        <div className="stats inner">
          {[
            ["Average prep", a.metrics?.prep, "min"],
            ["Average delivery", a.metrics?.delivery, "min"],
            ["On-time arrival", a.metrics?.ontime, "%"],
            ["Collection wait", a.metrics?.wait, "min"],
            ["Issue reports", a.issues, ""],
            ["Cancelled today", a.cancelled, ""],
          ].map(([label, n, u]) => (
            <Stat
              key={label}
              label={label}
              value={n == null ? "—" : n + " " + u}
            />
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>Route monitoring</h2>
        {batches.map((b) => (
          <div className="ledger-line" key={b.id}>
            <Route size={20} />
            <div>
              <b>{b.building}</b>
              <small>
                {b.date} · {b.slot}
              </small>
            </div>
            <span className={"pill " + (b.late ? "red" : "green")}>
              {b.late ? "Delayed" : "Scheduled"}
            </span>
            {b.verified > 0 && b.waiting > 0 && (
              <button
                className="btn outline small"
                onClick={() => {
                  B(b);
                  R("");
                }}
              >
                Authorize split
              </button>
            )}
          </div>
        ))}
        {!batches.length && <p>No active routes.</p>}
      </section>
      <p className="substats">
        {a.vendors
          ?.map((v: Data) => v.n + " " + v.kind.toLowerCase() + "s")
          .join(" · ")}
      </p>
      {batch && (
        <Modal title="Authorize route exception" close={() => B(null)}>
          <p>
            Move waiting orders to a recovery route so the verified packets can
            depart for {batch.building}.
          </p>
          <label>
            Reason
            <textarea value={reason} onChange={(e) => R(e.target.value)} />
          </label>
          <button
            className="btn primary"
            disabled={c.busy || reason.trim().length < 5}
            onClick={async () => {
              if (
                await c.act(
                  "admin/exception",
                  { batch: batch.id, reason },
                  "Recovery route created.",
                )
              )
                B(null);
            }}
          >
            Authorize recovery route
          </button>
        </Modal>
      )}
    </div>
  );
}
