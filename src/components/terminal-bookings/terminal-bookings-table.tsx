import { useMemo, useState } from "react";
import { DataTable, TerminalOperatorDataTableMeta } from "./data-table.tsx";
import { columns, CompletedColumn, ongoingReservationColumns, OngoingReservationRow, OngoingUnitRow } from "./columns";
import { useActiveReservations } from "../reservation-cargo/active-reservations-context";
import { CargoUnitsDialog } from "../reservation-cargo/cargo-units-dialog";

// TO Ongoing: one row per reservation, its units in the Cargo Units cell ("View all" lists them). The rows still
// start from the page's cargo-unit list; units on the same visit are merged into its row. A unit with no visit here
// (e.g. while the visits load) keeps a row of its own. Reservations with a Transportation Coordinator's change
// waiting are left out: those are on the Modification Requested tab until the TO answers, then come back here.
function OngoingReservationsTable({ data, meta }: { data: OngoingUnitRow[]; meta?: TerminalOperatorDataTableMeta }) {
  const ctx = useActiveReservations();
  // "View all" keeps the reservation's ID and reads the latest copy, so the list updates live.
  const [viewingId, setViewingId] = useState<string | null>(null);

  const rows = useMemo(() => {
    const byVisit = new Map<string, OngoingReservationRow>();
    const out: OngoingReservationRow[] = [];
    for (const unit of data) {
      const visit = ctx?.byUnit.get(unit.cargoUnitID)?.active;
      if (visit?.changeRequest) continue;
      if (!visit) {
        out.push({ key: unit.cargoUnitID, unit, cargoUnitIDs: [unit.cargoUnitID] });
        continue;
      }
      let row = byVisit.get(visit.reservationId);
      if (!row) {
        row = { key: visit.reservationId, unit, visit, cargoUnitIDs: visit.cargoUnitIDs };
        byVisit.set(visit.reservationId, row);
        out.push(row);
      }
    }
    return out;
  }, [data, ctx]);

  const tableColumns = useMemo(() => ongoingReservationColumns(setViewingId), []);
  const viewing = viewingId ? ctx?.items.find((v) => v.reservationId === viewingId) ?? null : null;

  return (
    <>
      <DataTable columns={tableColumns} data={rows} meta={meta} />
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
        onClose={() => setViewingId(null)}
      />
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

export function TerminalBookingsCompleted({ data}: TerminalBookingsTableProps) {
  const ctx = useActiveReservations();
  const rows = useMemo(() => (ctx ? withVisitSearchFields(data, ctx) : data), [data, ctx]);
  return (
    <DataTable columns={CompletedColumn()} data={rows} />
  )
}

// The unit rows come from the old cargo lists, without the Bill of Lading or confirmation code (the cells read them
// from the unit's visit). Copy them onto each row so the search box finds them.
function withVisitSearchFields<T extends { cargoUnitID: string }>(data: T[], ctx: NonNullable<ReturnType<typeof useActiveReservations>>) {
  return data.map((row) => {
    const { active, completed } = ctx.byUnit.get(row.cargoUnitID) ?? {};
    const visit = active ?? completed;
    return visit ? { ...row, searchBillOfLading: visit.billOfLading, searchConfirmationCode: visit.confirmationCode } : row;
  });
}
