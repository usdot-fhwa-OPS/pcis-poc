import { useMemo, useState } from "react";
import { addMinutes, format, isSameDay, startOfDay } from "date-fns";
import { CalendarIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Calendar } from "../ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { formatReservationTime } from "./reservation-format";
import { hoursLabel, scheduleDay, slotFits } from "./booking-schedule";
import type { BookingSchedule } from "./reservation-manager-client";

const TIME_STEP_MINS = 30;

// "12:00 AM" … "11:30 PM" as minutes after midnight.
const TIME_SLOTS = Array.from({ length: (24 * 60) / TIME_STEP_MINS }, (_, i) => i * TIME_STEP_MINS);

function slotLabel(minutes: number) {
  return format(addMinutes(startOfDay(new Date()), minutes), "h:mm a");
}

function minutesIntoDay(value: Date) {
  return value.getHours() * 60 + value.getMinutes();
}

type Selection = { date?: Date; slot?: number };

function toDate({ date, slot }: Selection) {
  return date && slot !== undefined ? addMinutes(startOfDay(date), slot) : undefined;
}

type DateTimePickerProps = {
  // The starting value (e.g. the current reservation time when modifying). Read once on mount.
  initialValue?: Date;
  onChange: (value: Date | undefined) => void;
  // The terminal's bookable days. With it, only days in the two-week window can be picked and, unless
  // allowOutsideHours, only open days and slots where the whole visit (durationMins) fits the opening hours.
  // Changing these doesn't clear a value already picked: remount the picker (key) when they change.
  schedule?: BookingSchedule;
  durationMins?: number;
  allowOutsideHours?: boolean;
  disabled?: boolean;
};

// A button showing "Fri, 4/24/2026, 12:00 PM" that opens a calendar plus 30-minute time slots.
// Edits in the popover are a draft: only Done applies them. Cancel, Escape or clicking away leaves
// the previous value untouched, so just looking at the calendar never changes the form.
// Past dates and, on today's date, past times can't be picked.
// When used in a dialog, the dialog needs disablePointerDismissal: these menus render outside it.
export function DateTimePicker({ initialValue, onChange, schedule, durationMins = TIME_STEP_MINS, allowOutsideHours = false, disabled = false }: DateTimePickerProps) {
  const initial: Selection = initialValue
    ? { date: startOfDay(initialValue), slot: minutesIntoDay(initialValue) }
    : {};
  const [isOpen, setIsOpen] = useState(false);
  const [applied, setApplied] = useState<Selection>(initial);
  const [draft, setDraft] = useState<Selection>(initial);

  const appliedValue = toDate(applied);
  const draftValue = toDate(draft);

  const slotsFor = useMemo(
    () => (date: Date | undefined) => {
      if (!date) return TIME_SLOTS;
      let slots = TIME_SLOTS;
      if (isSameDay(date, new Date())) {
        const minutesNow = minutesIntoDay(new Date());
        slots = slots.filter((slot) => slot > minutesNow);
      }
      if (schedule && !allowOutsideHours) {
        const day = scheduleDay(schedule, date);
        slots = slots.filter((slot) => slotFits(day, slot, durationMins));
      }
      return slots;
    },
    [schedule, allowOutsideHours, durationMins]
  );
  const availableSlots = slotsFor(draft.date);
  const draftDay = schedule && draft.date ? scheduleDay(schedule, draft.date) : undefined;

  // Before today; with a schedule, after its last day, and (within opening hours) days the terminal is closed.
  const isDayDisabled = (date: Date) => {
    if (date < startOfDay(new Date())) return true;
    if (!schedule) return false;
    const day = scheduleDay(schedule, date);
    if (!day) return true;
    return !allowOutsideHours && slotsFor(date).length === 0;
  };

  function handleOpenChange(open: boolean) {
    // Every time the popover opens, the draft starts from the applied value; closing without Done discards it.
    if (open) setDraft(applied);
    setIsOpen(open);
  }

  function handleDateSelect(selected: Date | undefined) {
    if (!selected) return; // clicking the selected day again keeps it selected
    // Keep the time if it's still offered on the new day.
    setDraft((prev) => ({ date: selected, slot: prev.slot !== undefined && slotsFor(selected).includes(prev.slot) ? prev.slot : undefined }));
  }

  function apply() {
    setApplied(draft);
    onChange(draftValue);
    setIsOpen(false);
  }

  return (
    <Popover modal={true} open={isOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="justify-start font-normal" disabled={disabled}>
          <CalendarIcon className="mr-2 h-4 w-4" />
          {appliedValue ? formatReservationTime(appliedValue) : <span className="text-muted-foreground">Select date and time</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        {/* The popover is as wide as the calendar; the time and buttons sit underneath on their own rows. */}
        <div className="flex justify-center">
          <Calendar
            mode="single"
            required
            selected={draft.date}
            onSelect={handleDateSelect}
            disabled={isDayDisabled}
            defaultMonth={draft.date}
            initialFocus
          />
        </div>
        <div className="grid gap-2 border-t p-3">
          {schedule && draft.date && (
            <p className="text-xs text-muted-foreground">
              {allowOutsideHours
                ? `Opening hours: ${hoursLabel(draftDay) || "not set"}. Overtime charges apply outside them.`
                : `Opening hours: ${hoursLabel(draftDay) || "not set"}`}
            </p>
          )}
          <Select
            value={draft.slot !== undefined ? String(draft.slot) : undefined}
            onValueChange={(slot) => setDraft((prev) => ({ ...prev, slot: Number(slot) }))}
            disabled={!draft.date}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder={draft.date ? (availableSlots.length ? "Select time" : "No times left that day") : "Pick a date first"} />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              {availableSlots.map((slot) => (
                <SelectItem key={slot} value={String(slot)}>
                  {slotLabel(slot)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setIsOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" disabled={!draftValue} onClick={apply}>
              Done
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
