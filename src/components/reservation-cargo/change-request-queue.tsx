import { useCallback, useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { Check, XIcon } from "lucide-react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { DataTable } from "../terminal-bookings/data-table.tsx";
import { useActiveReservations } from "./active-reservations-context";
import { AcceptChangeDialog } from "./accept-change-dialog";
import { DenyChangeDialog } from "./deny-change-dialog";
import { ActiveReservation } from "./reservation-manager-client";
import { formatReservationTime } from "./reservation-format";
import { CargoUnitsDialog, CargoUnitsSummary } from "./cargo-units-dialog";
import { DropOffRow, useWithExports } from "../export_bookings/export-drop-offs";

type ChangeAction = { type: "accept" | "deny"; visit: ActiveReservation };

type ChangeRow = {
  visit: ActiveReservation;
  billOfLading: string;
  confirmationCode: string;
  cargoUnitID: string;
  transopName: string;
  transopEmail: string;
  originalStartAt: string;
  modifiedStartAt: string;
  overtimeAccepted: boolean;
  note: string;
};

function toRow(visit: ActiveReservation): ChangeRow {
  const change = visit.changeRequest!;
  return {
    visit,
    billOfLading: visit.billOfLading || "—",
    confirmationCode: visit.confirmationCode,
    cargoUnitID: visit.cargoUnitIDs.join(", "),
    transopName: change.requestedByName || visit.requestingUserName || "",
    transopEmail: visit.requestingUserEmail,
    originalStartAt: visit.startAt,
    modifiedStartAt: change.startAt,
    overtimeAccepted: change.overtimeAccepted,
    note: change.note || "",
  };
}

// I-7: reschedules and overtime requests Transportation Coordinators sent for their confirmed visits. Accept moves
// the visit to the new time with the gangs and units the TO assigns for it; Deny keeps the original booking. Reads
// the visits loaded by ActiveReservationsProvider. The dialogs live here, not in the rows, so the provider's
// once-a-minute reload can't close a dialog the TO is working in.
const EXPORT_PAIRS = {
  billOfLading: "bookingNumber",
  confirmationCode: "confirmationCode",
  cargoUnitID: "cargoUnits",
  transopName: "transportationCoordinator",
  originalStartAt: "originalStartAt",
  modifiedStartAt: "modifiedStartAt",
  note: "note",
};
const originalAt = (r: ChangeRow) => r.originalStartAt;

// `exports` (Home): export drop-offs with a change waiting too (read-only until X-3), with a Type column.
export function ChangeRequestQueue({ exports }: { exports?: DropOffRow[] } = {}) {
  const ctx = useActiveReservations();
  const [action, setAction] = useState<ChangeAction | null>(null);
  // "View all" keeps the visit's ID and reads the latest copy, so the list updates live.
  const [viewingId, setViewingId] = useState<string | null>(null);
  const items = ctx?.items;
  const refresh = ctx?.refresh;

  const rows = useMemo(() => (items ?? []).filter((v) => v.changeRequest).map(toRow), [items]);

  const closeAction = useCallback(() => setAction(null), []);
  const finishAction = useCallback(async () => {
    setAction(null);
    await refresh?.();
  }, [refresh]);

  const columns = useMemo<ColumnDef<ChangeRow>[]>(
    () => [
      { accessorKey: "billOfLading", header: "Bill of Lading" },
      { accessorKey: "confirmationCode", header: "Confirmation Code" },
      {
        accessorKey: "cargoUnitID",
        header: "Cargo Units",
        cell: ({ row }) => (
          <CargoUnitsSummary ids={row.original.visit.cargoUnitIDs} onView={() => setViewingId(row.original.visit.reservationId)} />
        ),
      },
      {
        accessorKey: "transopName",
        header: "Transportation Coordinator",
        cell: ({ row }) => (
          <div>
            <p>{row.original.transopName || "—"}</p>
            <p className="text-xs text-gray-500 break-all">{row.original.transopEmail}</p>
          </div>
        ),
      },
      {
        accessorKey: "originalStartAt",
        header: "Original Request Date",
        cell: ({ row }) => <span className="whitespace-nowrap">{formatReservationTime(row.original.originalStartAt)}</span>,
      },
      {
        accessorKey: "modifiedStartAt",
        header: "Modified Request Date",
        cell: ({ row }) => (
          <div className="grid gap-1">
            <span className="whitespace-nowrap">{formatReservationTime(row.original.modifiedStartAt)}</span>
            {row.original.overtimeAccepted && (
              <Badge className="w-fit rounded-full border-transparent bg-purple-50 text-purple-700 hover:bg-purple-50/80">
                Overtime accepted
              </Badge>
            )}
          </div>
        ),
      },
      {
        accessorKey: "note",
        header: "Note",
        cell: ({ row }) => <p className="max-w-[240px] whitespace-normal">{row.original.note || "—"}</p>,
      },
      {
        id: "actions",
        header: () => <div className="text-center">Actions</div>,
        cell: ({ row }) => {
          const visit = row.original.visit;
          return (
            <div className="flex gap-2 justify-center">
              <Button size="sm" className="bg-green-600 hover:bg-green-600/90" onClick={() => setAction({ type: "accept", visit })}>
                <Check className="inline-block h-4 w-4" />Accept
              </Button>
              <Button size="sm" variant="destructive" onClick={() => setAction({ type: "deny", visit })}>
                <XIcon className="inline-block h-4 w-4" />Deny
              </Button>
            </div>
          );
        },
      },
    ],
    []
  );

  const table = useWithExports({ importColumns: columns, importRows: rows, exports, pairs: EXPORT_PAIRS, importDate: originalAt });

  // The latest copy of the open dialog's visit, so live updates show while it's open.
  const latest = action ? (items ?? []).find((v) => v.reservationId === action.visit.reservationId) : undefined;
  // If someone else answered it meanwhile, keep the copy (saving then says it was already answered).
  const current = action ? (latest?.changeRequest ? latest : action.visit) : null;
  const terminalId = current?.terminalId ?? "";
  const viewing = viewingId ? (items ?? []).find((v) => v.reservationId === viewingId) ?? null : null;

  return (
    <>
      {!ctx?.loaded && <p className="mb-2 text-sm text-gray-500">Loading modification requests…</p>}
      <DataTable columns={table.columns} data={table.rows} />
      {table.dialog}

      <AcceptChangeDialog
        visit={action?.type === "accept" ? current : null}
        gangs={ctx?.gangs[terminalId] ?? []}
        equipmentUnits={ctx?.equipmentUnits[terminalId] ?? []}
        onClose={closeAction}
        onDone={finishAction}
      />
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
      <DenyChangeDialog visit={action?.type === "deny" ? current : null} onClose={closeAction} onDone={finishAction} />
    </>
  );
}
