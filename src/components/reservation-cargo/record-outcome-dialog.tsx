import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { DateTimePicker } from "./date-time-picker";
import { fitsOpenHours } from "./booking-schedule";
import {
  ActiveReservation,
  BookingSchedule,
  listBookingOptions,
  recordReservationOutcome,
  ReservationOutcome,
} from "./reservation-manager-client";
import { formatReservationTime } from "./reservation-format";

const MAX_NOTE_LENGTH = 500;
const MAX_DURATION_MINS = 1440;

const OUTCOME_OPTIONS: { value: ReservationOutcome; label: string; hint: string; needsStart?: boolean }[] = [
  { value: "COMPLETED", label: "Completed", hint: "The cargo was picked up.", needsStart: true },
  { value: "NO_SHOW", label: "No Show", hint: "The driver didn't come and didn't get in touch.", needsStart: true },
  { value: "CANCELLED", label: "Cancelled", hint: "The visit won't happen. The cargo goes back to the Transportation Coordinator." },
  {
    value: "CHANGE_REQUESTED",
    label: "Change Requested",
    hint: "The driver is running late or asked for another time: reschedule it. It's confirmed straight away.",
  },
];

type RecordOutcomeDialogProps = {
  visit: ActiveReservation | null;
  onClose: () => void;
  onDone: () => void | Promise<void>;
};

// I-7, I-8: the Terminal Operator records what happened to a visit, or reschedules it when the driver calls.
// Completed and No Show can be picked once the slot has started; Cancelled and Change Requested at any time.
// A reschedule outside opening hours needs the driver's agreement to overtime charges.
export function RecordOutcomeDialog({ visit, onClose, onDone }: RecordOutcomeDialogProps) {
  return (
    <Dialog open={visit !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-[520px] text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        {visit && <OutcomeForm key={visit.reservationId} visit={visit} onClose={onClose} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function OutcomeForm({ visit, onClose, onDone }: { visit: ActiveReservation } & Omit<RecordOutcomeDialogProps, "visit">) {
  const started = Date.now() >= Date.parse(visit.startAt);
  const [outcome, setOutcome] = useState<ReservationOutcome | "">(visit.requiresOutcome ? "" : "CHANGE_REQUESTED");
  const [note, setNote] = useState("");
  const [startAt, setStartAt] = useState<Date | undefined>();
  const [durationText, setDurationText] = useState(String(visit.durationMins));
  const [overtime, setOvertime] = useState(false);
  const [schedule, setSchedule] = useState<BookingSchedule | undefined>();
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listBookingOptions({ terminalId: visit.terminalId })
      .then((options) => !cancelled && setSchedule(options.schedule))
      .catch(() => undefined); // only used for the overtime hint; the server checks the hours anyway
    return () => {
      cancelled = true;
    };
  }, [visit.terminalId]);

  const isReschedule = outcome === "CHANGE_REQUESTED";
  const durationMins = Number(durationText);
  const durationValid = Number.isInteger(durationMins) && durationMins >= 1 && durationMins <= MAX_DURATION_MINS;
  const withinHours = startAt && durationValid ? fitsOpenHours(schedule, startAt, durationMins) : undefined;
  const needsOvertime = withinHours === false;
  const option = OUTCOME_OPTIONS.find((o) => o.value === outcome);
  const canSave =
    Boolean(option) &&
    !(option?.needsStart && !started) &&
    (!isReschedule || (Boolean(startAt) && durationValid && (!needsOvertime || overtime))) &&
    !isSubmitting;

  async function handleSave() {
    if (!canSave || !outcome) return;
    setIsSubmitting(true);
    try {
      await recordReservationOutcome({
        reservationId: visit.reservationId,
        outcome,
        note: note.trim() || undefined,
        ...(isReschedule ? { startAt: startAt!.toISOString(), durationMins, overtimeAccepted: needsOvertime && overtime } : {}),
      });
      toast.success(
        isReschedule
          ? `Reservation ${visit.confirmationCode} moved to ${formatReservationTime(startAt!)}`
          : `Reservation ${visit.confirmationCode} marked ${option!.label}`
      );
      await onDone();
    } catch (error) {
      toast.error((error as Error).message || "The reservation couldn't be updated. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-lg font-semibold">Update Reservation {visit.confirmationCode}</DialogTitle>
        <DialogDescription className="text-xs leading-5">
          {formatReservationTime(visit.startAt)} for {visit.durationMins} minutes · {visit.cargoUnitIDs.length} cargo unit
          {visit.cargoUnitIDs.length === 1 ? "" : "s"} ({visit.cargoUnitIDs.join(", ")}) ·{" "}
          {visit.requestingUserName || visit.requestingUserEmail}
          {visit.overtimeAccepted ? " · Overtime" : ""}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 py-2 min-h-0 overflow-y-auto">
        {visit.changeRequest && (
          <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
            The Transportation Coordinator asked to move this visit to {formatReservationTime(visit.changeRequest.startAt)}
            {visit.changeRequest.overtimeAccepted ? " with overtime charges" : ""}. Answer it in the Modification Requested tab, or
            set an outcome here, which replaces their request.
          </p>
        )}

        <div className="grid gap-2">
          <Label className="text-sm font-semibold">
            Outcome <span className="text-red-600">*</span>
          </Label>
          <Select value={outcome || undefined} onValueChange={(v) => setOutcome(v as ReservationOutcome)}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Select an outcome" />
            </SelectTrigger>
            <SelectContent>
              {OUTCOME_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value} disabled={o.needsStart && !started}>
                  {o.label}
                  {o.needsStart && !started ? " (once the visit starts)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {option && <p className="text-xs text-muted-foreground">{option.hint}</p>}
        </div>

        {isReschedule && (
          <div className="grid grid-cols-[110px_1fr] items-center gap-x-3 gap-y-3">
            <span className="text-sm font-medium">New Time</span>
            <DateTimePicker onChange={setStartAt} />
            <span className="text-sm font-medium">Duration</span>
            <div className="flex items-center gap-2">
              <Input
                type="number"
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
            {needsOvertime && (
              <label className="col-span-2 flex items-start gap-2 rounded-md border border-purple-200 bg-purple-50 p-3 text-sm">
                <Checkbox className="mt-0.5" checked={overtime} onCheckedChange={(v) => setOvertime(v === true)} />
                <span>
                  That's outside opening hours. The driver accepted the overtime charges.
                </span>
              </label>
            )}
          </div>
        )}

        {outcome && outcome !== "COMPLETED" && (
          <div className="grid gap-2">
            <Label htmlFor="outcome-note" className="text-sm font-semibold">Note</Label>
            <Textarea
              id="outcome-note"
              value={note}
              maxLength={MAX_NOTE_LENGTH}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder={
                outcome === "NO_SHOW"
                  ? "For example: no call from the driver, tried to reach them twice."
                  : outcome === "CANCELLED"
                    ? "For example: driver called to cancel, cargo going by rail instead."
                    : "For example: driver stuck in traffic, coming at 3 PM."
              }
            />
            <span className="text-xs text-muted-foreground">
              {outcome === "CHANGE_REQUESTED" ? "Kept in the reservation's history." : "The Transportation Coordinator sees this note."}
            </span>
          </div>
        )}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
        <Button onClick={handleSave} disabled={!canSave}>
          {isSubmitting ? "Saving…" : isReschedule ? "Reschedule" : "Save"}
        </Button>
      </DialogFooter>
    </>
  );
}
