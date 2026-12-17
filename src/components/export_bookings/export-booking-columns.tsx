import { ColumnDef } from "@tanstack/react-table";
import { UserPlus } from "lucide-react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";
import { BADGE_SHAPE } from "../cargo/cargo-badge-styles";
import { BlAssignmentBadge } from "../bco_bookings/bl-assignment-badge";
import { CargoUnitsDialog, CargoUnitsSummary } from "../reservation-cargo/cargo-units-dialog";
import { NameWithEmail } from "../reservation-cargo/name-with-email";
import { DateOverTime } from "../reservation-cargo/visit-cells";
import { ExportBooking, ExportCargoUnit, ExportDropOff } from "./export-booking-client";

// Shared by the BCO's, the Transportation Coordinator's and the Terminal Operator's export tables (and Home).
// Upcoming: one row per booking that still has units to drop off (`units`); units already on a drop-off are
// counted in `onDropOffCount`. The row keeps the booking, so the search box matches its number and every unit ID.
export type BookingRow = { booking: ExportBooking; bookingNumber: string; units: ExportCargoUnit[]; onDropOffCount: number };

// Drop-off statuses that keep a unit on the drop-off (a denied, cancelled or no-show one frees it).
export const HOLDING_DROP_OFF_STATUSES: ExportDropOff["status"][] = ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "COMPLETED"];

// The drop-off each unit is on (the caller's own; a TC isn't sent other TCs').
export function unitDropOffs(booking: ExportBooking) {
  const byUnit = new Map<string, ExportDropOff>();
  for (const d of booking.dropOffs ?? []) {
    if (!HOLDING_DROP_OFF_STATUSES.includes(d.status)) continue;
    for (const id of d.cargoUnitIDs) byUnit.set(id, d);
  }
  return byUnit;
}

export function toBookingRows(bookings: ExportBooking[]): BookingRow[] {
  return bookings
    .map((booking) => {
      const taken = unitDropOffs(booking);
      const units = booking.cargoUnits.filter((u) => !taken.has(u.cargoUnitID) && !u.reservedByOther);
      return { booking, bookingNumber: booking.bookingNumber, units, onDropOffCount: booking.cargoUnits.length - units.length };
    })
    // A booking whose units are all on drop-offs leaves Upcoming (its drop-offs are in Ongoing and Completed).
    .filter((row) => row.units.length > 0 || row.booking.cargoUnits.length === 0);
}

export function CancelledBadge() {
  return <Badge className={cn(BADGE_SHAPE, "bg-red-50 hover:bg-red-50/80 text-red-700")}>Cancelled by line</Badge>;
}

export const bookingNumberColumn: ColumnDef<BookingRow> = {
  accessorKey: "bookingNumber",
  header: "Booking Number",
  cell: ({ row }) => (
    <div className="grid justify-items-start gap-2">
      <span>{row.original.bookingNumber}</span>
      {row.original.booking.canceledDate && <CancelledBadge />}
    </div>
  ),
};

export const bookingBcoColumn: ColumnDef<BookingRow> = {
  id: "bco",
  header: "BCO",
  cell: ({ row }) => <NameWithEmail name={row.original.booking.bcoName} email={row.original.booking.bcoEmail} />,
};

// "20 units to drop off", the first IDs, how many more are on a drop-off (else the line items, "Ro-Ro 40 · Breakbulk
// 20") and View all (every unit on the booking).
export function bookingUnitsColumn(onView: (b: ExportBooking) => void): ColumnDef<BookingRow> {
  return {
    id: "cargoUnits",
    header: "Cargo Units",
    cell: ({ row }) => {
      const { booking: b, units, onDropOffCount } = row.original;
      return (
        <CargoUnitsSummary
          ids={units.map((u) => u.cargoUnitID)}
          heading={`${units.length} unit${units.length === 1 ? "" : "s"} to drop off`}
          note={onDropOffCount > 0 ? `${onDropOffCount} more on a drop-off` : b.lineItems.map((li) => `${li.type} ${li.quantity}`).join(" · ") || undefined}
          total={b.cargoUnits.length}
          onView={b.cargoUnits.length ? () => onView(b) : undefined}
        />
      );
    },
  };
}

export const bookingTerminalColumn: ColumnDef<BookingRow> = {
  id: "terminal",
  header: "Terminal",
  cell: ({ row }) => row.original.booking.terminalName,
};

// The first day the terminal takes the cargo (the port's beginReceiveDate), and the vessel's departure.
export const receiveFromColumn: ColumnDef<BookingRow> = {
  id: "receiveFrom",
  header: "Receive From",
  cell: ({ row }) => <DateOverTime value={row.original.booking.beginReceiveDate} />,
};

export const vesselEtdColumn: ColumnDef<BookingRow> = {
  id: "etd",
  header: "Vessel ETD",
  cell: ({ row }) => <DateOverTime value={row.original.booking.vesselEtdDate} />,
};

export const coordinatorsColumn: ColumnDef<BookingRow> = {
  id: "transportationCoordinators",
  header: "Transportation Coordinators",
  cell: ({ row }) => {
    const list = row.original.booking.assignments;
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

export function assignBookingColumn(onAssign: (b: ExportBooking) => void): ColumnDef<BookingRow> {
  return {
    id: "assign",
    header: () => <div className="text-center">Assign</div>,
    cell: ({ row }) => {
      const b = row.original.booking;
      return (
        <div className="flex justify-center">
          <Button
            size="sm"
            variant="outline"
            disabled={Boolean(b.canceledDate)}
            title={b.canceledDate ? "The shipping line cancelled this booking." : undefined}
            onClick={() => onAssign(b)}
          >
            <UserPlus className="inline-block h-4 w-4" />
            Assign
          </Button>
        </div>
      );
    },
  };
}

export const exportUnitListRow = (u: ExportCargoUnit) => ({
  cargoUnitID: u.cargoUnitID,
  cargoType: u.cargoType,
  description: u.description,
  weight: u.weight,
  weightUnit: u.weightUnit,
  hazmatClass: u.hazmatClass,
});

const DROP_OFF_STAGE: Record<string, string> = {
  REQUESTED: "Requested",
  CONFIRMED: "Ongoing",
  IN_PROGRESS: "Ongoing",
  COMPLETED: "Dropped off",
};

// Every cargo unit on a booking, searchable, with the drop-off each is on. Pass the latest copy of the booking so
// the list updates live.
export function BookingUnitsDialog({ booking, onClose }: { booking: ExportBooking | null; onClose: () => void }) {
  const taken = booking ? unitDropOffs(booking) : new Map<string, ExportDropOff>();
  // The Reservation column shows only once some unit is on a drop-off.
  const anyTaken = taken.size > 0 || Boolean(booking?.cargoUnits.some((u) => u.reservedByOther));
  return (
    <CargoUnitsDialog
      open={booking !== null}
      title={`Cargo Units on ${booking?.bookingNumber ?? "this booking"}`}
      units={(booking?.cargoUnits ?? []).map((u) => {
        const d = taken.get(u.cargoUnitID);
        const reservation = d
          ? { title: d.confirmationCode, detail: DROP_OFF_STAGE[d.status] }
          : u.reservedByOther
            ? { title: "", detail: "Another Transportation Coordinator" }
            : null;
        return { ...exportUnitListRow(u), reservation: anyTaken ? reservation : undefined };
      })}
      onClose={onClose}
    />
  );
}
