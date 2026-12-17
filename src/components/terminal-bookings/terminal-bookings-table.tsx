import { useMemo, useState } from "react";
import { DataTable, TerminalOperatorDataTableMeta } from "./data-table.tsx";
import { columns, completedReservationColumns, ongoingReservationColumns, OngoingReservationRow, OngoingUnitRow } from "./columns";
import { useActiveReservations } from "../reservation-cargo/active-reservations-context";
import { CargoUnitsDialog } from "../reservation-cargo/cargo-units-dialog";
import { DropOffRow, useWithExports } from "../export_bookings/export-drop-offs";

// Home: which export drop-off column goes under each import column (none, e.g. Record Outcome: a dash).
const ONGOING_PAIRS = {
  billOfLading: "bookingNumber",
  confirmationCode: "confirmationCode",
  cargoUnits: "cargoUnits",
  bco: "bco",
  transportationCoordinator: "transportationCoordinator",
  dateRequested: "dateRequested",
  status: "status",
};
const COMPLETED_PAIRS = { ...ONGOING_PAIRS, datePickedUp: "dateDroppedOff" };
const COMPLETED_HEADERS = { datePickedUp: "Date Picked Up / Dropped Off" };
const visitDate = (r: OngoingReservationRow) => r.visit?.startAt;

// TO Ongoing and Completed: one row per reservation, its units in the Cargo Units cell ("View all" lists them). The
// rows still start from the page's cargo-unit lists; units on the same visit are merged into its row. A unit with no
// visit here (e.g. while the visits load, or picked up before the reservation backend) keeps a row of its own. The
// row carries the visit, so the search box matches its Bill of Lading, confirmation code and every unit ID.
function useReservationRows(data: OngoingUnitRow[], stage: "active" | "completed") {
  const ctx = useActiveReservations();
  return useMemo(() => {
    const byVisit = new Map<string, OngoingReservationRow>();
    const out: OngoingReservationRow[] = [];
    for (const unit of data) {
      const visit = ctx?.byUnit.get(unit.cargoUnitID)?.[stage];
      // Reservations with a Transportation Coordinator's change waiting are left out of Ongoing: those are on the
      // Modification Requested tab until the TO answers, then come back here.
      if (visit?.changeRequest) continue;
      if (!visit) {
        out.push({ key: unit.cargoUnitID, unit, cargoUnitIDs: [unit.cargoUnitID] });
        continue;
      }
      if (!byVisit.has(visit.reservationId)) {
        const row = { key: visit.reservationId, unit, visit, cargoUnitIDs: visit.cargoUnitIDs };
        byVisit.set(visit.reservationId, row);
        out.push(row);
      }
    }
    return out;
  }, [data, ctx, stage]);
}

// "View all": keeps the reservation's ID and reads the latest copy, so the list updates live.
function VisitUnitsDialog({ reservationId, onClose }: { reservationId: string | null; onClose: () => void }) {
  const ctx = useActiveReservations();
  const viewing = reservationId ? ctx?.items.find((v) => v.reservationId === reservationId) ?? null : null;
  return (
    <CargoUnitsDialog
      open={viewing !== null}
      title={`Cargo Units on ${viewing?.confirmationCode ?? ""}`}
      units={
        viewing?.units
          ? viewing.units.map((u) => ({
              cargoUnitID: u.cargoUnitID,
              containerStatus: u.containerStatus,
              holds: u.holds,
              yardBlock: u.yardBlock,
              weight: u.weight,
              weightUnit: u.weightUnit,
              hazmatClass: u.hazmatClass,
            }))
          : (viewing?.cargoUnitIDs ?? []).map((cargoUnitID) => ({ cargoUnitID }))
      }
      onClose={onClose}
    />
  );
}

function OngoingReservationsTable({ data, meta, exports }: { data: OngoingUnitRow[]; meta?: TerminalOperatorDataTableMeta; exports?: DropOffRow[] }) {
  const [viewingId, setViewingId] = useState<string | null>(null);
  const rows = useReservationRows(data, "active");
  const tableColumns = useMemo(() => ongoingReservationColumns(setViewingId), []);
  const table = useWithExports({ importColumns: tableColumns, importRows: rows, exports, pairs: ONGOING_PAIRS, importDate: visitDate });
  return (
    <>
      <DataTable columns={table.columns} data={table.rows} meta={meta} />
      <VisitUnitsDialog reservationId={viewingId} onClose={() => setViewingId(null)} />
      {table.dialog}
    </>
  );
}

interface TerminalBookingsTableProps {
  data: any[];
  status: string;
  meta: any;
  // Home (Ongoing and Completed): export drop-offs too (read-only until X-3), with a Type column.
  exports?: DropOffRow[];
}

export function TerminalBookingsTable({ data, status, meta, exports }: TerminalBookingsTableProps) {
  if (status === "Ongoing") return <OngoingReservationsTable data={data} meta={meta} exports={exports} />;
  return (
    <DataTable columns={columns(status)} data={data} meta={meta} />
  )
}

export function TerminalBookingModification({ data, status, meta }: TerminalBookingsTableProps) {
  return (
    <DataTable columns={columns(status)} data={data} meta={meta} />
  )
}

export function TerminalBookingsCompleted({ data, exports }: TerminalBookingsTableProps) {
  const [viewingId, setViewingId] = useState<string | null>(null);
  const rows = useReservationRows(data, "completed");
  const tableColumns = useMemo(() => completedReservationColumns(setViewingId), []);
  const table = useWithExports({
    importColumns: tableColumns,
    importRows: rows,
    exports,
    pairs: COMPLETED_PAIRS,
    headers: COMPLETED_HEADERS,
    importDate: visitDate,
    newestFirst: true,
  });
  return (
    <>
      <DataTable columns={table.columns} data={table.rows} />
      <VisitUnitsDialog reservationId={viewingId} onClose={() => setViewingId(null)} />
      {table.dialog}
    </>
  );
}
