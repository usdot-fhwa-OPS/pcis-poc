import { useMemo } from "react";
import { DataTable } from "./data-table.tsx";
import { columns,CompletedColumn } from "./columns";
import { useActiveReservations } from "../reservation-cargo/active-reservations-context";

interface TerminalBookingsTableProps {
  data: any[];
  status: string;
  meta: any;
}

export function TerminalBookingsTable({ data, status, meta }: TerminalBookingsTableProps) {
  const ctx = useActiveReservations();
  // Ongoing leaves out units whose reservation has a Transportation Coordinator's change waiting: those are on the
  // Modification Requested tab until the TO answers, then come back here.
  const rows = useMemo(() => {
    if (status !== "Ongoing" || !ctx) return data;
    return withVisitSearchFields(data.filter((row) => !ctx.byUnit.get(row.cargoUnitID)?.active?.changeRequest), ctx);
  }, [data, status, ctx]);
  return (
    <DataTable columns={columns(status)} data={rows} meta={meta} />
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
