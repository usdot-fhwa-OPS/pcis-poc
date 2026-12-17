import { useCallback, useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { Badge } from "../ui/badge";
import { cn } from "../../lib/utils";
import { CargoUnitsDialog, CargoUnitsSummary } from "../reservation-cargo/cargo-units-dialog";
import { NameWithEmail } from "../reservation-cargo/name-with-email";
import { DateOverTime } from "../reservation-cargo/visit-cells";
import { formatDuration, formatReservationTime } from "../reservation-cargo/reservation-format";
import { ExportBooking, ExportCargoUnit, ExportDropOff } from "./export-booking-client";
import { exportUnitListRow } from "./export-booking-columns";
import { combineColumns, combineRows } from "./combined-table";

// Export drop-off reservations (Dec 2026): example data on the booking rows until X-3 lets Transportation
// Coordinators request them, so they're read-only: no Accept, Modify or Record Outcome yet. One row per drop-off.
// The row holds the drop-off's own units, not the whole booking, so the search box matches only those unit IDs.
export type DropOffRow = {
  key: string;
  terminalId: string;
  bookingNumber: string;
  bcoName: string | null;
  bcoEmail: string | null;
  confirmationCode: string;
  cargoUnitIDs: string[];
  units: ExportCargoUnit[];
  dropOff: ExportDropOff;
};

type Include = (d: ExportDropOff) => boolean;

const OPEN = (d: ExportDropOff) => d.status === "CONFIRMED" || d.status === "IN_PROGRESS";

// The Terminal Operator's tabs. A confirmed drop-off with a TC's change waiting is on Modification Requested, not
// Ongoing, until the TO answers (as for imports).
export const OPERATOR_STAGES = {
  requested: (d: ExportDropOff) => d.status === "REQUESTED",
  modification: (d: ExportDropOff) => OPEN(d) && Boolean(d.changeRequest),
  ongoing: (d: ExportDropOff) => OPEN(d) && !d.changeRequest,
  completed: (d: ExportDropOff) => d.status === "COMPLETED",
} satisfies Record<string, Include>;

// The BCO's and the TC's tabs: Ongoing is every open drop-off, requested ones included (as for imports).
export const PARTY_STAGES = {
  ongoing: (d: ExportDropOff) => d.status === "REQUESTED" || OPEN(d),
  completed: (d: ExportDropOff) => d.status === "COMPLETED",
} satisfies Record<string, Include>;

export function toDropOffRows(bookings: ExportBooking[], include: Include): DropOffRow[] {
  return bookings
    .flatMap((b) =>
      (b.dropOffs ?? []).filter(include).map((d) => {
        const ids = new Set(d.cargoUnitIDs);
        return {
          key: d.reservationId,
          terminalId: b.terminalId,
          bookingNumber: b.bookingNumber,
          bcoName: b.bcoName,
          bcoEmail: b.bcoEmail,
          confirmationCode: d.confirmationCode,
          cargoUnitIDs: d.cargoUnitIDs,
          units: b.cargoUnits.filter((u) => ids.has(u.cargoUnitID)),
          dropOff: d,
        };
      })
    )
    .sort((a, b) => String(a.dropOff.startAt).localeCompare(String(b.dropOff.startAt)));
}

// The drop-offs for one stage, from the caller's bookings.
export function useDropOffRows(bookings: ExportBooking[], include: Include) {
  return useMemo(() => toDropOffRows(bookings, include), [bookings, include]);
}

// ---- Status ---------------------------------------------------------------------------------------------------

const COLORS = {
  waiting: "bg-gray-50 hover:bg-gray-50/80 text-gray-700",
  pending: "bg-blue-50 hover:bg-blue-50/80 text-blue-700",
  progress: "bg-indigo-50 hover:bg-indigo-50/80 text-indigo-700",
  attention: "border-amber-200 bg-amber-100 text-amber-700 hover:bg-amber-100/80",
  done: "bg-green-50 hover:bg-green-50/80 text-green-600",
};

function statusOf(d: ExportDropOff): { label: string; color: string } {
  if (d.status === "COMPLETED") return { label: "Dropped Off", color: COLORS.done };
  if (d.status === "REQUESTED") return { label: "Pending Approval", color: COLORS.waiting };
  if (d.changeRequest) return { label: "Change Requested", color: COLORS.attention };
  if (d.status === "IN_PROGRESS") return { label: "In Progress", color: COLORS.progress };
  return { label: "Pending Drop Off", color: COLORS.pending };
}

export function DropOffStatusBadge({ dropOff }: { dropOff: ExportDropOff }) {
  const { label, color } = statusOf(dropOff);
  return (
    <div className="grid min-w-[150px] justify-items-center gap-2 text-center">
      <Badge className={cn("whitespace-normal rounded-full border-transparent", color)}>{label}</Badge>
      {dropOff.changeRequest && dropOff.status !== "COMPLETED" && (
        <span className="max-w-64 text-xs text-muted-foreground">Asked for {formatReservationTime(dropOff.changeRequest.startAt)}</span>
      )}
    </div>
  );
}

// ---- Columns --------------------------------------------------------------------------------------------------

const NONE = <span className="text-gray-400 font-semibold">&mdash;</span>;

// Every drop-off column, by id. Tables pick theirs with pickColumns; Home pairs them with the import columns.
export function dropOffColumns(onViewUnits: (key: string) => void): ColumnDef<DropOffRow>[] {
  return [
    { accessorKey: "bookingNumber", header: "Booking Number" },
    { accessorKey: "confirmationCode", header: "Confirmation Code" },
    {
      id: "cargoUnits",
      header: "Cargo Units",
      cell: ({ row }) => <CargoUnitsSummary ids={row.original.cargoUnitIDs} onView={() => onViewUnits(row.original.key)} />,
    },
    {
      id: "bco",
      header: "BCO",
      cell: ({ row }) => <NameWithEmail name={row.original.bcoName} email={row.original.bcoEmail} />,
    },
    {
      id: "transportationCoordinator",
      header: "Transportation Coordinator",
      cell: ({ row }) => <NameWithEmail name={row.original.dropOff.transopName} email={row.original.dropOff.transopEmail} />,
    },
    {
      id: "dateRequested",
      header: "Date Requested",
      cell: ({ row }) => <DateOverTime value={row.original.dropOff.startAt} />,
    },
    {
      id: "durationMins",
      header: "Est. Duration",
      cell: ({ row }) => (row.original.dropOff.durationMins ? formatDuration(row.original.dropOff.durationMins) : NONE),
    },
    {
      id: "originalStartAt",
      header: "Original Request Date",
      cell: ({ row }) => <DateOverTime value={row.original.dropOff.startAt} />,
    },
    {
      id: "modifiedStartAt",
      header: "Modified Request Date",
      cell: ({ row }) => <DateOverTime value={row.original.dropOff.changeRequest?.startAt} />,
    },
    {
      id: "note",
      header: "Note",
      cell: ({ row }) => <p className="max-w-[240px] whitespace-normal">{row.original.dropOff.changeRequest?.note || "—"}</p>,
    },
    {
      id: "status",
      header: () => <div className="text-center">Status</div>,
      cell: ({ row }) => <DropOffStatusBadge dropOff={row.original.dropOff} />,
    },
    {
      id: "dateDroppedOff",
      header: "Date Dropped Off",
      cell: ({ row }) => <DateOverTime value={row.original.dropOff.completedAt} />,
    },
  ];
}

const idOf = (c: ColumnDef<DropOffRow>) => c.id ?? (c as { accessorKey?: string }).accessorKey;

export function pickColumns(all: ColumnDef<DropOffRow>[], ids: string[]) {
  return ids.map((id) => all.find((c) => idOf(c) === id)).filter((c): c is ColumnDef<DropOffRow> => Boolean(c));
}

// The Export Reservations tables' columns, by tab and role.
export const DROP_OFF_TABLES = {
  requested: ["bookingNumber", "cargoUnits", "confirmationCode", "bco", "transportationCoordinator", "dateRequested", "durationMins"],
  modification: ["bookingNumber", "confirmationCode", "cargoUnits", "transportationCoordinator", "originalStartAt", "modifiedStartAt", "note"],
  operatorOngoing: ["bookingNumber", "confirmationCode", "cargoUnits", "bco", "transportationCoordinator", "dateRequested", "status"],
  operatorCompleted: ["bookingNumber", "confirmationCode", "cargoUnits", "bco", "transportationCoordinator", "dateRequested", "dateDroppedOff", "status"],
  bcoOngoing: ["bookingNumber", "confirmationCode", "cargoUnits", "transportationCoordinator", "dateRequested", "status"],
  bcoCompleted: ["bookingNumber", "confirmationCode", "cargoUnits", "transportationCoordinator", "dateRequested", "dateDroppedOff", "status"],
  tcOngoing: ["bookingNumber", "confirmationCode", "cargoUnits", "bco", "dateRequested", "status"],
  tcCompleted: ["bookingNumber", "confirmationCode", "cargoUnits", "bco", "dateRequested", "dateDroppedOff", "status"],
};

// ---- View all -------------------------------------------------------------------------------------------------

// "View all" for a drop-off row: keeps the row's key and reads the latest rows, so the list updates live.
export function useDropOffUnits(rows: DropOffRow[]) {
  const [key, setKey] = useState<string | null>(null);
  const row = key ? rows.find((r) => r.key === key) ?? null : null;
  const close = useCallback(() => setKey(null), []);
  const dialog = (
    <CargoUnitsDialog
      open={row !== null}
      title={`Cargo Units on ${row?.confirmationCode ?? ""}`}
      units={(row?.units ?? []).map(exportUnitListRow)}
      onClose={close}
    />
  );
  return { open: setKey, dialog };
}

// One Export Reservations table: the given columns over the given drop-offs, with View all.
export function useDropOffTable(rows: DropOffRow[], columnIds: string[]) {
  const units = useDropOffUnits(rows);
  const columns = useMemo(() => pickColumns(dropOffColumns(units.open), columnIds), [units.open, columnIds]);
  return { columns, dialog: units.dialog };
}

// ---- Home: imports and exports in one table -------------------------------------------------------------------

type WithExports<I> = {
  importColumns: ColumnDef<I>[];
  importRows: I[];
  // Leave out for an import-only table.
  exports?: DropOffRow[];
  // Import column id -> drop-off column id (null or missing: a dash on export rows).
  pairs: Record<string, string | null>;
  headers?: Record<string, string>;
  // The import row's date, to sort the two kinds together.
  importDate: (row: I) => string | null | undefined;
  newestFirst?: boolean;
};

const BL_OR_BOOKING = { billOfLading: "Bill of Lading / Booking" };

// An import table's columns and rows, with the drop-offs merged in when `exports` is given (Home).
export function useWithExports<I>({ importColumns, importRows, exports, pairs, headers, importDate, newestFirst = false }: WithExports<I>) {
  const units = useDropOffUnits(exports ?? []);
  const columns = useMemo(
    () =>
      exports
        ? (combineColumns(importColumns, dropOffColumns(units.open), pairs, { ...BL_OR_BOOKING, ...headers }) as ColumnDef<unknown>[])
        : (importColumns as ColumnDef<unknown>[]),
    // pairs and headers are constants at each call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [importColumns, exports !== undefined, units.open]
  );
  const rows = useMemo(
    () =>
      exports
        ? (combineRows(importRows, exports, { import: importDate, export: (r) => r.dropOff.startAt }, newestFirst) as unknown[])
        : (importRows as unknown[]),
    // importDate is a constant at each call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [importRows, exports, newestFirst]
  );
  return { columns, rows, dialog: exports ? units.dialog : null };
}
