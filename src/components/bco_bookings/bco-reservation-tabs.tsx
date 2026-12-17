import { useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { UserPlus } from "lucide-react";
import { Button } from "../ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { DataTable } from "../terminal-bookings/data-table";
import { BlAssignmentBadge } from "./bl-assignment-badge";
import { AssignBillOfLadingDialog } from "./assign-bill-of-lading-dialog";
import { BlUnitsDialog } from "./bl-units-dialog";
import {
  asVisitUnit,
  BlRow,
  blIdColumn,
  blSummaryColumns,
  pickedUpColumns,
  TAB_CLASS,
  TABS_LIST_CLASS,
  toBlRows,
  ReservationRow,
  reservationColumns,
  toReservationRows,
  useBillsOfLading,
  useOpenBl,
  useReservationUnits,
} from "./bl-columns";
import { NameWithEmail } from "../reservation-cargo/name-with-email";
import { VisitStatusCell } from "../reservation-cargo/visit-cells";
import { User } from "../users/columns";
import { useExportBookings } from "../export_bookings/export-booking-client";
import {
  assignBookingColumn,
  bookingNumberColumn,
  bookingTerminalColumn,
  bookingUnitsColumn,
  BookingUnitsDialog,
  coordinatorsColumn as bookingCoordinatorsColumn,
  receiveFromColumn,
  toBookingRows,
} from "../export_bookings/export-booking-columns";
import { AssignExportBookingDialog, useOpenBooking } from "../export_bookings/export-reservation-tabs";
import { combineColumns, combineRows } from "../export_bookings/combined-table";
import { PARTY_STAGES, useDropOffRows, useWithExports } from "../export_bookings/export-drop-offs";

type BcoReservationTabsProps = {
  // Bump to reload, e.g. from the live cargo-update channel.
  refreshKey?: number;
  // Home: every tab also lists the BCO's exports (bookings, drop-offs), with a Type column.
  includeExports?: boolean;
  fetchTransportationCoordinators: () => Promise<User[] | undefined>;
};

// The BCO's view (Dec 2026): Bills of Lading from the reservation backend. The BCO assigns a whole BL to one or more
// Transportation Coordinators, who reserve its units once released and hold-free. Ongoing and Completed list the
// units on visits, with each visit's status from ActiveReservationsProvider.
export function BcoReservationTabs({ refreshKey, fetchTransportationCoordinators, includeExports = false }: BcoReservationTabsProps) {
  const { bills, loaded, error, reload } = useBillsOfLading(refreshKey);
  const exportsList = useExportBookings(refreshKey, includeExports);
  const viewingBooking = useOpenBooking(exportsList.bookings);
  const assigningBooking = useOpenBooking(exportsList.bookings);
  const [assigning, setAssigning] = useState<string | null>(null);
  const viewing = useOpenBl(bills);

  const upcoming = useMemo(() => toBlRows(bills), [bills]);
  const ongoing = useMemo(() => toReservationRows(bills, "ongoing"), [bills]);
  const completed = useMemo(() => toReservationRows(bills, "completed"), [bills]);
  // "View all" on an Ongoing or Completed row.
  const units = useReservationUnits(useMemo(() => [...ongoing, ...completed], [ongoing, completed]));
  const ongoingColumns = useMemo(() => ongoingReservationColumns(units.open), [units.open]);
  const completedColumns = useMemo(() => [...reservationColumns("transportationCoordinator", units.open), ...pickedUpColumns], [units.open]);
  // Home: export drop-offs in Ongoing and Completed.
  const exportOngoing = useDropOffRows(exportsList.bookings, PARTY_STAGES.ongoing);
  const exportCompleted = useDropOffRows(exportsList.bookings, PARTY_STAGES.completed);
  const ongoingTable = useWithExports({
    importColumns: ongoingColumns,
    importRows: ongoing,
    exports: includeExports ? exportOngoing : undefined,
    pairs: ONGOING_PAIRS,
    importDate: reservationDate,
  });
  const completedTable = useWithExports({
    importColumns: completedColumns,
    importRows: completed,
    exports: includeExports ? exportCompleted : undefined,
    pairs: COMPLETED_PAIRS,
    headers: COMPLETED_HEADERS,
    importDate: reservationDate,
    newestFirst: true,
  });

  // The dialog reads the BL from the latest list, so it shows changes made while it's open.
  const assigningBl = assigning ? bills.find((b) => b.billOfLading === assigning) ?? null : null;
  const upcomingColumns = useMemo<ColumnDef<BlRow>[]>(
    () => [blIdColumn, ...blSummaryColumns(viewing.open), coordinatorsColumn, assignColumn(setAssigning)],
    [viewing.open]
  );
  // Home: Bills of Lading and export bookings together.
  const combinedRows = useMemo(
    () => combineRows(upcoming, toBookingRows(exportsList.bookings), { import: (r) => r.bl.arrivalDate, export: (r) => r.booking.beginReceiveDate }),
    [upcoming, exportsList.bookings]
  );
  const combinedColumns = useMemo(
    () =>
      combineColumns(
        upcomingColumns,
        [
          bookingNumberColumn,
          bookingUnitsColumn(viewingBooking.open),
          bookingTerminalColumn,
          receiveFromColumn,
          bookingCoordinatorsColumn,
          assignBookingColumn(assigningBooking.open),
        ],
        {
          billOfLading: "bookingNumber",
          cargoUnits: "cargoUnits",
          terminal: "terminal",
          cargoStatus: null,
          holds: null,
          arrival: "receiveFrom",
          transportationCoordinators: "transportationCoordinators",
          assign: "assign",
        },
        { billOfLading: "Bill of Lading / Booking", arrival: "Est. Arrival / Receive From" }
      ),
    [upcomingColumns, viewingBooking.open, assigningBooking.open]
  );

  return (
    <>
      {error && <p className="mb-2 text-sm text-red-600">Couldn't load your Bills of Lading: {error}</p>}
      {!loaded && <p className="mb-2 text-sm text-gray-500">Loading Bills of Lading…</p>}
      {includeExports && exportsList.error && <p className="mb-2 text-sm text-red-600">Couldn't load your export bookings: {exportsList.error}</p>}
      <Tabs defaultValue="upcoming">
        <TabsList className={TABS_LIST_CLASS}>
          <TabsTrigger value="upcoming" className={TAB_CLASS}>Upcoming</TabsTrigger>
          <TabsTrigger value="ongoing" className={TAB_CLASS}>Ongoing</TabsTrigger>
          <TabsTrigger value="completed" className={TAB_CLASS}>Completed</TabsTrigger>
        </TabsList>
        <TabsContent value="upcoming">
          {includeExports ? (
            <DataTable columns={combinedColumns} data={combinedRows} searchPlaceholder="Search Bill of Lading, booking number or cargo unit..." />
          ) : (
            <DataTable columns={upcomingColumns} data={upcoming} searchPlaceholder="Search Bill of Lading or cargo unit..." />
          )}
        </TabsContent>
        <TabsContent value="ongoing">
          <DataTable columns={ongoingTable.columns} data={ongoingTable.rows} />
        </TabsContent>
        <TabsContent value="completed">
          <DataTable columns={completedTable.columns} data={completedTable.rows} />
        </TabsContent>
      </Tabs>

      <AssignBillOfLadingDialog
        bl={assigningBl}
        fetchTransportationCoordinators={fetchTransportationCoordinators}
        onClose={() => setAssigning(null)}
        onChanged={reload}
      />
      <BlUnitsDialog bl={viewing.bl} onClose={viewing.close} />
      {includeExports && (
        <>
          <AssignExportBookingDialog
            booking={assigningBooking.booking}
            fetchTransportationCoordinators={fetchTransportationCoordinators}
            onClose={assigningBooking.close}
            onChanged={exportsList.reload}
          />
          <BookingUnitsDialog booking={viewingBooking.booking} onClose={viewingBooking.close} />
        </>
      )}
      {units.dialog}
      {ongoingTable.dialog}
      {completedTable.dialog}
    </>
  );
}

// Home: which export drop-off column goes under each import column (none: a dash).
const ONGOING_PAIRS = {
  billOfLading: "bookingNumber",
  confirmationCode: "confirmationCode",
  cargoUnits: "cargoUnits",
  transportationCoordinator: "transportationCoordinator",
  dateRequested: "dateRequested",
  status: "status",
};
const COMPLETED_PAIRS = { ...ONGOING_PAIRS, datePickedUp: "dateDroppedOff" };
const COMPLETED_HEADERS = { datePickedUp: "Date Picked Up / Dropped Off" };
const reservationDate = (r: ReservationRow) => r.reservation?.startAt;

const coordinatorsColumn: ColumnDef<BlRow> = {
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
};

function assignColumn(onAssign: (billOfLading: string) => void): ColumnDef<BlRow> {
  return {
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
  };
}

function ongoingReservationColumns(onViewUnits: (key: string) => void): ColumnDef<ReservationRow>[] {
  return [
    ...reservationColumns("transportationCoordinator", onViewUnits),
    {
      id: "status",
      header: () => <div className="text-center">Status</div>,
      cell: ({ row }) => <VisitStatusCell unit={asVisitUnit(row.original.first)} />,
    },
  ];
}
