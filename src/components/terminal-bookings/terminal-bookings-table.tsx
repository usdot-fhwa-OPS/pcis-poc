import { useMemo, useState } from "react";
import { DataTable, TerminalOperatorDataTableMeta } from "./data-table.tsx";
import { columns, completedReservationColumns, ongoingReservationColumns, OngoingReservationRow, OngoingUnitRow } from "./columns";
import { useActiveReservations } from "../reservation-cargo/active-reservations-context";
import { CargoUnitsDialog } from "../reservation-cargo/cargo-units-dialog";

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

function OngoingReservationsTable({ data, meta }: { data: OngoingUnitRow[]; meta?: TerminalOperatorDataTableMeta }) {
  const [viewingId, setViewingId] = useState<string | null>(null);
  const rows = useReservationRows(data, "active");
  const tableColumns = useMemo(() => ongoingReservationColumns(setViewingId), []);
  return (
    <>
      <DataTable columns={tableColumns} data={rows} meta={meta} />
      <VisitUnitsDialog reservationId={viewingId} onClose={() => setViewingId(null)} />
    </>
  );
}

interface TerminalBookingsTableProps {
  data: any[];
  status: string;
  meta: any;
}

export function TerminalBookingsTable({ data, status, meta }: TerminalBookingsTableProps) {
  if (status === "Ongoing") return <OngoingReservationsTable data={data} meta={meta} />;
  return (
    <DataTable columns={columns(status)} data={data} meta={meta} />
  )
}

export function TerminalBookingModification({ data, status, meta }: TerminalBookingsTableProps) {
  return (
    <DataTable columns={columns(status)} data={data} meta={meta} />
  )
}

export function TerminalBookingsCompleted({ data }: TerminalBookingsTableProps) {
  const [viewingId, setViewingId] = useState<string | null>(null);
  const rows = useReservationRows(data, "completed");
  const tableColumns = useMemo(() => completedReservationColumns(setViewingId), []);
  return (
    <>
      <DataTable columns={tableColumns} data={rows} />
      <VisitUnitsDialog reservationId={viewingId} onClose={() => setViewingId(null)} />
    </>
  );
}
