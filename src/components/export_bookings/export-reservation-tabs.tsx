import { useCallback, useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { Check, CircleX, XIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { DataTable } from "../terminal-bookings/data-table";
import { BlAssignmentBadge } from "../bco_bookings/bl-assignment-badge";
import { AssignCoordinatorsForm } from "../bco_bookings/assign-coordinators-form";
import { TAB_CLASS, TABS_LIST_CLASS } from "../bco_bookings/bl-columns";
import { User } from "../users/columns";
import {
  assignExportBooking,
  ExportBooking,
  exportBookingKey,
  ExportBookingKey,
  removeExportBookingAssignment,
  respondExportBookingAssignment,
  useExportBookings,
} from "./export-booking-client";
import {
  assignBookingColumn,
  bookingBcoColumn,
  bookingNumberColumn,
  bookingUnitsColumn,
  BookingRow,
  BookingUnitsDialog,
  coordinatorsColumn,
  receiveFromColumn,
  toBookingRows,
  vesselEtdColumn,
} from "./export-booking-columns";
import { DROP_OFF_TABLES, DropOffRow, OPERATOR_STAGES, PARTY_STAGES, useDropOffRows, useDropOffTable } from "./export-drop-offs";

const SEARCH = "Search booking number or cargo unit...";
const DROP_OFF_SEARCH = "Search booking number, confirmation code or cargo unit...";

// Dialogs keep the booking's key, not a copy, and read it from the latest list, so live updates show while open.
export function useOpenBooking(bookings: ExportBooking[]) {
  const [key, setKey] = useState<string | null>(null);
  const booking = key ? bookings.find((b) => exportBookingKey(b) === key) ?? null : null;
  const open = useCallback((b: ExportBooking) => setKey(exportBookingKey(b)), []);
  const close = useCallback(() => setKey(null), []);
  return { booking, open, close };
}

function LoadState({ loaded, error }: { loaded: boolean; error?: string }) {
  return (
    <>
      {error && <p className="mb-2 text-sm text-red-600">Couldn't load your export bookings: {error}</p>}
      {!loaded && <p className="mb-2 text-sm text-gray-500">Loading export bookings…</p>}
    </>
  );
}

// One drop-off table (read-only until X-3), with View all.
function DropOffTable({ rows, columnIds }: { rows: DropOffRow[]; columnIds: string[] }) {
  const { columns, dialog } = useDropOffTable(rows, columnIds);
  return (
    <>
      <DataTable columns={columns} data={rows} searchPlaceholder={DROP_OFF_SEARCH} />
      {dialog}
    </>
  );
}

type Tab = { value: string; label: string; content: React.ReactNode };

function StageTabs({ tabs }: { tabs: Tab[] }) {
  return (
    <Tabs defaultValue={tabs[0].value}>
      <TabsList className={TABS_LIST_CLASS}>
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value} className={TAB_CLASS}>{t.label}</TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        <TabsContent key={t.value} value={t.value}>{t.content}</TabsContent>
      ))}
    </Tabs>
  );
}

// Upcoming, then Ongoing and Completed drop-offs (the BCO's and the TC's tabs).
function partyTabs(upcoming: React.ReactNode, ongoing: DropOffRow[], completed: DropOffRow[], party: "bco" | "tc"): Tab[] {
  return [
    { value: "upcoming", label: "Upcoming", content: upcoming },
    { value: "ongoing", label: "Ongoing", content: <DropOffTable rows={ongoing} columnIds={party === "bco" ? DROP_OFF_TABLES.bcoOngoing : DROP_OFF_TABLES.tcOngoing} /> },
    { value: "completed", label: "Completed", content: <DropOffTable rows={completed} columnIds={party === "bco" ? DROP_OFF_TABLES.bcoCompleted : DROP_OFF_TABLES.tcCompleted} /> },
  ];
}

// ---- BCO ----------------------------------------------------------------------------------------------------

type BcoExportTabsProps = {
  refreshKey?: number;
  fetchTransportationCoordinators: () => Promise<User[] | undefined>;
};

// The BCO's export bookings: assign each to one or more Transportation Coordinators, who request the drop-offs.
export function BcoExportTabs({ refreshKey, fetchTransportationCoordinators }: BcoExportTabsProps) {
  const { bookings, loaded, error, reload } = useExportBookings(refreshKey);
  const viewing = useOpenBooking(bookings);
  const assigning = useOpenBooking(bookings);
  const rows = useMemo(() => toBookingRows(bookings), [bookings]);
  const ongoing = useDropOffRows(bookings, PARTY_STAGES.ongoing);
  const completed = useDropOffRows(bookings, PARTY_STAGES.completed);
  const columns = useMemo<ColumnDef<BookingRow>[]>(
    () => [
      bookingNumberColumn,
      bookingUnitsColumn(viewing.open),
      receiveFromColumn,
      vesselEtdColumn,
      coordinatorsColumn,
      assignBookingColumn(assigning.open),
    ],
    [viewing.open, assigning.open]
  );

  return (
    <>
      <LoadState loaded={loaded} error={error} />
      <StageTabs tabs={partyTabs(<DataTable columns={columns} data={rows} searchPlaceholder={SEARCH} />, ongoing, completed, "bco")} />
      <AssignExportBookingDialog
        booking={assigning.booking}
        fetchTransportationCoordinators={fetchTransportationCoordinators}
        onClose={assigning.close}
        onChanged={reload}
      />
      <BookingUnitsDialog booking={viewing.booking} onClose={viewing.close} />
    </>
  );
}

type AssignExportBookingDialogProps = {
  booking: ExportBooking | null;
  fetchTransportationCoordinators: () => Promise<User[] | undefined>;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
};

export function AssignExportBookingDialog({ booking, fetchTransportationCoordinators, onClose, onChanged }: AssignExportBookingDialogProps) {
  return (
    <Dialog open={booking !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg gap-6 p-0 text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        {booking && (
          <AssignCoordinatorsForm
            key={exportBookingKey(booking)}
            title="Assign Export Booking"
            intro="Every Transportation Coordinator you assign can request drop-offs for this booking's cargo units once they accept."
            details={<BookingDetails booking={booking} />}
            initialAssignments={booking.assignments}
            assign={async (emails) => (await assignExportBooking(keyOf(booking), emails)).assignments}
            remove={async (email) => (await removeExportBookingAssignment(keyOf(booking), email)).assignments}
            subject={`booking ${booking.bookingNumber}`}
            removeHint="Remove this Transportation Coordinator from the booking."
            fetchTransportationCoordinators={fetchTransportationCoordinators}
            onClose={onClose}
            onChanged={onChanged}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

const keyOf = (b: ExportBooking): ExportBookingKey => ({ terminalId: b.terminalId, bookingNumber: b.bookingNumber });

const localText = (value: string | null) => (value ? new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "—");

function BookingDetails({ booking }: { booking: ExportBooking }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 rounded-lg border bg-muted/30 p-3 text-xs">
      <dt className="text-muted-foreground">Booking Number</dt>
      <dd className="font-mono">{booking.bookingNumber}</dd>
      <dt className="text-muted-foreground">Terminal</dt>
      <dd>{booking.terminalName}</dd>
      <dt className="text-muted-foreground">Vessel</dt>
      <dd>
        {booking.vesselName ?? "—"}
        {booking.outboundVoyageNumber ? `, voyage ${booking.outboundVoyageNumber}` : ""}
      </dd>
      <dt className="text-muted-foreground">Shipping Line</dt>
      <dd>{booking.shippingLine ?? "—"}</dd>
      <dt className="text-muted-foreground">Cargo Units</dt>
      <dd>
        {booking.cargoUnits.length}
        {booking.lineItems.length ? ` (${booking.lineItems.map((li) => `${li.type} ${li.quantity}`).join(", ")})` : ""}
      </dd>
      <dt className="text-muted-foreground">Receive From</dt>
      <dd>{localText(booking.beginReceiveDate)}</dd>
      <dt className="text-muted-foreground">Vessel ETD</dt>
      <dd>{localText(booking.vesselEtdDate)}</dd>
    </dl>
  );
}

// ---- Transportation Coordinator -----------------------------------------------------------------------------

// The bookings BCOs assigned to the TC: accept or decline each once. Requesting drop-offs comes with X-3; Ongoing
// and Completed show their example drop-offs meanwhile.
export function TcExportTabs({ refreshKey }: { refreshKey?: number }) {
  const { bookings, loaded, error, reload } = useExportBookings(refreshKey);
  const viewing = useOpenBooking(bookings);
  const [declining, setDeclining] = useState<ExportBooking | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Declined bookings drop off the list, as declined Bills of Lading do.
  const rows = useMemo(() => toBookingRows(bookings.filter((b) => b.assignments.some((a) => a.status !== "DECLINED"))), [bookings]);
  const ongoing = useDropOffRows(bookings, PARTY_STAGES.ongoing);
  const completed = useDropOffRows(bookings, PARTY_STAGES.completed);

  const respond = useCallback(
    async (b: ExportBooking, decision: "ACCEPT" | "DECLINE") => {
      setBusyKey(exportBookingKey(b));
      try {
        await respondExportBookingAssignment(keyOf(b), decision);
        toast.success(decision === "ACCEPT" ? `Booking ${b.bookingNumber} accepted` : `Booking ${b.bookingNumber} declined`);
        setDeclining(null);
        await reload();
      } catch (e) {
        toast.error((e as Error).message || "Your answer couldn't be saved. Please try again.");
      } finally {
        setBusyKey(null);
      }
    },
    [reload]
  );

  const columns = useMemo(
    () => tcBookingColumns(viewing.open, { accept: (b) => respond(b, "ACCEPT"), decline: setDeclining, busyKey }),
    [viewing.open, respond, busyKey]
  );

  return (
    <>
      <LoadState loaded={loaded} error={error} />
      <StageTabs tabs={partyTabs(<DataTable columns={columns} data={rows} searchPlaceholder={SEARCH} />, ongoing, completed, "tc")} />
      <BookingUnitsDialog booking={viewing.booking} onClose={viewing.close} />
      <DeclineBookingDialog
        booking={declining}
        busy={declining !== null && busyKey === exportBookingKey(declining)}
        onClose={() => setDeclining(null)}
        onDecline={() => declining && respond(declining, "DECLINE")}
      />
    </>
  );
}

export type BookingActions = {
  accept: (b: ExportBooking) => void;
  decline: (b: ExportBooking) => void;
  busyKey: string | null;
};

export function tcBookingColumns(onView: (b: ExportBooking) => void, actions: BookingActions): ColumnDef<BookingRow>[] {
  return [
    bookingNumberColumn,
    bookingBcoColumn,
    bookingUnitsColumn(onView),
    receiveFromColumn,
    vesselEtdColumn,
    {
      id: "assignment",
      header: "Assignment",
      cell: ({ row }) => {
        const mine = row.original.booking.assignments[0];
        return mine ? <BlAssignmentBadge status={mine.status} /> : null;
      },
    },
    {
      id: "actions",
      header: () => <div className="text-center">Actions</div>,
      cell: ({ row }) => <BookingAnswer booking={row.original.booking} actions={actions} />,
    },
  ];
}

export function BookingAnswer({ booking, actions }: { booking: ExportBooking; actions: BookingActions }) {
  const mine = booking.assignments[0];
  if (mine?.status !== "PENDING" || booking.canceledDate) return null;
  const busy = actions.busyKey === exportBookingKey(booking);
  return (
    <div className="flex justify-center gap-2">
      <Button size="sm" className="bg-green-600 hover:bg-green-600/90" disabled={busy} onClick={() => actions.accept(booking)}>
        <Check className="inline-block h-4 w-4" />
        Accept
      </Button>
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => actions.decline(booking)}>
        <XIcon className="inline-block h-4 w-4" />
        Decline
      </Button>
    </div>
  );
}

export function DeclineBookingDialog({
  booking,
  busy,
  onClose,
  onDecline,
}: {
  booking: ExportBooking | null;
  busy: boolean;
  onClose: () => void;
  onDecline: () => void;
}) {
  return (
    <Dialog open={booking !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-md gap-6 p-0 text-left">
        <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
          <DialogTitle className="text-lg">Decline Export Booking</DialogTitle>
        </DialogHeader>
        <div className="px-4 flex items-center gap-4">
          <span className="inline-flex shrink-0 rounded-full p-3 bg-red-100">
            <CircleX className="size-6 stroke-red-600" />
          </span>
          <div className="text-xs leading-5 text-muted-foreground">
            <p className="font-semibold text-gray-900">Decline booking {booking?.bookingNumber}?</p>
            <p>You won't be able to request drop-offs for it. The BCO sees that you declined and can assign it to you again.</p>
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

// ---- Terminal Operator --------------------------------------------------------------------------------------

// The bookings and drop-offs for the TO's terminals, read-only until X-3 adds Accept, Modify and Record Outcome.
export function ToExportTabs({ refreshKey }: { refreshKey?: number }) {
  const { bookings, loaded, error } = useExportBookings(refreshKey);
  const viewing = useOpenBooking(bookings);
  const rows = useMemo(() => toBookingRows(bookings), [bookings]);
  const requested = useDropOffRows(bookings, OPERATOR_STAGES.requested);
  const modification = useDropOffRows(bookings, OPERATOR_STAGES.modification);
  const ongoing = useDropOffRows(bookings, OPERATOR_STAGES.ongoing);
  const completed = useDropOffRows(bookings, OPERATOR_STAGES.completed);
  const columns = useMemo<ColumnDef<BookingRow>[]>(
    () => [bookingNumberColumn, bookingBcoColumn, bookingUnitsColumn(viewing.open), receiveFromColumn, vesselEtdColumn, coordinatorsColumn],
    [viewing.open]
  );

  return (
    <>
      <LoadState loaded={loaded} error={error} />
      <StageTabs
        tabs={[
          { value: "upcoming", label: "Upcoming", content: <DataTable columns={columns} data={rows} searchPlaceholder={SEARCH} /> },
          { value: "requested", label: "Requested", content: <DropOffTable rows={requested} columnIds={DROP_OFF_TABLES.requested} /> },
          { value: "modification", label: "Modification Requested", content: <DropOffTable rows={modification} columnIds={DROP_OFF_TABLES.modification} /> },
          { value: "ongoing", label: "Ongoing", content: <DropOffTable rows={ongoing} columnIds={DROP_OFF_TABLES.operatorOngoing} /> },
          { value: "completed", label: "Completed", content: <DropOffTable rows={completed} columnIds={DROP_OFF_TABLES.operatorCompleted} /> },
        ]}
      />
      <BookingUnitsDialog booking={viewing.booking} onClose={viewing.close} />
    </>
  );
}
