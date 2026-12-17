import { useCallback, useEffect, useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { Check, Pencil, TriangleAlert, XIcon } from "lucide-react";
import { Button } from "../ui/button";
import { DataTable } from "../terminal-bookings/data-table.tsx";
import { AcceptReservationDialog } from "../reservations/approve-reservation";
import { DenyReservationDialog } from "./deny-reservation-dialog";
import { ModifyReservationDialog } from "./modify-reservation-dialog";
import { EquipmentUnitOption, GangOption, listReservationRequests, ReservationForReview } from "./reservation-manager-client";
import { cargoUnitsLabel, equipmentLabel, formatDuration, formatReservationTime } from "./reservation-format";
import { CargoUnitsDialog, CargoUnitsSummary } from "./cargo-units-dialog";
import { DropOffRow, useWithExports } from "../export_bookings/export-drop-offs";

type ReviewAction = { type: "accept" | "modify" | "deny"; reservation: ReservationForReview };

type ReviewRow = {
  reservation: ReservationForReview;
  billOfLading: string;
  confirmationCode: string;
  cargoUnitID: string;
  bcoName: string;
  bcoEmail: string;
  transopName: string;
  transopEmail: string;
  startAt: string;
  equipment: string;
  durationMins: number;
};

const unique = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => Boolean(v)))];

function toRow(reservation: ReservationForReview): ReviewRow {
  const first = reservation.moves[0];
  const described = reservation.describedUnits;
  const candidates = described?.candidates ?? [];
  const moveEmails = unique(reservation.moves.map((m) => m.bcoEmail));
  return {
    reservation,
    billOfLading:
      reservation.billOfLading ?? described?.billOfLading ?? (unique(reservation.moves.map((m) => m.billOfLading)).join(", ") || "—"),
    confirmationCode: reservation.confirmationCode,
    // The Bill of Lading has its own column, so a "Describe units" request just says how many.
    cargoUnitID: described
      ? `${described.quantity} unit${described.quantity === 1 ? "" : "s"} (not yet picked)`
      : cargoUnitsLabel(reservation),
    bcoName: unique([...reservation.moves.map((m) => m.bcoName), ...candidates.map((c) => c.bcoName)]).join(", "),
    // Unit records carry the BCO's email; a "Describe units" request has the emails saved on the reservation.
    bcoEmail: (moveEmails.length ? moveEmails : reservation.cargoOwnerEmails ?? []).join(", "),
    transopName: first?.transopName || reservation.requestingUserName || "",
    transopEmail: reservation.requestingUserEmail,
    startAt: reservation.startAt,
    equipment: equipmentLabel(reservation),
    durationMins: reservation.durationMins,
  };
}

type ReservationReviewQueueProps = {
  // Bump to reload, e.g. from the live cargo-update channel.
  refreshKey?: number;
  // Home: requested export drop-offs too (read-only until X-3), with a Type column.
  exports?: DropOffRow[];
};

const EXPORT_PAIRS = {
  billOfLading: "bookingNumber",
  cargoUnitID: "cargoUnits",
  confirmationCode: "confirmationCode",
  bcoName: "bco",
  transopName: "transportationCoordinator",
  startAt: "dateRequested",
  durationMins: "durationMins",
};
const requestedAt = (r: ReviewRow) => r.startAt;

// I-4: the Terminal Operator's queue of REQUESTED reservations for their terminals (from the new
// Reservations tables), with Accept, Modify and Deny. The dialogs live here rather than in the rows
// so a live refresh of the rows can't close a dialog the TO is working in.
export function ReservationReviewQueue({ refreshKey, exports }: ReservationReviewQueueProps) {
  const [reservations, setReservations] = useState<ReservationForReview[]>([]);
  const [gangsByTerminal, setGangsByTerminal] = useState<Record<string, GangOption[]>>({});
  const [unitsByTerminal, setUnitsByTerminal] = useState<Record<string, EquipmentUnitOption[]>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [action, setAction] = useState<ReviewAction | null>(null);
  // "View all" keeps the request's ID and reads the latest copy, so the list updates live.
  const [viewingId, setViewingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await listReservationRequests();
      setReservations(result.items);
      setGangsByTerminal(result.gangs);
      setUnitsByTerminal(result.equipmentUnits);
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const closeAction = useCallback(() => setAction(null), []);
  const finishAction = useCallback(async () => {
    setAction(null);
    await load();
  }, [load]);

  const columns = useMemo<ColumnDef<ReviewRow>[]>(
    () => [
      { accessorKey: "billOfLading", header: "Bill of Lading" },
      {
        accessorKey: "cargoUnitID",
        header: "Cargo Units",
        cell: ({ row }) => {
          const reservation = row.original.reservation;
          // A "Describe units" request names no units until the TO picks them.
          if (reservation.describedUnits) return <CargoUnitsSummary ids={[]} heading={row.original.cargoUnitID} />;
          return <CargoUnitsSummary ids={reservation.moves.map((m) => m.cargoUnitID)} onView={() => setViewingId(reservation.reservationId)} />;
        },
      },
      { accessorKey: "confirmationCode", header: "Confirmation Code" },
      {
        accessorKey: "bcoName",
        header: "BCO",
        cell: ({ row }) => (
          <div>
            <p>{row.original.bcoName || "—"}</p>
            <p className="text-xs text-gray-500 break-all">{row.original.bcoEmail}</p>
          </div>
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
        accessorKey: "startAt",
        header: "Requested Time",
        cell: ({ row }) => <span className="whitespace-nowrap">{formatReservationTime(row.original.startAt)}</span>,
      },
      { accessorKey: "equipment", header: "Equipment" },
      {
        accessorKey: "durationMins",
        header: "Est. Duration",
        cell: ({ row }) => formatDuration(row.original.durationMins),
      },
      {
        id: "actions",
        header: () => <div className="text-center">Review</div>,
        cell: ({ row }) => {
          const reservation = row.original.reservation;
          // A request whose units have moved on (the BCO unassigned one, say) can only be denied.
          const problems = reservation.unitProblems ?? [];
          const stale = problems.length > 0;
          return (
            <div className="min-w-[260px] grid gap-1.5">
              <div className="flex gap-2 justify-center">
                <Button size="sm" className="bg-green-600 hover:bg-green-600/90" disabled={stale} onClick={() => setAction({ type: "accept", reservation })}>
                  <Check className="inline-block h-4 w-4" />Accept
                </Button>
                <Button size="sm" variant="outline" disabled={stale} onClick={() => setAction({ type: "modify", reservation })}>
                  <Pencil className="inline-block h-4 w-4" />Modify
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setAction({ type: "deny", reservation })}>
                  <XIcon className="inline-block h-4 w-4" />Deny
                </Button>
              </div>
              {stale && (
                <p className="max-w-[260px] text-xs text-amber-700">
                  <TriangleAlert className="inline-block size-3.5 mr-1 align-[-2px]" />
                  {problems[0]}
                  {problems.length > 1 ? ` (+${problems.length - 1} more)` : ""} Deny only.
                </p>
              )}
            </div>
          );
        },
      },
    ],
    []
  );

  const rows = useMemo(() => reservations.map(toRow), [reservations]);
  const table = useWithExports({ importColumns: columns, importRows: rows, exports, pairs: EXPORT_PAIRS, importDate: requestedAt });
  // The open dialog shows the latest copy of its request, so live updates (a unit's status, an outage) show while
  // it's open. The form inside keeps its own inputs: the dialogs are keyed by reservation ID.
  const current = action ? reservations.find((r) => r.reservationId === action.reservation.reservationId) ?? action.reservation : null;
  const viewing = viewingId ? reservations.find((r) => r.reservationId === viewingId) ?? null : null;
  const actionGangs = current ? gangsByTerminal[current.terminalId] ?? [] : [];
  const actionUnits = current ? unitsByTerminal[current.terminalId] ?? [] : [];

  return (
    <>
      {error && <p className="mb-2 text-sm text-red-600">Couldn't load reservation requests: {error}</p>}
      {isLoading && <p className="mb-2 text-sm text-gray-500">Loading reservation requests…</p>}
      <DataTable columns={table.columns} data={table.rows} />
      {table.dialog}

      <AcceptReservationDialog
        reservation={action?.type === "accept" ? current : null}
        gangs={actionGangs}
        equipmentUnits={actionUnits}
        onClose={closeAction}
        onDone={finishAction}
      />
      <ModifyReservationDialog
        reservation={action?.type === "modify" ? current : null}
        gangs={actionGangs}
        equipmentUnits={actionUnits}
        onClose={closeAction}
        onDone={finishAction}
      />
      <CargoUnitsDialog
        open={viewing !== null}
        title={`Cargo Units on ${viewing?.confirmationCode ?? ""}`}
        units={(viewing?.moves ?? []).map((m) => ({
          cargoUnitID: m.cargoUnitID,
          containerStatus: m.containerStatus,
          holds: m.holds,
          yardBlock: m.yardBlock,
          weight: m.weight,
          weightUnit: m.weightUnit,
          hazmatClass: m.hazmatClass,
        }))}
        onClose={() => setViewingId(null)}
      />
      <DenyReservationDialog
        reservation={action?.type === "deny" ? current : null}
        onClose={closeAction}
        onDone={finishAction}
      />
    </>
  );
}
