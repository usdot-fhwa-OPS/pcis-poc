import { useCallback, useEffect, useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { UserPlus } from "lucide-react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { cn } from "../../lib/utils";
import { DataTable } from "../terminal-bookings/data-table";
import { BADGE_SHAPE, CARGO_STATUS_COLORS, HOLD_COLORS } from "../cargo/cargo-badge-styles";
import { CargoStatusBadge } from "./cargo-status-badge";
import { BlAssignmentBadge } from "./bl-assignment-badge";
import { AssignBillOfLadingDialog } from "./assign-bill-of-lading-dialog";
import { BlUnitsDialog } from "./bl-units-dialog";
import { toCargoStatus } from "../cargo/cargo-availability";
import { BillOfLading, BlUnit, listBillsOfLading, unitStage } from "./bill-of-lading-client";
import { NameWithEmail } from "../reservation-cargo/name-with-email";
import { DateOverTime, VisitPickedUpCell, VisitStatusCell } from "../reservation-cargo/visit-cells";
import { ReservationStatusBadge } from "../reservations/reservation-status";
import { User } from "../users/columns";

const POLL_MS = 60_000;
const TAB_CLASS =
  "data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none";

type BcoReservationTabsProps = {
  // Bump to reload, e.g. from the live cargo-update channel.
  refreshKey?: number;
  fetchTransportationCoordinators: () => Promise<User[] | undefined>;
};

// Upcoming: one row per Bill of Lading that still has units to reserve.
type BlRow = { bl: BillOfLading; billOfLading: string; units: BlUnit[]; reservedCount: number };
// Ongoing and Completed: one row per cargo unit, as on the Terminal Operator's side.
type UnitRow = BlUnit & { billOfLading: string };

// The BCO's view (Dec 2026): Bills of Lading from the reservation backend. The BCO assigns a whole BL to one or more
// Transportation Coordinators, who reserve its units once released and hold-free. Ongoing and Completed list the
// units on visits, with each visit's status from ActiveReservationsProvider.
export function BcoReservationTabs({ refreshKey, fetchTransportationCoordinators }: BcoReservationTabsProps) {
  const [bills, setBills] = useState<BillOfLading[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();
  const [assigning, setAssigning] = useState<string | null>(null);
  const [viewing, setViewing] = useState<BillOfLading | null>(null);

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

  const upcoming = useMemo<BlRow[]>(
    () =>
      bills
        .map((bl) => {
          const open = bl.units.filter((u) => unitStage(u) === "upcoming");
          return { bl, billOfLading: bl.billOfLading ?? "", units: open, reservedCount: bl.units.length - open.length };
        })
        .filter((row) => row.units.length > 0),
    [bills]
  );
  const unitRows = useCallback(
    (stage: "ongoing" | "completed") =>
      bills.flatMap((bl) => bl.units.filter((u) => unitStage(u) === stage).map((u) => ({ ...u, billOfLading: bl.billOfLading ?? "—" }))),
    [bills]
  );
  const ongoing = useMemo(() => unitRows("ongoing"), [unitRows]);
  const completed = useMemo(() => unitRows("completed"), [unitRows]);

  // The dialog reads the BL from the latest list, so it shows changes made while it's open.
  const assigningBl = assigning ? bills.find((b) => b.billOfLading === assigning) ?? null : null;
  const upcomingColumns = useMemo(() => blColumns((bl) => setAssigning(bl), setViewing), []);

  return (
    <>
      {error && <p className="mb-2 text-sm text-red-600">Couldn't load your Bills of Lading: {error}</p>}
      {!loaded && <p className="mb-2 text-sm text-gray-500">Loading Bills of Lading…</p>}
      <Tabs defaultValue="upcoming">
        <TabsList className="flex flex-wrap items-stretch justify-normal gap-x-6 gap-y-2 w-full h-auto min-h-[1.875rem] sm:h-[1.875rem] mb-4 p-0 bg-transparent border-b border-gray-200">
          <TabsTrigger value="upcoming" className={TAB_CLASS}>Upcoming</TabsTrigger>
          <TabsTrigger value="ongoing" className={TAB_CLASS}>Ongoing</TabsTrigger>
          <TabsTrigger value="completed" className={TAB_CLASS}>Completed</TabsTrigger>
        </TabsList>
        <TabsContent value="upcoming">
          <DataTable columns={upcomingColumns} data={upcoming} searchColumn="billOfLading" searchPlaceholder="Search Bill of Lading..." />
        </TabsContent>
        <TabsContent value="ongoing">
          <DataTable columns={ONGOING_COLUMNS} data={ongoing} />
        </TabsContent>
        <TabsContent value="completed">
          <DataTable columns={COMPLETED_COLUMNS} data={completed} />
        </TabsContent>
      </Tabs>

      <AssignBillOfLadingDialog
        bl={assigningBl}
        fetchTransportationCoordinators={fetchTransportationCoordinators}
        onClose={() => setAssigning(null)}
        onChanged={load}
      />
      <BlUnitsDialog bl={viewing} onClose={() => setViewing(null)} />
    </>
  );
}

// How many IDs a row shows before "+N more"; a Bill of Lading can have 50 or more units.
const PREVIEW_UNITS = 3;

function countBy(values: string[]) {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()];
}

function blColumns(onAssign: (billOfLading: string) => void, onView: (bl: BillOfLading) => void): ColumnDef<BlRow>[] {
  return [
    {
      accessorKey: "billOfLading",
      header: "Bill of Lading",
      cell: ({ row }) => row.original.bl.billOfLading ?? <span className="text-gray-400 font-semibold">&mdash;</span>,
    },
    {
      id: "cargoUnits",
      header: "Cargo Units",
      // A count and the first few IDs; "View all" lists every unit on the BL with its status and holds.
      cell: ({ row }) => {
        const { units, reservedCount, bl } = row.original;
        const shown = units.slice(0, PREVIEW_UNITS).map((u) => u.cargoUnitID);
        const more = units.length - shown.length;
        return (
          <div className="grid gap-0.5 min-w-[160px]">
            <span className="font-medium">
              {units.length} unit{units.length === 1 ? "" : "s"} to reserve
            </span>
            <span className="text-xs text-gray-500">
              {shown.join(", ")}
              {more > 0 ? ` +${more} more` : ""}
            </span>
            {reservedCount > 0 && <span className="text-xs text-gray-500">{reservedCount} more on a reservation</span>}
            <button type="button" className="w-fit text-xs text-blue-600 hover:underline" onClick={() => onView(bl)}>
              View all {bl.units.length}
            </button>
          </div>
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
          <div className="flex flex-wrap gap-1 max-w-[220px]">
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
      // "Cleared", or each hold with how many units have it, e.g. "customs 3".
      cell: ({ row }) => {
        const counts = countBy(row.original.units.flatMap((u) => u.holds));
        if (counts.length === 0) return <Badge className={cn(BADGE_SHAPE, HOLD_COLORS.cleared)}>Cleared</Badge>;
        return (
          <div className="flex flex-wrap gap-1 max-w-[200px]">
            {counts.map(([hold, n]) => (
              <Badge key={hold} className={cn(BADGE_SHAPE, HOLD_COLORS.active)}>
                {hold} {n}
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
    {
      id: "transportationCoordinators",
      header: "Transportation Coordinators",
      cell: ({ row }) => {
        const list = row.original.bl.assignments;
        if (list.length === 0) return <span className="text-gray-400 font-semibold">&mdash;</span>;
        return (
          <div className="grid gap-2">
            {list.map((a) => (
              <div key={a.email} className="flex items-start gap-2">
                <NameWithEmail name={a.name} email={a.email} />
                <BlAssignmentBadge status={a.status} />
              </div>
            ))}
          </div>
        );
      },
    },
    {
      id: "assign",
      header: () => <div className="text-center">Assign</div>,
      cell: ({ row }) => {
        const bl = row.original.bl.billOfLading;
        const button = (
          <Button size="sm" variant="outline" disabled={!bl} onClick={() => bl && onAssign(bl)}>
            <UserPlus className="inline-block h-4 w-4" />
            Assign
          </Button>
        );
        if (bl) return <div className="flex justify-center">{button}</div>;
        return (
          <TooltipProvider>
            <Tooltip delayDuration={300}>
              <TooltipTrigger asChild>
                <span className="flex justify-center" tabIndex={0}>{button}</span>
              </TooltipTrigger>
              <TooltipContent>
                <p>This cargo unit has no Bill of Lading, so it can't be assigned. Ask the terminal to add one.</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        );
      },
    },
  ];
}

// The unit fields the visit cells read (the unit's old status fields are their fallback).
const asVisitUnit = (u: UnitRow) => ({
  cargoUnitID: u.cargoUnitID,
  reservationDate: u.reservationDate ?? undefined,
  reservationTime: u.reservationTime ?? undefined,
  reservationStatus: u.reservationStatus ?? undefined,
});

const UNIT_COLUMNS: ColumnDef<UnitRow>[] = [
  { accessorKey: "billOfLading", header: "Bill of Lading" },
  {
    id: "confirmationCode",
    header: "Confirmation Code",
    cell: ({ row }) => row.original.reservation?.confirmationCode ?? "—",
  },
  { accessorKey: "cargoUnitID", header: "Cargo Unit ID" },
  {
    id: "transportationCoordinator",
    header: "Transportation Coordinator",
    cell: ({ row }) => (
      <NameWithEmail
        name={row.original.reservation?.requestingUserName ?? row.original.transopName}
        email={row.original.reservation?.requestingUserEmail ?? row.original.transopEmail}
      />
    ),
  },
  {
    id: "dateRequested",
    header: "Date Requested",
    cell: ({ row }) => (
      <DateOverTime value={row.original.reservation?.startAt} date={row.original.reservationDate ?? undefined} time={row.original.reservationTime ?? undefined} />
    ),
  },
];

const ONGOING_COLUMNS: ColumnDef<UnitRow>[] = [
  ...UNIT_COLUMNS,
  {
    id: "status",
    header: () => <div className="text-center">Status</div>,
    cell: ({ row }) => <VisitStatusCell unit={asVisitUnit(row.original)} />,
  },
];

const COMPLETED_COLUMNS: ColumnDef<UnitRow>[] = [
  ...UNIT_COLUMNS,
  {
    id: "datePickedUp",
    header: "Date Picked Up",
    cell: ({ row }) => <VisitPickedUpCell cargoUnitID={row.original.cargoUnitID} resPickupDate={row.original.resPickupDate ?? undefined} />,
  },
  {
    id: "status",
    header: () => <div className="text-center">Status</div>,
    cell: ({ row }) => (
      <div className="text-center">
        <ReservationStatusBadge
          reservationDate={row.original.reservationDate ?? undefined}
          reservationTime={row.original.reservationTime ?? undefined}
          reservationStatus={row.original.reservationStatus ?? "Picked Up"}
        />
      </div>
    ),
  },
];
