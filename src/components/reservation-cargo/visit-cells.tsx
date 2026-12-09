import { ReactNode, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "../ui/button";
import { ReservationStatusBadge } from "../reservations/reservation-status";
import { useActiveReservations, useUnitVisits } from "./active-reservations-context";
import { ChangeReservationDialog } from "./change-reservation-dialog";
import { RecordOutcomeDialog } from "./record-outcome-dialog";
import { VisitClosedNote, VisitStatusBadge } from "./visit-status";

// Ongoing-table cells for one cargo unit row. A unit on a visit from the Reservations tables (I-6 to I-8) shows that
// visit's status and actions; any other row (older data not yet moved over) keeps the old badge and actions.

type UnitRow = {
  cargoUnitID: string;
  reservationDate?: string;
  reservationTime?: string;
  reservationStatus?: string;
};

function LegacyStatus({ unit }: { unit: UnitRow }) {
  return (
    <ReservationStatusBadge
      reservationDate={unit.reservationDate}
      reservationTime={unit.reservationTime}
      reservationStatus={unit.reservationStatus}
    />
  );
}

// Status for any role: the visit's state, or the old badge.
export function VisitStatusCell({ unit }: { unit: UnitRow }) {
  const ctx = useActiveReservations();
  const { active } = useUnitVisits(unit.cargoUnitID);
  if (active && ctx) return <VisitStatusBadge visit={active} viewer={ctx.viewer} />;
  return <LegacyStatus unit={unit} />;
}

// The visit's state when the unit is on one here, else `fallback` (a table's own old status display).
export function VisitStatusOr({ cargoUnitID, fallback }: { cargoUnitID: string; fallback: ReactNode }) {
  const ctx = useActiveReservations();
  const { active } = useUnitVisits(cargoUnitID);
  if (active && ctx) return <VisitStatusBadge visit={active} viewer={ctx.viewer} />;
  return <>{fallback}</>;
}

// TC status column: Reserve when the unit is free (with why its last visit ended, if it did), else the visit's state.
export function CoordinatorStatusCell({ unit, reserve }: { unit: UnitRow; reserve: ReactNode }) {
  const { closed } = useUnitVisits(unit.cargoUnitID);
  if (unit.reservationStatus === "Pending Reservation") {
    return (
      <div className="grid justify-items-center">
        {reserve}
        {closed && <VisitClosedNote visit={closed} />}
      </div>
    );
  }
  return <VisitStatusCell unit={unit} />;
}

function PencilButton({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick?: () => void }) {
  return (
    <Button variant="ghost" className="p-2" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <Pencil />
    </Button>
  );
}

// TO: record the outcome or reschedule. `legacy` is the old Record Outcome cell, for rows with no visit here.
export function OperatorOutcomeCell({ unit, legacy }: { unit: UnitRow; legacy: ReactNode }) {
  const ctx = useActiveReservations();
  const { active } = useUnitVisits(unit.cargoUnitID);
  const [open, setOpen] = useState(false);
  if (!active) return <>{legacy}</>;
  return (
    <div className="text-center">
      <PencilButton label={`Update reservation ${active.confirmationCode}`} onClick={() => setOpen(true)} />
      <RecordOutcomeDialog
        visit={open ? active : null}
        onClose={() => setOpen(false)}
        onDone={async () => {
          setOpen(false);
          await ctx?.refresh();
        }}
      />
    </div>
  );
}

// TC: change or cancel their reservation. Disabled (not clickable) until a reservation has been made and confirmed.
// `legacy` is the old modify dialog, for older Pending Pick Up rows that have no visit here.
export function CoordinatorModifyCell({ unit, legacy }: { unit: UnitRow; legacy: ReactNode }) {
  const ctx = useActiveReservations();
  const { active } = useUnitVisits(unit.cargoUnitID);
  const [open, setOpen] = useState(false);
  if (active) {
    return (
      <div className="text-center">
        <PencilButton label={`Change reservation ${active.confirmationCode}`} onClick={() => setOpen(true)} />
        <ChangeReservationDialog
          visit={open ? active : null}
          onClose={() => setOpen(false)}
          onDone={async () => {
            setOpen(false);
            await ctx?.refresh();
          }}
        />
      </div>
    );
  }
  const legacyVisit = unit.reservationStatus === "Pending Pick Up" || unit.reservationStatus === "Late for Pick Up";
  if (legacyVisit && ctx?.loaded) return <>{legacy}</>;
  return (
    <div className="text-center">
      <PencilButton label="No reservation to change yet" disabled />
    </div>
  );
}
