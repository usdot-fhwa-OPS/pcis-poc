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
  bookingTerminalColumn,
  bookingUnitsColumn,
  BookingRow,
  BookingUnitsDialog,
  coordinatorsColumn,
  receiveFromColumn,
  toBookingRows,
  vesselColumn,
  vesselEtdColumn,
} from "./export-booking-columns";

const SEARCH = "Search booking number, vessel or cargo unit...";

// Dialogs keep the booking's key, not a copy, and read it from the latest list, so live updates show while open.
export function useOpenBooking(bookings: ExportBooking[]) {
  const [key, setKey] = useState<string | null>(null);
  const booking = key ? bookings.find((b) => exportBookingKey(b) === key) ?? null : null;
  const open = useCallback((b: ExportBooking) => setKey(exportBookingKey(b)), []);
  const close = useCallback(() => setKey(null), []);
  return { booking, open, close };
}

// Drop-offs are requested with X-3; until then Ongoing and Completed have nothing in them.
function NoDropOffsYet() {
  return (
    <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
      No export drop-off reservations yet.
    </p>
  );
}

function LoadState({ loaded, error }: { loaded: boolean; error?: string }) {
  return (
    <>
      {error && <p className="mb-2 text-sm text-red-600">Couldn't load your export bookings: {error}</p>}
      {!loaded && <p className="mb-2 text-sm text-gray-500">Loading export bookings…</p>}
    </>
  );
}

function StageTabs({ upcoming, extraTabs = [] }: { upcoming: React.ReactNode; extraTabs?: string[] }) {
  return (
    <Tabs defaultValue="upcoming">
      <TabsList className={TABS_LIST_CLASS}>
        <TabsTrigger value="upcoming" className={TAB_CLASS}>Upcoming</TabsTrigger>
        {extraTabs.map((t) => (
          <TabsTrigger key={t} value={t} className={TAB_CLASS}>{t}</TabsTrigger>
        ))}
        <TabsTrigger value="ongoing" className={TAB_CLASS}>Ongoing</TabsTrigger>
        <TabsTrigger value="completed" className={TAB_CLASS}>Completed</TabsTrigger>
      </TabsList>
      <TabsContent value="upcoming">{upcoming}</TabsContent>
      {[...extraTabs, "ongoing", "completed"].map((t) => (
        <TabsContent key={t} value={t}>
          <NoDropOffsYet />
        </TabsContent>
      ))}
    </Tabs>
  );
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
  const columns = useMemo<ColumnDef<BookingRow>[]>(
    () => [
      bookingNumberColumn,
      vesselColumn,
      bookingUnitsColumn(viewing.open),
      bookingTerminalColumn,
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
      <StageTabs upcoming={<DataTable columns={columns} data={rows} searchPlaceholder={SEARCH} />} />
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

// The bookings BCOs assigned to the TC: accept or decline each once. Drop-off requests come with X-3.
export function TcExportTabs({ refreshKey }: { refreshKey?: number }) {
  const { bookings, loaded, error, reload } = useExportBookings(refreshKey);
  const viewing = useOpenBooking(bookings);
  const [declining, setDeclining] = useState<ExportBooking | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Declined bookings drop off the list, as declined Bills of Lading do.
  const rows = useMemo(() => toBookingRows(bookings.filter((b) => b.assignments.some((a) => a.status !== "DECLINED"))), [bookings]);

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
      <StageTabs upcoming={<DataTable columns={columns} data={rows} searchPlaceholder={SEARCH} />} />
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
    vesselColumn,
    bookingUnitsColumn(onView),
    bookingTerminalColumn,
    receiveFromColumn,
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

// The bookings for the TO's terminals, read-only for now. Drop-off requests arrive in Requested with X-3.
export function ToExportTabs({ refreshKey }: { refreshKey?: number }) {
  const { bookings, loaded, error } = useExportBookings(refreshKey);
  const viewing = useOpenBooking(bookings);
  const rows = useMemo(() => toBookingRows(bookings), [bookings]);
  const columns = useMemo<ColumnDef<BookingRow>[]>(
    () => [
      bookingNumberColumn,
      bookingBcoColumn,
      vesselColumn,
      bookingUnitsColumn(viewing.open),
      bookingTerminalColumn,
      receiveFromColumn,
      vesselEtdColumn,
      coordinatorsColumn,
    ],
    [viewing.open]
  );

  return (
    <>
      <LoadState loaded={loaded} error={error} />
      <StageTabs
        upcoming={<DataTable columns={columns} data={rows} searchPlaceholder={SEARCH} />}
        extraTabs={["Requested", "Modification Requested"]}
      />
      <BookingUnitsDialog booking={viewing.booking} onClose={viewing.close} />
    </>
  );
}
