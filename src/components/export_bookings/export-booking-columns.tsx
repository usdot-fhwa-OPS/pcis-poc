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
import { ExportBooking } from "./export-booking-client";

// Shared by the BCO's, the Transportation Coordinator's and the Terminal Operator's export tables (and Home).
// One row per booking; the row keeps the booking, so the search box matches its number, vessel and every unit ID.
export type BookingRow = { booking: ExportBooking; bookingNumber: string };

export const toBookingRows = (bookings: ExportBooking[]): BookingRow[] =>
  bookings.map((booking) => ({ booking, bookingNumber: booking.bookingNumber }));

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

export const vesselColumn: ColumnDef<BookingRow> = {
  id: "vessel",
  header: "Vessel",
  cell: ({ row }) => {
    const b = row.original.booking;
    return (
      <div className="whitespace-nowrap">
        <p>{b.vesselName ?? "—"}</p>
        <p className="text-xs text-gray-500">
          {[b.outboundVoyageNumber && `Voyage ${b.outboundVoyageNumber}`, b.shippingLine].filter(Boolean).join(" · ")}
        </p>
      </div>
    );
  },
};

// "40 units", the first IDs, the line items ("Ro-Ro 40 · Breakbulk 20") and View all.
export function bookingUnitsColumn(onView: (b: ExportBooking) => void): ColumnDef<BookingRow> {
  return {
    id: "cargoUnits",
    header: "Cargo Units",
    cell: ({ row }) => {
      const b = row.original.booking;
      return (
        <CargoUnitsSummary
          ids={b.cargoUnits.map((u) => u.cargoUnitID)}
          note={b.lineItems.map((li) => `${li.type} ${li.quantity}`).join(" · ") || undefined}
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

// Every cargo unit on a booking, searchable. Pass the latest copy of the booking so the list updates live.
export function BookingUnitsDialog({ booking, onClose }: { booking: ExportBooking | null; onClose: () => void }) {
  return (
    <CargoUnitsDialog
      open={booking !== null}
      title={`Cargo Units on ${booking?.bookingNumber ?? "this booking"}`}
      units={(booking?.cargoUnits ?? []).map((u) => ({
        cargoUnitID: u.cargoUnitID,
        cargoType: u.cargoType,
        description: u.description,
        weight: u.weight,
        weightUnit: u.weightUnit,
        hazmatClass: u.hazmatClass,
      }))}
      onClose={onClose}
    />
  );
}
