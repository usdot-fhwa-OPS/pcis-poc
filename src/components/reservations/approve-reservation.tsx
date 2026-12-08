import { useState } from "react";
import { toast } from "sonner";
import { CircleCheckBig } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { acceptReservation, EquipmentUnitOption, GangOption, ReservationForReview } from "../reservation-cargo/reservation-manager-client";
import { GangMultiSelect } from "../reservation-cargo/gang-select";
import { EquipmentUnitSelect } from "../reservation-cargo/equipment-unit-select";
import { DescribedUnitPicker } from "../reservation-cargo/described-unit-picker";
import { formatReservationTime, unitsCoverEquipment } from "../reservation-cargo/reservation-format";
import { ReviewRequestSummary, UnitProblemsNote } from "../reservation-cargo/review-request-summary";

type AcceptReservationDialogProps = {
  reservation: ReservationForReview | null;
  // Active gangs at the reservation's terminal.
  gangs: GangOption[];
  // Active equipment units at the reservation's terminal.
  equipmentUnits: EquipmentUnitOption[];
  onClose: () => void;
  onDone: () => void | Promise<void>;
};

// I-4 Accept: the TO approves the request as it was made and assigns one or more equipment units (of the requested
// equipment) and one or more gangs to the visit. For a
// "Describe units" request they also pick which units go out. TWIC is always required, so there's no question.
export function AcceptReservationDialog({ reservation, gangs, equipmentUnits, onClose, onDone }: AcceptReservationDialogProps) {
  return (
    <Dialog open={reservation !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg gap-6 p-0 text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        {/* Keyed so the form starts fresh for each reservation. */}
        {reservation && <AcceptForm key={reservation.reservationId} reservation={reservation} gangs={gangs} equipmentUnits={equipmentUnits} onClose={onClose} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function AcceptForm({
  reservation,
  gangs,
  equipmentUnits,
  onClose,
  onDone,
}: { reservation: ReservationForReview } & Omit<AcceptReservationDialogProps, "reservation">) {
  const [gangIds, setGangIds] = useState<string[]>([]);
  const [equipmentUnitIds, setEquipmentUnitIds] = useState<string[]>([]);
  const [cargoUnitIDs, setCargoUnitIDs] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const described = reservation.describedUnits;
  const unitsPicked = !described || cargoUnitIDs.length === described.quantity;
  const stale = (reservation.unitProblems?.length ?? 0) > 0;
  const equipmentTypes = reservation.equipment.map((e) => e.equipmentType);
  const labelFor = (type: string) => reservation.equipment.find((e) => e.equipmentType === type)?.label || type;
  const unitsAssigned = unitsCoverEquipment(equipmentUnits, equipmentUnitIds, equipmentTypes);
  const canAccept = unitsAssigned && gangIds.length > 0 && unitsPicked && !stale && !isSubmitting;

  async function handleAccept() {
    if (!canAccept) return;
    setIsSubmitting(true);
    try {
      await acceptReservation({
        reservationId: reservation.reservationId,
        gangIds,
        equipmentUnitIds,
        ...(described ? { cargoUnitIDs } : {}),
      });
      toast.success(`Reservation ${reservation.confirmationCode} confirmed`);
      await onDone();
    } catch (error) {
      toast.error((error as Error).message || "The reservation couldn't be confirmed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
        <DialogTitle className="text-lg">Accept Reservation</DialogTitle>
      </DialogHeader>
      <div className="px-4 min-h-0 overflow-y-auto grid gap-5">
        <div className="flex items-start gap-4">
          <span className="inline-flex shrink-0 rounded-full p-3 bg-green-100">
            <CircleCheckBig className="size-6 stroke-green-600" />
          </span>
          <p className="text-gray-600">
            Accept this request as it was made? It will be confirmed for {formatReservationTime(reservation.startAt)} and move to the
            Ongoing tab. The Transportation Coordinator will be notified.
          </p>
        </div>

        <UnitProblemsNote reservation={reservation} />
        <ReviewRequestSummary reservation={reservation} />

        {described && <DescribedUnitPicker described={described} value={cargoUnitIDs} onChange={setCargoUnitIDs} />}

        <div className="grid gap-2">
          <p className="text-sm font-semibold">
            Units <span className="text-red-600">*</span>
          </p>
          <EquipmentUnitSelect
            units={equipmentUnits}
            equipmentTypes={equipmentTypes}
            labelFor={labelFor}
            value={equipmentUnitIds}
            onChange={setEquipmentUnitIds}
            offlineUnits={reservation.offlineEquipmentUnits}
          />
          <p className="text-xs text-muted-foreground">
            Pick one or more {equipmentTypes.map(labelFor).join(" and ")} units for this visit.
          </p>
        </div>

        <div className="grid gap-2 pb-2">
          <p className="text-sm font-semibold">
            Gangs <span className="text-red-600">*</span>
          </p>
          <GangMultiSelect
            gangs={gangs}
            equipmentTypes={equipmentTypes}
            value={gangIds}
            onChange={setGangIds}
            offlineGangs={reservation.offlineGangs}
          />
          <p className="text-xs text-muted-foreground">Pick one or more gangs for this visit.</p>
        </div>
      </div>
      <DialogFooter className="mx-0 mb-0">
        <Button variant="outline" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
        <Button className="bg-green-600 hover:bg-green-600/90" onClick={handleAccept} disabled={!canAccept}>
          {isSubmitting ? "Accepting…" : "Yes, Accept"}
        </Button>
      </DialogFooter>
    </>
  );
}
