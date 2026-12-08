import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { DateTimePicker } from "./date-time-picker";
import { DescribedUnitPicker } from "./described-unit-picker";
import { GangMultiSelect } from "./gang-select";
import { EquipmentUnitSelect } from "./equipment-unit-select";
import {
  EquipmentTypeOption,
  EquipmentUnitOption,
  GangOption,
  listEquipmentTypesForTerminal,
  listGangAvailability,
  modifyReservation,
  ReservationForReview,
} from "./reservation-manager-client";
import { equipmentLabel, formatDuration, formatReservationTime, unitsCoverEquipment } from "./reservation-format";
import { ReviewRequestSummary, UnitProblemsNote } from "./review-request-summary";

const MAX_DURATION_MINS = 1440;

type ModifyReservationDialogProps = {
  reservation: ReservationForReview | null;
  // Active gangs at the reservation's terminal.
  gangs: GangOption[];
  // Active equipment units at the reservation's terminal.
  equipmentUnits: EquipmentUnitOption[];
  onClose: () => void;
  onDone: () => void | Promise<void>;
};

// I-4 Modify ("approve with modification"): the TO changes the time and/or the equipment type, sets the duration,
// assigns one or more units of that equipment and one or more gangs, and accepts in one step. Assigning more
// equipment means picking more units, so there's no "Add equipment".
export function ModifyReservationDialog({ reservation, gangs, equipmentUnits, onClose, onDone }: ModifyReservationDialogProps) {
  return (
    <Dialog open={reservation !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-[560px] text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        {/* Keyed so the form starts fresh for each reservation. */}
        {reservation && (
          <ModifyForm
            key={reservation.reservationId}
            reservation={reservation}
            gangs={gangs}
            equipmentUnits={equipmentUnits}
            onClose={onClose} onDone={onDone} />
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
  equipmentUnits,
  onClose,
  onDone,
}: { reservation: ReservationForReview } & Omit<ModifyReservationDialogProps, "reservation">) {
  const originalStart = useMemo(() => new Date(reservation.startAt), [reservation.startAt]);
  const originalTypes = useMemo(() => reservation.equipment.map((e) => e.equipmentType), [reservation.equipment]);
  const [startAt, setStartAt] = useState<Date | undefined>(originalStart);
  const [equipmentType, setEquipmentType] = useState<string>(originalTypes[0] ?? "");
  const [equipmentUnitIds, setEquipmentUnitIds] = useState<string[]>([]);
  // Kept as text so the TO can clear and retype the field.
  const [durationText, setDurationText] = useState(String(reservation.durationMins));
  const [gangIds, setGangIds] = useState<string[]>([]);
  const [cargoUnitIDs, setCargoUnitIDs] = useState<string[]>([]);
  const [options, setOptions] = useState<EquipmentTypeOption[]>([]);
  const [optionsError, setOptionsError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Offline gangs and units for the window being saved; start with the requested window's, re-checked when it changes.
  const [offlineGangs, setOfflineGangs] = useState<Record<string, string>>(reservation.offlineGangs);
  const [offlineUnits, setOfflineUnits] = useState<Record<string, string>>(reservation.offlineEquipmentUnits ?? {});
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

  // A new equipment type brings its default duration, and only its own units stay picked.
  function applyEquipment(next: string) {
    if (next === equipmentType) return;
    setEquipmentType(next);
    const option = optionFor(next);
    if (option) setDurationText(String(option.defaultDurationMins));
    setEquipmentUnitIds((ids) => ids.filter((id) => equipmentUnits.find((u) => u.unitId === id)?.equipmentType === next));
  }

  const chosenTypes = equipmentType ? [equipmentType] : [];
  const equipmentComplete = chosenTypes.length > 0;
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

  // Re-check gang and unit outages whenever the window (time or duration) changes.
  const windowStart = startAt?.toISOString();
  const windowEnd = startAt && durationMins !== undefined ? new Date(startAt.getTime() + durationMins * 60_000).toISOString() : undefined;
  useEffect(() => {
    if (!windowStart || !windowEnd) return;
    if (windowStart === reservation.startAt && windowEnd === reservation.endAt) {
      setOfflineGangs(reservation.offlineGangs);
      setOfflineUnits(reservation.offlineEquipmentUnits ?? {});
      return;
    }
    let cancelled = false;
    setIsCheckingGangs(true);
    listGangAvailability(reservation.terminalId, windowStart, windowEnd)
      .then(({ offlineGangs: gangsOff, offlineEquipmentUnits: unitsOff }) => {
        if (cancelled) return;
        setOfflineGangs(gangsOff);
        setGangIds((ids) => ids.filter((id) => !gangsOff[id]));
        setOfflineUnits(unitsOff);
        setEquipmentUnitIds((ids) => ids.filter((id) => !unitsOff[id]));
      })
      .catch((error: Error) => !cancelled && toast.error(`Couldn't check gang and unit availability: ${error.message}`))
      .finally(() => !cancelled && setIsCheckingGangs(false));
    return () => {
      cancelled = true;
    };
  }, [windowStart, windowEnd, reservation.terminalId, reservation.startAt, reservation.endAt, reservation.offlineGangs, reservation.offlineEquipmentUnits]);

  const described = reservation.describedUnits;
  const unitsPicked = !described || cargoUnitIDs.length === described.quantity;
  const canSave =
    Boolean(startAt) &&
    equipmentComplete &&
    durationValid &&
    changes.length > 0 &&
    unitsCoverEquipment(equipmentUnits, equipmentUnitIds, chosenTypes) &&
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
        equipmentUnitIds,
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

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-lg font-semibold">Modify Reservation Request</DialogTitle>
        <DialogDescription className="text-xs leading-5">
          Change the time or equipment, assign units and gangs, and accept the request in one step.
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
          <Select value={equipmentType || undefined} onValueChange={applyEquipment} disabled={options.length === 0}>
            <SelectTrigger className="w-[240px]">
              {/* No children: Radix shows the chosen item's own label (see gang-select history: children that
                  go from undefined to a name on the first pick render blank). */}
              <SelectValue placeholder={optionsError ? "Equipment unavailable" : options.length ? "Select equipment" : "Loading equipment…"} />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.equipmentType} value={o.equipmentType}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <span className="text-sm font-medium pt-2">
            Units <span className="text-red-600">*</span>
          </span>
          <div className="grid gap-1">
            <EquipmentUnitSelect
              units={equipmentUnits}
              equipmentTypes={chosenTypes}
              labelFor={labelFor}
              value={equipmentUnitIds}
              onChange={setEquipmentUnitIds}
              offlineUnits={offlineUnits}
            />
            {equipmentType && (
              <span className="text-xs text-muted-foreground">Pick one or more {labelFor(equipmentType)} units for this visit.</span>
            )}
          </div>

          <span className="text-sm font-medium pt-2">Duration</span>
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
                : equipmentType && optionFor(equipmentType)
                  ? `Default for ${labelFor(equipmentType)}: ${formatDuration(optionFor(equipmentType)!.defaultDurationMins)}`
                  : ""}
            </p>
          </div>

          <span className="text-sm font-medium pt-2">
            Gangs <span className="text-red-600">*</span>
          </span>
          <div className="grid gap-1">
            <GangMultiSelect gangs={gangs} equipmentTypes={chosenTypes} value={gangIds} onChange={setGangIds} offlineGangs={offlineGangs} />
            {isCheckingGangs && <span className="text-xs text-muted-foreground">Checking gang and unit availability for the new time…</span>}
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
