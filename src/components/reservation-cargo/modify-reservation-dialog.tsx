import { useEffect, useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { DateTimePicker } from "./date-time-picker";
import { DescribedUnitPicker } from "./described-unit-picker";
import { GangMultiSelect } from "./gang-select";
import {
  EquipmentTypeOption,
  GangOption,
  listEquipmentTypesForTerminal,
  listGangAvailability,
  modifyReservation,
  ReservationForReview,
} from "./reservation-manager-client";
import { equipmentLabel, formatDuration, formatReservationTime } from "./reservation-format";
import { ReviewRequestSummary, UnitProblemsNote } from "./review-request-summary";

const MAX_DURATION_MINS = 1440;
const MAX_EQUIPMENT_TYPES = 5;

type ModifyReservationDialogProps = {
  reservation: ReservationForReview | null;
  // Active gangs at the reservation's terminal.
  gangs: GangOption[];
  onClose: () => void;
  onDone: () => void | Promise<void>;
};

// I-4 Modify ("approve with modification"): the TO changes the time and/or equipment (and can add more equipment
// types), sets the duration, assigns one or more gangs and accepts in one step.
export function ModifyReservationDialog({ reservation, gangs, onClose, onDone }: ModifyReservationDialogProps) {
  return (
    <Dialog open={reservation !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-[560px] text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        {/* Keyed so the form starts fresh for each reservation. */}
        {reservation && (
          <ModifyForm key={reservation.reservationId} reservation={reservation} gangs={gangs} onClose={onClose} onDone={onDone} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function isValidDuration(value: string) {
  const mins = Number(value);
  return value.trim() !== "" && Number.isInteger(mins) && mins >= 1 && mins <= MAX_DURATION_MINS;
}

function ModifyForm({
  reservation,
  gangs,
  onClose,
  onDone,
}: { reservation: ReservationForReview } & Omit<ModifyReservationDialogProps, "reservation">) {
  const originalStart = useMemo(() => new Date(reservation.startAt), [reservation.startAt]);
  const originalTypes = useMemo(() => reservation.equipment.map((e) => e.equipmentType), [reservation.equipment]);
  const [startAt, setStartAt] = useState<Date | undefined>(originalStart);
  // "" marks a row the TO added but hasn't chosen yet.
  const [equipmentTypes, setEquipmentTypes] = useState<string[]>(originalTypes);
  // Kept as text so the TO can clear and retype the field.
  const [durationText, setDurationText] = useState(String(reservation.durationMins));
  const [gangIds, setGangIds] = useState<string[]>([]);
  const [cargoUnitIDs, setCargoUnitIDs] = useState<string[]>([]);
  const [options, setOptions] = useState<EquipmentTypeOption[]>([]);
  const [optionsError, setOptionsError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Offline gangs for the window being saved; starts with the requested window's, re-checked when it changes.
  const [offlineGangs, setOfflineGangs] = useState<Record<string, string>>(reservation.offlineGangs);
  const [isCheckingGangs, setIsCheckingGangs] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listEquipmentTypesForTerminal(reservation.terminalId)
      .then((items) => !cancelled && setOptions(items))
      .catch((error: Error) => !cancelled && setOptionsError(error.message));
    return () => {
      cancelled = true;
    };
  }, [reservation.terminalId]);

  const optionFor = (type: string) => options.find((o) => o.equipmentType === type);
  const labelFor = (type: string) =>
    optionFor(type)?.label || reservation.equipment.find((e) => e.equipmentType === type)?.label || type;

  // With one equipment type the duration follows that type's default; with more, the TO must enter it.
  function applyEquipment(next: string[]) {
    setEquipmentTypes(next);
    const chosen = next.filter(Boolean);
    if (next.length === 1 && chosen.length === 1) {
      const option = optionFor(chosen[0]);
      if (option && (equipmentTypes.length > 1 || chosen[0] !== equipmentTypes[0])) setDurationText(String(option.defaultDurationMins));
    } else if (next.length > 1 && equipmentTypes.length <= 1) {
      setDurationText("");
    }
  }

  const chosenTypes = equipmentTypes.filter(Boolean);
  const equipmentComplete = chosenTypes.length > 0 && chosenTypes.length === equipmentTypes.length;
  const multiType = equipmentTypes.length > 1;
  const durationValid = isValidDuration(durationText);
  const durationMins = durationValid ? Number(durationText) : undefined;

  const timeChanged = Boolean(startAt) && startAt!.getTime() !== originalStart.getTime();
  const equipmentChanged =
    equipmentComplete && (chosenTypes.length !== originalTypes.length || chosenTypes.some((t) => !originalTypes.includes(t)));
  const durationChanged = durationMins !== undefined && durationMins !== reservation.durationMins;
  const changes: string[] = [];
  if (timeChanged) changes.push(`Time: ${formatReservationTime(originalStart)} → ${formatReservationTime(startAt!)}`);
  if (equipmentChanged) changes.push(`Equipment: ${equipmentLabel(reservation)} → ${chosenTypes.map(labelFor).join(", ")}`);
  if (durationChanged) changes.push(`Duration: ${formatDuration(reservation.durationMins)} → ${formatDuration(durationMins!)}`);

  // Re-check gang outages whenever the window (time or duration) changes.
  const windowStart = startAt?.toISOString();
  const windowEnd = startAt && durationMins !== undefined ? new Date(startAt.getTime() + durationMins * 60_000).toISOString() : undefined;
  useEffect(() => {
    if (!windowStart || !windowEnd) return;
    if (windowStart === reservation.startAt && windowEnd === reservation.endAt) {
      setOfflineGangs(reservation.offlineGangs);
      return;
    }
    let cancelled = false;
    setIsCheckingGangs(true);
    listGangAvailability(reservation.terminalId, windowStart, windowEnd)
      .then((offline) => {
        if (cancelled) return;
        setOfflineGangs(offline);
        setGangIds((ids) => ids.filter((id) => !offline[id]));
      })
      .catch((error: Error) => !cancelled && toast.error(`Couldn't check gang availability: ${error.message}`))
      .finally(() => !cancelled && setIsCheckingGangs(false));
    return () => {
      cancelled = true;
    };
  }, [windowStart, windowEnd, reservation.terminalId, reservation.startAt, reservation.endAt, reservation.offlineGangs]);

  const described = reservation.describedUnits;
  const unitsPicked = !described || cargoUnitIDs.length === described.quantity;
  const canSave =
    Boolean(startAt) &&
    equipmentComplete &&
    durationValid &&
    changes.length > 0 &&
    gangIds.length > 0 &&
    unitsPicked &&
    !reservation.unitProblems?.length &&
    !isCheckingGangs &&
    !isSubmitting;

  async function handleSave() {
    if (!canSave || !startAt) return;
    setIsSubmitting(true);
    try {
      await modifyReservation({
        reservationId: reservation.reservationId,
        startAt: startAt.toISOString(),
        equipmentTypes: chosenTypes,
        durationMins,
        gangIds,
        ...(described ? { cargoUnitIDs } : {}),
      });
      toast.success(`Reservation ${reservation.confirmationCode} changed and accepted`);
      await onDone();
    } catch (error) {
      toast.error((error as Error).message || "The reservation couldn't be changed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const unusedOptions = (current: string) => options.filter((o) => o.equipmentType === current || !equipmentTypes.includes(o.equipmentType));

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-lg font-semibold">Modify Reservation Request</DialogTitle>
        <DialogDescription className="text-xs leading-5">
          Change the time or equipment, assign gangs, and accept the request in one step.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-5 py-2 min-h-0 overflow-y-auto">
        <UnitProblemsNote reservation={reservation} />
        <ReviewRequestSummary reservation={reservation} />

        <div className="flex items-center gap-3">
          <span className="text-sm font-medium w-[110px]">New Time</span>
          <DateTimePicker initialValue={originalStart} onChange={setStartAt} />
        </div>

        <div className="grid grid-cols-[110px_1fr] items-start gap-x-3 gap-y-3">
          <span className="text-sm font-medium pt-2">Equipment</span>
          <div className="grid gap-2">
            {equipmentTypes.map((type, i) => (
              <div key={i} className="flex items-center gap-2">
                <Select
                  value={type || undefined}
                  onValueChange={(value) => applyEquipment(equipmentTypes.map((t, j) => (j === i ? value : t)))}
                  disabled={options.length === 0}
                >
                  <SelectTrigger className="w-[240px]">
                    {/* No children: Radix shows the chosen item's own label (see gang-select history: children that
                        go from undefined to a name on the first pick render blank). */}
                    <SelectValue placeholder={optionsError ? "Equipment unavailable" : options.length ? "Select equipment" : "Loading equipment…"} />
                  </SelectTrigger>
                  <SelectContent>
                    {unusedOptions(type).map((o) => (
                      <SelectItem key={o.equipmentType} value={o.equipmentType}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {equipmentTypes.length > 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove ${type ? labelFor(type) : "equipment"}`}
                    onClick={() => applyEquipment(equipmentTypes.filter((_, j) => j !== i))}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            ))}
            {equipmentTypes.length < Math.min(MAX_EQUIPMENT_TYPES, options.length) && (
              <Button variant="outline" size="sm" className="w-fit" onClick={() => applyEquipment([...equipmentTypes, ""])}>
                <Plus className="h-4 w-4" />
                Add equipment
              </Button>
            )}
          </div>

          <span className="text-sm font-medium pt-2">
            Duration {multiType && <span className="text-red-600">*</span>}
          </span>
          <div>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_DURATION_MINS}
                step={5}
                value={durationText}
                onChange={(e) => setDurationText(e.target.value)}
                className="w-24"
                aria-label="Visit duration in minutes"
              />
              <span className="text-sm text-muted-foreground">minutes</span>
            </div>
            <p className={`mt-1 text-xs ${durationText === "" || durationValid ? "text-muted-foreground" : "text-red-600"}`}>
              {durationText !== "" && !durationValid
                ? `Enter whole minutes from 1 to ${MAX_DURATION_MINS}.`
                : multiType
                  ? "Enter how long the visit takes with all of this equipment."
                  : chosenTypes[0] && optionFor(chosenTypes[0])
                    ? `Default for ${labelFor(chosenTypes[0])}: ${formatDuration(optionFor(chosenTypes[0])!.defaultDurationMins)}`
                    : ""}
            </p>
          </div>

          <span className="text-sm font-medium pt-2">
            Gangs <span className="text-red-600">*</span>
          </span>
          <div className="grid gap-1">
            <GangMultiSelect gangs={gangs} equipmentTypes={chosenTypes} value={gangIds} onChange={setGangIds} offlineGangs={offlineGangs} />
            {isCheckingGangs && <span className="text-xs text-muted-foreground">Checking gang availability for the new time…</span>}
          </div>
        </div>
        {optionsError && <p className="text-xs text-red-600">{optionsError}</p>}

        {described && <DescribedUnitPicker described={described} value={cargoUnitIDs} onChange={setCargoUnitIDs} />}

        <div className="rounded-lg border bg-muted/40 p-3 text-xs leading-5">
          {changes.length ? (
            <>
              <p className="font-semibold mb-1">Changes</p>
              <ul className="list-disc pl-4">
                {changes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <p className="mt-2 text-muted-foreground">
                Saving accepts the reservation with these changes. The Transportation Coordinator will see it was changed by the terminal.
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">Change the time, equipment or duration. To accept the request as it is, use Accept instead.</p>
          )}
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
        <Button onClick={handleSave} disabled={!canSave}>
          {isSubmitting ? "Saving…" : "Save and Accept"}
        </Button>
      </DialogFooter>
    </>
  );
}
