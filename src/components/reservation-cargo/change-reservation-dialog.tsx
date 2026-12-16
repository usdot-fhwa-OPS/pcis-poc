import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Label } from "../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { DateTimePicker } from "./date-time-picker";
import {
  ActiveReservation,
  BookingSchedule,
  cancelReservation,
  listBookingOptions,
  requestReservationChange,
} from "./reservation-manager-client";
import { formatReservationTime } from "./reservation-format";
import { VisitSummary } from "./review-request-summary";

const MAX_NOTE_LENGTH = 500;
type Action = "RESCHEDULE" | "CANCEL";

type ChangeReservationDialogProps = {
  visit: ActiveReservation | null;
  onClose: () => void;
  onDone: () => void | Promise<void>;
};

// I-7: a Transportation Coordinator running late (or needing another time) changes their own reservation.
// Cancelling is immediate. A new time, including after hours with overtime charges accepted, goes to the
// Terminal Operator: the current booking stands until they accept it.
export function ChangeReservationDialog({ visit, onClose, onDone }: ChangeReservationDialogProps) {
  return (
    <Dialog open={visit !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg gap-6 p-0 text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        {visit && <ChangeForm key={visit.reservationId} visit={visit} onClose={onClose} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function ChangeForm({ visit, onClose, onDone }: { visit: ActiveReservation } & Omit<ChangeReservationDialogProps, "visit">) {
  const waiting = visit.changeRequest;
  const [action, setAction] = useState<Action | "">(waiting ? "CANCEL" : "");
  const [overtime, setOvertime] = useState(false);
  const [startAt, setStartAt] = useState<Date | undefined>();
  const [note, setNote] = useState("");
  const [schedule, setSchedule] = useState<BookingSchedule | undefined>();
  const [loadError, setLoadError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listBookingOptions({ terminalId: visit.terminalId })
      .then((options) => !cancelled && setSchedule(options.schedule))
      .catch((error: Error) => !cancelled && setLoadError(error.message));
    return () => {
      cancelled = true;
    };
  }, [visit.terminalId]);

  function toggleOvertime(checked: boolean) {
    setOvertime(checked);
    setStartAt(undefined); // the picker starts over with the other set of times
  }

  const canSave = action === "CANCEL" || (action === "RESCHEDULE" && Boolean(startAt));

  async function handleSave() {
    if (!canSave || isSubmitting) return;
    setIsSubmitting(true);
    try {
      if (action === "CANCEL") {
        await cancelReservation({ reservationId: visit.reservationId, note: note.trim() || undefined });
        toast.success(`Reservation ${visit.confirmationCode} cancelled`);
      } else {
        await requestReservationChange({
          reservationId: visit.reservationId,
          startAt: startAt!.toISOString(),
          overtimeAccepted: overtime,
          note: note.trim() || undefined,
        });
        toast.success(`Change sent to the terminal for review`);
      }
      await onDone();
    } catch (error) {
      toast.error((error as Error).message || "The reservation couldn't be changed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
        <DialogTitle className="text-lg">Modify Reservation</DialogTitle>
      </DialogHeader>

      {/* px-4 leaves room for the fields' focus rings, which the scroll area would otherwise cut off at the sides. */}
      <div className="px-4 pb-2 grid gap-4 min-h-0 overflow-y-auto">
        <VisitSummary visit={visit} />

        {waiting && (
          <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
            You asked to move this visit to {formatReservationTime(waiting.startAt)}
            {waiting.overtimeAccepted ? " with overtime charges" : ""}. The terminal hasn't answered yet, and your current booking
            stands until they accept it. You can still cancel the reservation.
          </p>
        )}

        <div className="grid gap-2">
          <Label className="text-sm font-semibold">
            What do you need? <span className="text-red-600">*</span>
          </Label>
          <Select value={action || undefined} onValueChange={(v) => setAction(v as Action)}>
            <SelectTrigger className="w-full focus:ring-0 focus-visible:ring-0">
              <SelectValue placeholder="Select a change" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="RESCHEDULE" disabled={Boolean(waiting)}>
                Reschedule (running late or another time)
              </SelectItem>
              <SelectItem value="CANCEL">Cancel the reservation</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {action === "RESCHEDULE" && (
          <div className="grid gap-3">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={overtime} onCheckedChange={(v) => toggleOvertime(v === true)} />
              <span>I'll come after opening hours and accept the overtime charges.</span>
            </label>
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium">New Time</span>
              <DateTimePicker
                key={overtime ? "overtime" : "open-hours"}
                onChange={setStartAt}
                schedule={schedule}
                durationMins={visit.durationMins}
                allowOutsideHours={overtime}
                disabled={!schedule}
              />
            </div>
            {loadError && <p className="text-xs text-red-600">Couldn't load the terminal's hours: {loadError}</p>}
            <p className="text-xs text-muted-foreground">
              The terminal reviews the new time. Your current booking stays until they accept it.
            </p>
          </div>
        )}

        {action && (
          <div className="grid gap-2">
            <Label htmlFor="change-note" className="text-sm font-semibold">Note for the terminal</Label>
            <Textarea
              id="change-note"
              value={note}
              maxLength={MAX_NOTE_LENGTH}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder={action === "CANCEL" ? "Optional: why you're cancelling." : "Optional: for example, stuck in traffic on I-64."}
            />
          </div>
        )}
      </div>

      <DialogFooter className="mx-0 mb-0">
        <Button variant="outline" onClick={onClose} disabled={isSubmitting}>Close</Button>
        <Button variant={action === "CANCEL" ? "destructive" : "default"} onClick={handleSave} disabled={!canSave || isSubmitting}>
          {isSubmitting ? "Sending…" : action === "CANCEL" ? "Cancel Reservation" : "Send to Terminal"}
        </Button>
      </DialogFooter>
    </>
  );
}
