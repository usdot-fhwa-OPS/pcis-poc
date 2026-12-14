import { useState } from "react";
import { toast } from "sonner";
import { CircleCheckBig, Info } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { ActiveReservation, EquipmentUnitOption, GangOption, reviewReservationChange } from "./reservation-manager-client";
import { GangMultiSelect } from "./gang-select";
import { EquipmentUnitSelect } from "./equipment-unit-select";
import { formatReservationTime, unitsCoverEquipment } from "./reservation-format";
import { VisitSummary } from "./review-request-summary";

type AcceptChangeDialogProps = {
  // A confirmed visit with a change waiting (visit.changeRequest).
  visit: ActiveReservation | null;
  // Active gangs and equipment units at the visit's terminal.
  gangs: GangOption[];
  equipmentUnits: EquipmentUnitOption[];
  onClose: () => void;
  onDone: () => void | Promise<void>;
};

// I-7 Accept: the visit moves to the time the Transportation Coordinator asked for. The new time can need other gangs
// and units, so the TO assigns them again, starting from the ones the visit has (minus any offline at the new time).
export function AcceptChangeDialog({ visit, gangs, equipmentUnits, onClose, onDone }: AcceptChangeDialogProps) {
  return (
    <Dialog open={visit !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg gap-6 p-0 text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        {/* Keyed so the form starts fresh for each visit. */}
        {visit?.changeRequest && (
          <AcceptChangeForm key={visit.reservationId} visit={visit} gangs={gangs} equipmentUnits={equipmentUnits} onClose={onClose} onDone={onDone} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AcceptChangeForm({ visit, gangs, equipmentUnits, onClose, onDone }: { visit: ActiveReservation } & Omit<AcceptChangeDialogProps, "visit">) {
  const change = visit.changeRequest!;
  const offlineGangs = change.offlineGangs ?? {};
  const offlineUnits = change.offlineEquipmentUnits ?? {};
  // Older API versions don't send these; treat them as empty.
  const equipment = visit.equipment ?? [];
  const assignedGangs = visit.gangs ?? [];
  const assignedUnits = visit.equipmentUnits ?? [];
  const equipmentTypes = equipment.map((e) => e.equipmentType);
  const labelFor = (type: string) => equipment.find((e) => e.equipmentType === type)?.label || type;

  const [gangIds, setGangIds] = useState<string[]>(() =>
    assignedGangs.map((g) => g.gangId).filter((id) => gangs.some((g) => g.gangId === id) && !offlineGangs[id])
  );
  const [equipmentUnitIds, setEquipmentUnitIds] = useState<string[]>(() =>
    assignedUnits
      .map((u) => u.unitId)
      .filter((id) => {
        const unit = equipmentUnits.find((u) => u.unitId === id);
        return unit && unit.inService && !offlineUnits[id] && equipmentTypes.includes(unit.equipmentType);
      })
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  // An older visit may have no equipment type on record: then there are no units to assign.
  const unitsAssigned = equipmentTypes.length === 0 || unitsCoverEquipment(equipmentUnits, equipmentUnitIds, equipmentTypes);
  const canAccept = unitsAssigned && gangIds.length > 0 && !isSubmitting;
  const lostGangs = assignedGangs.filter((g) => offlineGangs[g.gangId]);
  const lostUnits = assignedUnits.filter((u) => offlineUnits[u.unitId]);

  async function handleAccept() {
    if (!canAccept) return;
    setIsSubmitting(true);
    try {
      await reviewReservationChange({ reservationId: visit.reservationId, decision: "ACCEPT", gangIds, equipmentUnitIds });
      toast.success(`Reservation ${visit.confirmationCode} moved to ${formatReservationTime(change.startAt)}`);
      await onDone();
    } catch (error) {
      toast.error((error as Error).message || "The change couldn't be accepted. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
        <DialogTitle className="text-lg">Accept Modification</DialogTitle>
      </DialogHeader>
      <div className="px-4 min-h-0 overflow-y-auto grid gap-5">
        <div className="flex items-center gap-4">
          <span className="inline-flex shrink-0 rounded-full p-1.5 bg-green-100">
            <CircleCheckBig className="size-4 stroke-green-600" />
          </span>
          <p className="text-xs leading-5 text-muted-foreground">
            Reservation {visit.confirmationCode} will move from {formatReservationTime(visit.startAt)} to{" "}
            {formatReservationTime(change.startAt)}
            {change.overtimeAccepted ? ", with the overtime charges the Transportation Coordinator accepted" : ""}.
          </p>
        </div>

        <VisitSummary visit={visit} showChange />

        {(lostGangs.length > 0 || lostUnits.length > 0) && (
          <div className="flex gap-2 rounded-md border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
            <Info className="size-4 shrink-0 mt-0.5 stroke-blue-600" />
            <p>
              {[...lostGangs.map((g) => g.name), ...lostUnits.map((u) => u.name)].join(", ")}{" "}
              {lostGangs.length + lostUnits.length === 1 ? "is" : "are"} offline at the new time. Pick another to replace{" "}
              {lostGangs.length + lostUnits.length === 1 ? "it" : "them"}.
            </p>
          </div>
        )}

        {equipmentTypes.length > 0 && (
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
              offlineUnits={offlineUnits}
            />
            <p className="text-xs text-muted-foreground">
              Pick one or more {equipmentTypes.map(labelFor).join(" and ")} units for the new time.
            </p>
          </div>
        )}

        <div className="grid gap-2 pb-2">
          <p className="text-sm font-semibold">
            Gangs <span className="text-red-600">*</span>
          </p>
          <GangMultiSelect gangs={gangs} equipmentTypes={equipmentTypes} value={gangIds} onChange={setGangIds} offlineGangs={offlineGangs} />
          <p className="text-xs text-muted-foreground">Pick one or more gangs for the new time.</p>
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
