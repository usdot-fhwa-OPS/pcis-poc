import { useCallback, useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { Check, CircleX, XIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { DataTable } from "../terminal-bookings/data-table";
import { BlAssignmentBadge } from "../bco_bookings/bl-assignment-badge";
import { BlUnitsDialog } from "../bco_bookings/bl-units-dialog";
import { BillOfLading, respondBillOfLadingAssignment } from "../bco_bookings/bill-of-lading-client";
import {
  asVisitUnit,
  BlRow,
  blBcoColumn,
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
} from "../bco_bookings/bl-columns";
import { useActiveReservations } from "../reservation-cargo/active-reservations-context";
import { CoordinatorModifyCell, VisitStatusCell } from "../reservation-cargo/visit-cells";
import { ReservePickupDialog } from "../reservation-cargo/reserve-pickup-dialog";
import { ExportBooking, exportBookingKey, respondExportBookingAssignment, useExportBookings } from "../export_bookings/export-booking-client";
import { BookingUnitsDialog, toBookingRows } from "../export_bookings/export-booking-columns";
import { DeclineBookingDialog, tcBookingColumns, useOpenBooking } from "../export_bookings/export-reservation-tabs";
import { combineColumns, combineRows } from "../export_bookings/combined-table";
import { PARTY_STAGES, useDropOffRows, useWithExports } from "../export_bookings/export-drop-offs";
import { ReservationConfirmationDetails, ReservationConfirmationDialog } from "../reservation-cargo/reservation-confirmation-dialog";

type TcReservationTabsProps = {
  // Bump to reload, e.g. from the live cargo-update channel.
  refreshKey?: number;
  // Home: every tab also lists their exports (bookings assigned to them, their drop-offs), with a Type column.
  includeExports?: boolean;
};

type RowActions = {
  accept: (bl: string) => void;
  decline: (bl: string) => void;
  busyBl: string | null;
  requested: (details: ReservationConfirmationDetails) => void;
  // Passed to the Reserve dialog so an open dialog picks up live updates.
  refreshKey?: number;
};

// The Transportation Coordinator's view (Dec 2026): the Bills of Lading BCOs assigned to them. They accept or decline
// each once; once accepted they reserve its units that are released and hold-free (a BL can be shared with other
// TCs, and a unit is whoever reserves it first). Ongoing and Completed list the units on their own reservations.
export function TcReservationTabs({ refreshKey, includeExports = false }: TcReservationTabsProps) {
  const ctx = useActiveReservations();
  const { bills, loaded, error, reload } = useBillsOfLading(refreshKey);
  const viewing = useOpenBl(bills);
  const [declining, setDeclining] = useState<string | null>(null);
  const [busyBl, setBusyBl] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ReservationConfirmationDetails | null>(null);

  // Bills of Lading assigned to me and not declined; units only reached through an old reservation aren't offered.
  const upcoming = useMemo(() => toBlRows(bills, (bl) => bl.assignments.some((a) => a.status !== "DECLINED")), [bills]);
  const ongoing = useMemo(() => toReservationRows(bills, "ongoing"), [bills]);
  const completed = useMemo(() => toReservationRows(bills, "completed"), [bills]);
  // "View all" on an Ongoing or Completed row.
  const units = useReservationUnits(useMemo(() => [...ongoing, ...completed], [ongoing, completed]));
  const ongoingColumns = useMemo(() => ongoingReservationColumns(units.open), [units.open]);
  const completedColumns = useMemo(() => [...reservationColumns("bco", units.open), ...pickedUpColumns], [units.open]);

  const respond = useCallback(async (bl: string, decision: "ACCEPT" | "DECLINE") => {
    setBusyBl(bl);
    try {
      await respondBillOfLadingAssignment(bl, decision);
      toast.success(decision === "ACCEPT" ? `Bill of Lading ${bl} accepted. Reserve its units when they're ready.` : `Bill of Lading ${bl} declined`);
      setDeclining(null);
      await reload();
    } catch (e) {
      toast.error((e as Error).message || "Your answer couldn't be saved. Please try again.");
    } finally {
      setBusyBl(null);
    }
  }, [reload]);

  const refreshAll = ctx?.refresh;
  const requested = useCallback(
    async (details: ReservationConfirmationDetails) => {
      setConfirmation(details);
      await Promise.all([reload(), refreshAll?.()]);
    },
    [reload, refreshAll]
  );

  const upcomingColumns = useMemo(
    () =>
      blColumns(viewing.open, {
        accept: (bl) => respond(bl, "ACCEPT"),
        decline: setDeclining,
        busyBl,
        requested,
        refreshKey,
      }),
    [busyBl, respond, requested, viewing.open, refreshKey]
  );

  // Home: Bills of Lading and export bookings together.
  const exportsList = useExportBookings(refreshKey, includeExports);
  const viewingBooking = useOpenBooking(exportsList.bookings);
  const [decliningBooking, setDecliningBooking] = useState<ExportBooking | null>(null);
  const [busyBooking, setBusyBooking] = useState<string | null>(null);
  const reloadBookings = exportsList.reload;
  const respondBooking = useCallback(
    async (b: ExportBooking, decision: "ACCEPT" | "DECLINE") => {
      setBusyBooking(exportBookingKey(b));
      try {
        await respondExportBookingAssignment({ terminalId: b.terminalId, bookingNumber: b.bookingNumber }, decision);
        toast.success(decision === "ACCEPT" ? `Booking ${b.bookingNumber} accepted` : `Booking ${b.bookingNumber} declined`);
        setDecliningBooking(null);
        await reloadBookings();
      } catch (e) {
        toast.error((e as Error).message || "Your answer couldn't be saved. Please try again.");
      } finally {
        setBusyBooking(null);
      }
    },
    [reloadBookings]
  );
  const combinedRows = useMemo(
    () =>
      combineRows(upcoming, toBookingRows(exportsList.bookings.filter((b) => b.assignments.some((a) => a.status !== "DECLINED"))), {
        import: (r) => r.bl.arrivalDate,
        export: (r) => r.booking.beginReceiveDate,
      }),
    [upcoming, exportsList.bookings]
  );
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
  const combinedColumns = useMemo(
    () =>
      combineColumns(
        upcomingColumns,
        tcBookingColumns(viewingBooking.open, { accept: (b) => respondBooking(b, "ACCEPT"), decline: setDecliningBooking, busyKey: busyBooking }),
        {
          billOfLading: "bookingNumber",
          bco: "bco",
          cargoUnits: "cargoUnits",
          terminal: "terminal",
          cargoStatus: null,
          holds: null,
          arrival: "receiveFrom",
          assignment: "assignment",
          actions: "actions",
        },
        { billOfLading: "Bill of Lading / Booking", arrival: "Est. Arrival / Receive From" }
      ),
    [upcomingColumns, viewingBooking.open, respondBooking, busyBooking]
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

      <BlUnitsDialog bl={viewing.bl} onClose={viewing.close} />
      {includeExports && (
        <>
          <BookingUnitsDialog booking={viewingBooking.booking} onClose={viewingBooking.close} />
          <DeclineBookingDialog
            booking={decliningBooking}
            busy={decliningBooking !== null && busyBooking === exportBookingKey(decliningBooking)}
            onClose={() => setDecliningBooking(null)}
            onDecline={() => decliningBooking && respondBooking(decliningBooking, "DECLINE")}
          />
        </>
      )}
      {units.dialog}
      {ongoingTable.dialog}
      {completedTable.dialog}
      <DeclineBlDialog
        billOfLading={declining}
        busy={declining !== null && busyBl === declining}
        onClose={() => setDeclining(null)}
        onDecline={() => declining && respond(declining, "DECLINE")}
      />
      <ReservationConfirmationDialog details={confirmation} onClose={() => setConfirmation(null)} />
    </>
  );
}

function blColumns(onView: (bl: BillOfLading) => void, a: RowActions): ColumnDef<BlRow>[] {
  return [
    blIdColumn,
    blBcoColumn,
    ...blSummaryColumns(onView),
    {
      id: "assignment",
      header: "Assignment",
      cell: ({ row }) => {
        const mine = row.original.bl.assignments[0];
        return mine ? <BlAssignmentBadge status={mine.status} /> : null;
      },
    },
    {
      id: "actions",
      header: () => <div className="text-center">Actions</div>,
      cell: ({ row }) => <BlActions row={row.original} actions={a} />,
    },
  ];
}

function BlActions({ row, actions }: { row: BlRow; actions: RowActions }) {
  const bl = row.bl.billOfLading!;
  const mine = row.bl.assignments[0];
  const busy = actions.busyBl === bl;
  if (mine?.status === "PENDING") {
    return (
      <div className="flex justify-center gap-2">
        <Button size="sm" className="bg-green-600 hover:bg-green-600/90" disabled={busy} onClick={() => actions.accept(bl)}>
          <Check className="inline-block h-4 w-4" />
          Accept
        </Button>
        <Button size="sm" variant="destructive" disabled={busy} onClick={() => actions.decline(bl)}>
          <XIcon className="inline-block h-4 w-4" />
          Decline
        </Button>
      </div>
    );
  }
  const ready = row.units.filter((u) => u.containerStatus === "Released" && !u.onHold).length;
  return (
    <div className="grid justify-items-center gap-1">
      <ReservePickupDialog
        billOfLading={bl}
        bco={{ name: row.bl.bcoName, email: row.bl.bcoEmail }}
        disabledReason={
          ready === 0 ? "No units on this Bill of Lading are ready yet: a unit can be reserved once it's released and has no holds." : null
        }
        onRequested={actions.requested}
        refreshKey={actions.refreshKey}
      />
      <span className="text-xs text-gray-500">{ready} ready</span>
    </div>
  );
}

function DeclineBlDialog({
  billOfLading,
  busy,
  onClose,
  onDecline,
}: {
  billOfLading: string | null;
  busy: boolean;
  onClose: () => void;
  onDecline: () => void;
}) {
  return (
    <Dialog open={billOfLading !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-md gap-6 p-0 text-left">
        <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
          <DialogTitle className="text-lg">Decline Bill of Lading</DialogTitle>
        </DialogHeader>
        <div className="px-4 flex items-center gap-4">
          <span className="inline-flex shrink-0 rounded-full p-3 bg-red-100">
            <CircleX className="size-6 stroke-red-600" />
          </span>
          <div className="text-xs leading-5 text-muted-foreground">
            <p className="font-semibold text-gray-900">Decline Bill of Lading {billOfLading}?</p>
            <p>You won't be able to reserve its units. The BCO sees that you declined and can assign it to you again.</p>
          </div>
        </div>
        <DialogFooter className="mx-0 mb-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={onDecline} disabled={busy}>
            {busy ? "Declining…" : "Decline"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ongoingReservationColumns(onViewUnits: (key: string) => void): ColumnDef<ReservationRow>[] {
  return [
    ...reservationColumns("bco", onViewUnits),
    {
      id: "status",
      header: () => <div className="text-center">Status</div>,
      cell: ({ row }) => <VisitStatusCell unit={asVisitUnit(row.original.first)} />,
    },
    {
      id: "modify",
      header: () => <div className="text-center">Modify Reservation</div>,
      cell: ({ row }) => <CoordinatorModifyCell unit={asVisitUnit(row.original.first)} />,
    },
  ];
}

// Home: which export drop-off column goes under each import column (none, e.g. Modify Reservation: a dash).
const ONGOING_PAIRS = {
  billOfLading: "bookingNumber",
  confirmationCode: "confirmationCode",
  cargoUnits: "cargoUnits",
  bco: "bco",
  dateRequested: "dateRequested",
  status: "status",
};
const COMPLETED_PAIRS = { ...ONGOING_PAIRS, datePickedUp: "dateDroppedOff" };
const COMPLETED_HEADERS = { datePickedUp: "Date Picked Up / Dropped Off" };
const reservationDate = (r: ReservationRow) => r.reservation?.startAt;
