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
    [resReason, RR] = useState(""),
    [canteenInspect, CI] = useState<Data | null>(null),
    [ticketEdit, TE] = useState<Data | null>(null),
    [tkStatus, TS] = useState("Under review"),
    [tkAssigned, TA] = useState(""),
    [tkResponse, TR] = useState(""),
    [tkResolution, TRN] = useState(""),
    [tkFilterCat, TFC] = useState(""),
    [tkFilterStatus, TFS] = useState(""),
    [showEmptyBuildings, SEB] = useState(false),
    [repKitchen, RK] = useState(""),
    [repBuilding, RB] = useState(""),
    [repSlot, RS] = useState(""),
    [repFrom, RF] = useState(""),
    [repTo, RT] = useState("");
  const buildings: Data[] = a.buildings || [],
    batches: Data[] = a.batches || [],
    unresolvedOrders: Data[] = a.unresolvedOrders || [],
    needsAttention: Data[] = a.needsAttention || [],
    canteenStats: Data[] = a.canteenStats || [],
    tickets: Data[] = a.tickets || [],
    adminOrders: Data[] = a.adminOrders || [];

  const filteredReportOrders = adminOrders.filter(
    (o) =>
      (!repKitchen || o.vendor === repKitchen) &&
      (!repBuilding || o.building === repBuilding) &&
      (!repSlot || o.slot === repSlot) &&
      (!repFrom || o.service_date >= repFrom) &&
      (!repTo || o.service_date <= repTo),
  );
  const reportCompleted = filteredReportOrders.filter((o) => o.status === 7).length;
  const reportCancelled = filteredReportOrders.filter((o) => o.status === -1).length;
  const reportRefunded = filteredReportOrders.filter(
    (o) => o.payment_status === "refunded" || o.payment_status === "refund_pending",
  ).length;
  const reportHistorical = filteredReportOrders.filter((o) => o.isHistorical).length;
  const filteredTickets = tickets.filter(
    (tk) =>
      (!tkFilterCat || tk.category === tkFilterCat) &&
      (!tkFilterStatus || tk.status === tkFilterStatus),
  );

  function downloadPrivacyCsv() {
    const headers = [
      "Service Date",
      "Slot",
      "Canteen",
      "Building",
      "Status",
      "Total (INR)",
      "Meals",
      "Payment Method",
      "Payment Status",
      "Dataset",
    ];
    const rows = filteredReportOrders.map((o) => [
      o.service_date,
      o.slot,
      o.vendor,
      o.building,
      o.status,
      o.total,
      o.qty,
      o.payment_method,
      o.payment_status,
      o.isHistorical ? "Historical demo" : "Current operations",
    ]);
    const csv = [headers, ...rows]
      .map((r) =>
        r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","),
      )
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "campus-operations-report.csv";
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="portal">
      <div className="eyebrow">
        <ChartNoAxesColumnIncreasing size={16} /> COLLEGE ADMINISTRATION
      </div>
      <h1>Campus operations</h1>
      <p className="lead">
        Aditya University · Live operations prioritised above historical analytics.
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
        <Stat label="Needs attention" value={needsAttention.length} />
      </div>

      <section className="panel">
        <div className="eyebrow">
          <TriangleAlert size={15} /> NEEDS ATTENTION ({needsAttention.length})
        </div>
        <h2>Operational issues requiring review</h2>
        {!needsAttention.length ? (
          <p>No active operational issues requiring attention right now.</p>
        ) : (
          needsAttention.map((item) => (
            <div className="ledger-line" key={item.key}>
              <div>
                <b>{item.issueType}</b> ·{" "}
                <span className="ref">{item.targetId}</span>
                <small>
                  {item.building} · {item.canteen} · Waiting {item.waitingMin}m ·
                  Owner: {item.responsible}
                </small>
                <small>Recommended: {item.recommendedAction}</small>
              </div>
              <span
                className={
                  "pill " +
                  (item.priority === "High"
                    ? "red"
                    : item.priority === "Medium"
                      ? "orange"
                      : "blue")
                }
              >
                {item.priority} · {item.resolutionStatus}
              </span>
            </div>
          ))
        )}
      </section>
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
        <div className="table-scroll desktop-table">
          <table>
            <thead>
              <tr>
                {[
                  "Building & point",
                  "Active packets",
                  "Permitted capacity",
                  "Remaining",
                  "Peak slot",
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
                  <td>{b.activePackets ?? b.assigned}</td>
                  <td>{b.capacity}</td>
                  <td>{b.remainingCapacity ?? Math.max(0, b.capacity - (b.peakLoad || 0))}</td>
                  <td>{b.expectedPeakSlot || "None"}</td>
                  <td>
                    <span
                      className={
                        "pill " +
                        (b.warningStatus === "Full"
                          ? "red"
                          : b.warningStatus === "Crowded" ||
                              b.peakLoad / b.capacity >= 0.8
                            ? "orange"
                            : "green")
                      }
                    >
                      {b.warningStatus ||
                        (b.peakLoad / b.capacity >= 0.8
                          ? "Crowded"
                          : "Normal")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mobile-cards">
          {buildings.map((b) => (
            <div className="mobile-card" key={b.id}>
              <div className="between">
                <div>
                  <b>{b.building}</b>
                  <small>{b.name}</small>
                </div>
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
              </div>
              <div className="mobile-card-meta">
                <span>
                  Active packets: <b>{b.assigned}</b>
                </span>
                <span>
                  Capacity: <b>{b.capacity}</b>
                </span>
                <span>
                  Peak load: <b>{Math.round((100 * b.peakLoad) / b.capacity)}%</b>
                </span>
              </div>
            </div>
          ))}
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
        <div className="between">
          <h2>Active meals by building</h2>
          <button
            type="button"
            className="text-btn"
            onClick={() => SEB(!showEmptyBuildings)}
          >
            {showEmptyBuildings ? "Hide empty buildings" : "Show empty buildings"}
          </button>
        </div>
        {buildings
          .filter(
            (b) =>
              showEmptyBuildings ||
              a.foodDemand?.some((d: Data) => d.building === b.building),
          )
          .map((b) => (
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
          Calculated from recorded event timestamps (sample sizes shown below).
        </small>
        <div className="stats inner">
          {[
            ["Average prep", a.metrics?.prep, "min", a.metrics?.prep_n],
            ["Average delivery", a.metrics?.delivery, "min", a.metrics?.delivery_n],
            ["On-time arrival", a.metrics?.ontime, "%", a.metrics?.ontime_n],
            ["Collection wait", a.metrics?.wait, "min", a.metrics?.wait_n],
            ["Issue reports", a.issues, "", null],
            ["Cancelled today", a.cancelled, "", null],
          ].map(([label, n, u, sample]) => (
            <Stat
              key={String(label)}
              label={
                sample !== null && sample !== undefined
                  ? `${label} (n=${sample})`
                  : String(label)
              }
              value={n == null ? "No data" : `${n} ${u}`.trim()}
            />
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>Route monitoring & recovery splitting</h2>
        {batches.map((b) => (
          <div className="ledger-line" key={b.id}>
            <Route size={20} />
            <div>
              <b>{b.building}</b>
              <small>
                {b.date} · {b.slot} · Verified packets: {b.verifiedPackets ?? b.verified} ·
                Pending packets: {b.pendingPackets ?? b.waiting} · Students:{" "}
                {b.affectedStudents ?? "—"}
              </small>
              {(b.readyCanteens?.length > 0 || b.delayedCanteens?.length > 0) && (
                <small>
                  Ready: {b.readyCanteens?.join(", ") || "None"} · Pending/Delayed:{" "}
                  {b.delayedCanteens?.join(", ") || "None"}
                </small>
              )}
              {b.proposedRecoveryRoute && (
                <small>Proposed recovery: {b.proposedRecoveryRoute}</small>
              )}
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
      {(a.activeDelays?.length > 0 || a.uncollectedOrders?.length > 0) && (
        <section className="panel">
          <h2>Delivery delays & uncollected meal exceptions</h2>
          {(a.activeDelays || []).map((d: Data) => (
            <div className="ledger-line" key={d.id}>
              <div>
                <b>
                  {d.building} · {d.slot}
                </b>
                <small>
                  {d.reason}
                  {d.notes ? ` — ${d.notes}` : ""}
                </small>
              </div>
              <span className={"pill " + (d.active ? "red" : "green")}>
                {d.active ? "Active delay" : "Resolved"}
              </span>
            </div>
          ))}
          {(a.uncollectedOrders || []).map((uo: Data) => (
            <div className="ledger-line" key={uo.order_id}>
              <div>
                <b className="ref">{uo.order_id}</b> · <b>{uo.vendor}</b>
                <small>
                  {uo.building} ({uo.point}) · Holding:{" "}
                  {uo.holding_location || "Collection point"} · Status:{" "}
                  {uo.status}
                </small>
              </div>
              {uo.status === "unavailable" && (
                <button
                  type="button"
                  className="btn outline small"
                  onClick={() =>
                    c.act(
                      "admin/resolve-uncollected",
                      {
                        order: uo.order_id,
                        action: "late_collect",
                        reason: "Late collection verified by administration",
                      },
                      `Late collection verified for ${uo.order_id}.`,
                    )
                  }
                >
                  Verify late collection
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {canteenStats.length > 0 && (
        <section className="panel">
          <h2>Canteen monitoring (All {canteenStats.length} canteens)</h2>
          {canteenStats.map((cs) => (
            <div className="ledger-line" key={cs.id}>
              <div>
                <b>{cs.name}</b> · <small style={{ display: "inline" }}>{cs.kind}</small>
                <small>
                  Orders: {cs.ordersReceived} · Preparing: {cs.preparingMeals} meals ·
                  Ready: {cs.readyPackets} pkts · Completed: {cs.completedOrders} ·
                  Cancelled: {cs.cancelledOrders} · Avg prep:{" "}
                  {cs.avgPrepMin == null ? "No data" : `${cs.avgPrepMin}m`} ·
                  Delayed: {cs.delayedOrders}
                </small>
              </div>
              <span
                className={
                  "pill " +
                  (cs.paused || cs.workloadStatus === "OVERLOADED"
                    ? "red"
                    : cs.workloadStatus === "BUSY"
                      ? "orange"
                      : "green")
                }
              >
                {cs.paused ? "PAUSED" : cs.workloadStatus}
              </span>
              <button
                type="button"
                className="btn outline small"
                onClick={() => CI(cs)}
              >
                Inspect
              </button>
            </div>
          ))}
        </section>
      )}
      <section className="panel">
        <h2>Student complaint management ({filteredTickets.length})</h2>
        <div className="filter-panel compact">
          <label>
            Category
            <select value={tkFilterCat} onChange={(e) => TFC(e.target.value)}>
              <option value="">All categories</option>
              {[
                "Late delivery",
                "Incorrect food",
                "Missing items",
                "Food quality",
                "Payment problem",
                "Refund problem",
                "Other",
              ].map((cat) => (
                <option key={cat}>{cat}</option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select value={tkFilterStatus} onChange={(e) => TFS(e.target.value)}>
              <option value="">All statuses</option>
              {["Submitted", "Under review", "Assigned", "Resolved", "Closed"].map(
                (st) => (
                  <option key={st}>{st}</option>
                ),
              )}
            </select>
          </label>
        </div>
        {!filteredTickets.length ? (
          <p>No complaints matching the selected filters.</p>
        ) : (
          filteredTickets.map((tk) => (
            <div className="ledger-line" key={tk.id}>
              <div>
                <b className="ref">{tk.order_id}</b> · <b>{tk.category || "Other"}</b> ·{" "}
                {tk.vendor} ({tk.building})
                <small>{tk.message}</small>
                {tk.assigned_to && <small>Assigned to: {tk.assigned_to}</small>}
                {tk.response && <small>Response: {tk.response}</small>}
              </div>
              <span
                className={
                  "pill " +
                  (tk.status === "Resolved" || tk.status === "Closed"
                    ? "green"
                    : tk.status === "Assigned" || tk.status === "Under review"
                      ? "blue"
                      : "orange")
                }
              >
                {tk.status || "Submitted"}
              </span>
              <button
                type="button"
                className="btn outline small"
                onClick={() => {
                  TE(tk);
                  TS(tk.status || "Under review");
                  TA(tk.assigned_to || "");
                  TR(tk.response || "");
                  TRN(tk.resolution_note || "");
                }}
              >
                Manage
              </button>
            </div>
          ))
        )}
      </section>
      <section className="panel">
        <div className="between">
          <div>
            <h2>Campus analytics & reports</h2>
            <small>
              Filtered across {filteredReportOrders.length} orders (
              {filteredReportOrders.length - reportHistorical} current ·{" "}
              {reportHistorical} historical demo)
            </small>
          </div>
          <button
            type="button"
            className="btn outline small"
            onClick={downloadPrivacyCsv}
          >
            Download CSV
          </button>
        </div>
        <div className="filter-panel compact">
          <label>
            Canteen
            <select value={repKitchen} onChange={(e) => RK(e.target.value)}>
              <option value="">All canteens</option>
              {canteenStats.map((cs) => (
                <option key={cs.id} value={cs.name}>
                  {cs.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Building
            <select value={repBuilding} onChange={(e) => RB(e.target.value)}>
              <option value="">All buildings</option>
              {buildings.map((b) => (
                <option key={b.id} value={b.building}>
                  {b.building}
                </option>
              ))}
            </select>
          </label>
          <label>
            Lunch slot
            <select value={repSlot} onChange={(e) => RS(e.target.value)}>
              <option value="">All slots</option>
              {[...new Set(adminOrders.map((o) => o.slot))].map((sl) => (
                <option key={sl} value={sl}>
                  {sl}
                </option>
              ))}
            </select>
          </label>
          <label>
            From date
            <input type="date" value={repFrom} onChange={(e) => RF(e.target.value)} />
          </label>
          <label>
            To date
            <input type="date" value={repTo} onChange={(e) => RT(e.target.value)} />
          </label>
        </div>
        <div className="stats inner">
          <Stat label="Filtered orders" value={filteredReportOrders.length} />
          <Stat label="Completed deliveries" value={reportCompleted} />
          <Stat label="Cancelled orders" value={reportCancelled} />
          <Stat label="Refunds (pending/done)" value={reportRefunded} />
          <Stat
            label="Complaint rate"
            value={
              filteredReportOrders.length
                ? `${Math.round((100 * tickets.length) / filteredReportOrders.length)}%`
                : "No data"
            }
          />
        </div>
        {(a.topDishes || []).length > 0 && (
          <small>
            Most ordered dishes:{" "}
            {(a.topDishes || [])
              .slice(0, 6)
              .map((d: Data) => `${d.dish} (${d.quantity})`)
              .join(" · ")}
          </small>
        )}
      </section>
      {(a.workloads || []).length > 0 && (
        <section className="panel">
          <h2>Live kitchen workloads (11 canteens)</h2>
          {(a.workloads || []).map((w: Data) => (
            <div className="ledger-line" key={w.vendorId}>
              <div>
                <b>{w.vendorName}</b>
                <small>{w.reason}</small>
              </div>
              <span
                className={
                  "pill " +
                  (w.paused || w.status === "OVERLOADED"
                    ? "red"
                    : w.status === "BUSY"
                      ? "orange"
                      : "green")
                }
              >
                {w.paused ? "PAUSED" : w.status}
              </span>
            </div>
          ))}
        </section>
      )}
      <p className="substats">
        {a.vendors
          ?.map(
            (v: Data) =>
              v.n + " " + v.kind.toLowerCase() + (v.n === 1 ? "" : "s"),
          )
          .join(" · ")}
      </p>
      {canteenInspect && (
        <Modal
          title={`${canteenInspect.name} · Performance`}
          close={() => CI(null)}
        >
          <div className="summary">
            <span>
              Availability
              <b>{canteenInspect.available ? "Available" : "Restricted"}</b>
            </span>
            <span>
              Workload<b>{canteenInspect.workloadStatus}</b>
            </span>
            <span>
              Orders received<b>{canteenInspect.ordersReceived}</b>
            </span>
            <span>
              Preparing meals<b>{canteenInspect.preparingMeals}</b>
            </span>
            <span>
              Ready packets<b>{canteenInspect.readyPackets}</b>
            </span>
            <span>
              Completed today<b>{canteenInspect.completedOrders}</b>
            </span>
            <span>
              Cancelled today<b>{canteenInspect.cancelledOrders}</b>
            </span>
            <span>
              Avg prep time
              <b>
                {canteenInspect.avgPrepMin == null
                  ? "No data"
                  : `${canteenInspect.avgPrepMin} min`}
              </b>
            </span>
          </div>
        </Modal>
      )}
      {ticketEdit && (
        <Modal
          title={`Manage complaint · ${ticketEdit.order_id}`}
          close={() => TE(null)}
        >
          <p>
            <strong>{ticketEdit.category || "Other"}</strong> · {ticketEdit.message}
          </p>
          <label>
            Status
            <select value={tkStatus} onChange={(e) => TS(e.target.value)}>
              {["Submitted", "Under review", "Assigned", "Resolved", "Closed"].map(
                (st) => (
                  <option key={st}>{st}</option>
                ),
              )}
            </select>
          </label>
          <label>
            Assign to
            <input
              value={tkAssigned}
              onChange={(e) => TA(e.target.value)}
              placeholder="e.g. Canteen Manager / Delivery Lead"
            />
          </label>
          <label>
            Response to student
            <textarea
              value={tkResponse}
              onChange={(e) => TR(e.target.value)}
              placeholder="Update or explanation for the student"
            />
          </label>
          <label>
            Resolution note
            <input
              value={tkResolution}
              onChange={(e) => TRN(e.target.value)}
              placeholder="Internal or final resolution summary"
            />
          </label>
          <button
            className="btn primary full"
            disabled={c.busy}
            onClick={async () => {
              if (
                await c.act(
                  "admin/ticket",
                  {
                    id: ticketEdit.id,
                    status: tkStatus,
                    assignedTo: tkAssigned,
                    response: tkResponse,
                    resolutionNote: tkResolution,
                  },
                  "Complaint updated.",
                )
              )
                TE(null);
            }}
          >
            Save complaint update
          </button>
        </Modal>
      )}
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
