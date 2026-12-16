import { useCallback, useEffect, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { Badge } from "../ui/badge";
import { cn } from "../../lib/utils";
import { BADGE_SHAPE, CARGO_STATUS_COLORS, HOLD_COLORS } from "../cargo/cargo-badge-styles";
import { holdLabel, toCargoStatus } from "../cargo/cargo-availability";
import { CargoStatusBadge } from "./cargo-status-badge";
import { BillOfLading, BlUnit, BlUnitReservation, listBillsOfLading, unitStage } from "./bill-of-lading-client";
import { NameWithEmail } from "../reservation-cargo/name-with-email";
import { CargoUnitsDialog, CargoUnitsSummary } from "../reservation-cargo/cargo-units-dialog";
import { DateOverTime, VisitPickedUpCell } from "../reservation-cargo/visit-cells";
import { ReservationStatusBadge } from "../reservations/reservation-status";

// Shared by the BCO's and the Transportation Coordinator's tables (Bills of Lading from the reservation backend).

const POLL_MS = 60_000;

export const TAB_CLASS =
  "data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none";
export const TABS_LIST_CLASS =
  "flex flex-wrap items-stretch justify-normal gap-x-6 gap-y-2 w-full h-auto min-h-[1.875rem] sm:h-[1.875rem] mb-4 p-0 bg-transparent border-b border-gray-200";

// Upcoming: one row per Bill of Lading that still has units to reserve.
export type BlRow = { bl: BillOfLading; billOfLading: string; units: BlUnit[]; reservedCount: number };
// One cargo unit on a reservation, with its Bill of Lading and BCO (grouped into ReservationRow below).
export type UnitRow = BlUnit & { billOfLading: string; bcoName: string | null; bcoEmail: string | null };

// The caller's Bills of Lading, reloaded every minute and when refreshKey changes.
export function useBillsOfLading(refreshKey?: number) {
  const [bills, setBills] = useState<BillOfLading[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      setBills(await listBillsOfLading());
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, refreshKey]);

  return { bills, loaded, error, reload: load };
}

// A stable key for a BL row: its number, or its one unit when it has none.
export const blKey = (bl: BillOfLading) => bl.billOfLading ?? `#${bl.units[0]?.cargoUnitID ?? ""}`;

// The dialogs keep a key, not a copy, and read the BL from the latest list, so live updates show while they're open.
export function useOpenBl(bills: BillOfLading[]) {
  const [key, setKey] = useState<string | null>(null);
  const bl = key ? bills.find((b) => blKey(b) === key) ?? null : null;
  const open = useCallback((b: BillOfLading) => setKey(blKey(b)), []);
  const close = useCallback(() => setKey(null), []);
  return { bl, open, close };
}

export function toBlRows(bills: BillOfLading[], include: (bl: BillOfLading) => boolean = () => true): BlRow[] {
  return bills
    .filter(include)
    .map((bl) => {
      const open = bl.units.filter((u) => unitStage(u) === "upcoming");
      return { bl, billOfLading: bl.billOfLading ?? "", units: open, reservedCount: bl.units.length - open.length };
    })
    .filter((row) => row.units.length > 0);
}

function toUnitRows(bills: BillOfLading[], stage: "ongoing" | "completed"): UnitRow[] {
  return bills.flatMap((bl) =>
    bl.units
      .filter((u) => unitStage(u) === stage)
      .map((u) => ({ ...u, billOfLading: bl.billOfLading ?? "—", bcoName: bl.bcoName, bcoEmail: bl.bcoEmail }))
  );
}

function countBy(values: string[]) {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()];
}

export const blIdColumn: ColumnDef<BlRow> = {
  accessorKey: "billOfLading",
  header: "Bill of Lading",
  cell: ({ row }) => row.original.bl.billOfLading ?? <span className="text-gray-400 font-semibold">&mdash;</span>,
};

export const blBcoColumn: ColumnDef<BlRow> = {
  id: "bco",
  header: "BCO",
  cell: ({ row }) => <NameWithEmail name={row.original.bl.bcoName} email={row.original.bl.bcoEmail} />,
};

// Cargo Units, Terminal, Cargo Status, Holds and Est. Arrival for a Bill of Lading row, as counts so a BL with 50+
// units stays one line high; "View all" opens the full list.
export function blSummaryColumns(onView: (bl: BillOfLading) => void): ColumnDef<BlRow>[] {
  return [
    {
      id: "cargoUnits",
      header: "Cargo Units",
      cell: ({ row }) => {
        const { units, reservedCount, bl } = row.original;
        return (
          <CargoUnitsSummary
            ids={units.map((u) => u.cargoUnitID)}
            heading={`${units.length} unit${units.length === 1 ? "" : "s"} to reserve`}
            note={reservedCount > 0 ? `${reservedCount} more on a reservation` : undefined}
            total={bl.units.length}
            onView={() => onView(bl)}
          />
        );
      },
    },
    {
      id: "terminal",
      header: "Terminal",
      cell: ({ row }) => row.original.bl.terminals.map((t) => t.name).join(", ") || "—",
    },
    {
      id: "cargoStatus",
      header: "Cargo Status",
      // One badge per status with how many units have it, e.g. "Released 40", "On-Ship 12".
      cell: ({ row }) => {
        const counts = countBy(row.original.units.map((u) => toCargoStatus(u.containerStatus)));
        if (counts.length === 1) return <CargoStatusBadge status={counts[0][0]} />;
        return (
          <div className="flex flex-wrap gap-2 max-w-[220px]">
            {counts.map(([status, n]) => (
              <Badge key={status} className={cn(BADGE_SHAPE, CARGO_STATUS_COLORS[toCargoStatus(status)])}>
                {status} {n}
              </Badge>
            ))}
          </div>
        );
      },
    },
    {
      id: "holds",
      header: "Holds",
      // "Cleared", or each hold with how many units have it, e.g. "Customs 3".
      cell: ({ row }) => {
        const counts = countBy(row.original.units.flatMap((u) => u.holds));
        if (counts.length === 0) return <Badge className={cn(BADGE_SHAPE, HOLD_COLORS.cleared)}>Cleared</Badge>;
        return (
          <div className="flex flex-wrap gap-2 max-w-[200px]">
            {counts.map(([hold, n]) => (
              <Badge key={hold} className={cn(BADGE_SHAPE, HOLD_COLORS.active)}>
                {holdLabel(hold)} {n}
              </Badge>
            ))}
          </div>
        );
      },
    },
    {
      id: "arrival",
      header: "Est. Arrival",
      cell: ({ row }) => <span className="whitespace-nowrap">{row.original.bl.arrivalDate ?? "—"}</span>,
    },
  ];
}

// The unit fields the visit cells read (the unit's old status fields are their fallback).
export const asVisitUnit = (u: UnitRow) => ({
  cargoUnitID: u.cargoUnitID,
  reservationDate: u.reservationDate ?? undefined,
  reservationTime: u.reservationTime ?? undefined,
  reservationStatus: u.reservationStatus ?? undefined,
});

// Ongoing and Completed: one row per reservation, its units in the Cargo Units cell. `first` is one of its units:
// the status, Modify and Date Picked Up cells look the visit up through it. A unit picked up before the reservation
// backend (no reservation) keeps a row of its own. The search box matches the Bill of Lading, the confirmation code
// and every unit ID, since they're all in the row's data.
export type ReservationRow = {
  key: string;
  billOfLading: string;
  confirmationCode: string;
  reservation: BlUnitReservation | null;
  units: UnitRow[];
  cargoUnitIDs: string[];
  first: UnitRow;
};

export function toReservationRows(bills: BillOfLading[], stage: "ongoing" | "completed"): ReservationRow[] {
  const byKey = new Map<string, ReservationRow>();
  for (const unit of toUnitRows(bills, stage)) {
    const key = unit.reservation?.reservationId ?? `unit:${unit.cargoUnitID}`;
    const row = byKey.get(key);
    if (row) {
      row.units.push(unit);
      row.cargoUnitIDs.push(unit.cargoUnitID);
      continue;
    }
    byKey.set(key, {
      key,
      billOfLading: unit.billOfLading,
      confirmationCode: unit.reservation?.confirmationCode ?? "—",
      reservation: unit.reservation,
      units: [unit],
      cargoUnitIDs: [unit.cargoUnitID],
      first: unit,
    });
  }
  return [...byKey.values()];
}

// "View all" for a reservation row: keeps the row's key and reads the latest rows, so the list updates live.
export function useReservationUnits(rows: ReservationRow[]) {
  const [key, setKey] = useState<string | null>(null);
  const row = key ? rows.find((r) => r.key === key) ?? null : null;
  const close = useCallback(() => setKey(null), []);
  const dialog = (
    <CargoUnitsDialog
      open={row !== null}
      title={row?.reservation ? `Cargo Units on ${row.confirmationCode}` : "Cargo Unit"}
      units={(row?.units ?? []).map((u) => ({
        cargoUnitID: u.cargoUnitID,
        containerStatus: u.containerStatus,
        holds: u.holds,
        yardBlock: u.yardBlock,
        weight: u.weight,
        weightUnit: u.weightUnit,
        hazmatClass: u.hazmatClass,
      }))}
      onClose={close}
    />
  );
  return { open: setKey, dialog };
}

// Bill of Lading, Confirmation Code, Cargo Units, the other party (the BCO's view shows the Transportation
// Coordinator, the TC's view the BCO), and Date Requested.
export function reservationColumns(
  party: "transportationCoordinator" | "bco",
  onViewUnits: (key: string) => void
): ColumnDef<ReservationRow>[] {
  return [
    { accessorKey: "billOfLading", header: "Bill of Lading" },
    { accessorKey: "confirmationCode", header: "Confirmation Code" },
    {
      id: "cargoUnits",
      header: "Cargo Units",
      cell: ({ row }) => <CargoUnitsSummary ids={row.original.cargoUnitIDs} onView={() => onViewUnits(row.original.key)} />,
    },
    party === "transportationCoordinator"
      ? {
          id: "transportationCoordinator",
          header: "Transportation Coordinator",
          cell: ({ row }) => (
            <NameWithEmail
              name={row.original.reservation?.requestingUserName ?? row.original.first.transopName}
              email={row.original.reservation?.requestingUserEmail ?? row.original.first.transopEmail}
            />
          ),
        }
      : {
          id: "bco",
          header: "BCO",
          cell: ({ row }) => <NameWithEmail name={row.original.first.bcoName} email={row.original.first.bcoEmail} />,
        },
    {
      id: "dateRequested",
      header: "Date Requested",
      cell: ({ row }) => {
        const { reservation, first } = row.original;
        return <DateOverTime value={reservation?.startAt} date={first.reservationDate ?? undefined} time={first.reservationTime ?? undefined} />;
      },
    },
  ];
}

// Completed: when the reservation was picked up, and its (old) status.
export const pickedUpColumns: ColumnDef<ReservationRow>[] = [
  {
    id: "datePickedUp",
    header: "Date Picked Up",
    cell: ({ row }) => (
      <VisitPickedUpCell cargoUnitID={row.original.first.cargoUnitID} resPickupDate={row.original.first.resPickupDate ?? undefined} />
    ),
  },
  {
    id: "status",
    header: () => <div className="text-center">Status</div>,
    cell: ({ row }) => (
      <div className="text-center">
        <ReservationStatusBadge
          reservationDate={row.original.first.reservationDate ?? undefined}
          reservationTime={row.original.first.reservationTime ?? undefined}
          reservationStatus={row.original.first.reservationStatus ?? "Picked Up"}
        />
      </div>
    ),
  },
];
