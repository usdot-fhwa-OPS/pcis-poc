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
    return data.filter((row) => !ctx.byUnit.get(row.cargoUnitID)?.active?.changeRequest);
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
  return (
    <DataTable columns={CompletedColumn()} data={data} />
  )
}
