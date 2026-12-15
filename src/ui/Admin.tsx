import { useState } from "react";
import {
  ChartNoAxesColumnIncreasing,
  Activity,
  Building2,
  TriangleAlert,
  Route,
} from "lucide-react";
import { useCampus } from "./context";
import { Stat, Modal, Pill, niceDate } from "./common";
import { paymentStatusLabel, rupees, type Data } from "../shared";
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
    [reason, R] = useState(""),
    [resolving, RV] = useState<Data | null>(null),
    [resAction, RA] = useState<"complete" | "cancel">("cancel"),
    [resReason, RR] = useState("");
  const buildings: Data[] = a.buildings || [],
    batches: Data[] = a.batches || [],
    unresolvedOrders: Data[] = a.unresolvedOrders || [];
  return (
    <div className="portal">
      <div className="eyebrow">
        <ChartNoAxesColumnIncreasing size={16} /> COLLEGE ADMINISTRATION
      </div>
      <h1>Campus operations</h1>
      <p className="lead">
        Aditya University · Today’s operations and historical service analytics.
      </p>
      <div className="stats">
        <Stat label="Today’s orders" value={a.today ?? 0} />
        <Stat label="Active orders" value={a.active ?? 0} />
        <Stat label="Completed orders" value={a.completed ?? 0} />
        <Stat label="Cancelled orders" value={a.cancelled ?? 0} />
        <Stat
          label="Active delivery batches"
          value={a.activeBatches ?? batches.length}
        />
        <Stat label="Delayed orders" value={a.delayed ?? 0} />
        <Stat label="Previous unresolved" value={a.unresolved ?? 0} />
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
              value={n == null ? "No data" : n + " " + u}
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
      <section className="panel">
        <h2>Previous unresolved orders (Needs review)</h2>
        {unresolvedOrders.map((o) => (
          <div className="ledger-line" key={o.id}>
            <div>
              <b className="ref">{o.id}</b> · <b>{o.vendor}</b>
              <small>
                {o.building} ({o.point}) · Service {niceDate(o.service_date)} ·{" "}
                {o.slot} · {rupees(o.total)} (
                {o.payment_method === "online" ? "Online" : "Campus Pass"} ·{" "}
                {paymentStatusLabel(o.payment_status)})
              </small>
            </div>
            <Pill n={o.status} />
            <button
              className="btn outline small"
              onClick={() => {
                RV(o);
                RA(o.status >= 3 ? "complete" : "cancel");
                RR("");
              }}
            >
              Resolve
            </button>
          </div>
        ))}
        {!unresolvedOrders.length && (
          <p>No previous-day unresolved orders.</p>
        )}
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
      {resolving && (
        <Modal
          title={`Resolve overdue order ${resolving.id}`}
          close={() => RV(null)}
        >
          <p>
            {resolving.vendor} · {niceDate(resolving.service_date)} ·{" "}
            {resolving.slot} · {rupees(resolving.total)} (
            {resolving.payment_method === "online" ? "Online" : "Campus Pass"} ·{" "}
            {paymentStatusLabel(resolving.payment_status)})
          </p>
          <label>
            Resolution action
            <select
              value={resAction}
              onChange={(e) =>
                RA(e.target.value === "complete" ? "complete" : "cancel")
              }
            >
              <option value="cancel">
                Cancel & refund (restores stock / processes refund)
              </option>
              <option value="complete">
                Mark completed (confirmed handoff)
              </option>
            </select>
          </label>
          <label>
            Recorded reason (minimum 5 characters)
            <textarea
              value={resReason}
              onChange={(e) => RR(e.target.value)}
              placeholder="Explain how this previous-day order was resolved..."
            />
          </label>
          <button
            className="btn primary"
            disabled={c.busy || resReason.trim().length < 5}
            onClick={async () => {
              if (
                await c.act(
                  "admin/resolve",
                  {
                    order: resolving.id,
                    action: resAction,
                    reason: resReason.trim(),
                  },
                  `Order ${resolving.id} resolved.`,
                )
              ) {
                RV(null);
                RR("");
              }
            }}
          >
            Confirm resolution
          </button>
        </Modal>
      )}
    </div>
  );
}
