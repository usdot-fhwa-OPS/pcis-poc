import { useState } from "react"
import { CalendarIcon } from "lucide-react"
import { format, parse } from "date-fns"
import { Button } from "../ui/button"
import { Calendar } from "../ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select"
import { cn } from "../../lib/utils"
import { formatDate, formatLocalDateTime, formatTime } from "../terminal-resource/capacity-format"

// The same shadcn pickers the I-3 reservation dialog uses: an outline button that opens a Calendar
// in a Popover, and a Select of times. Values stay as plain strings ("YYYY-MM-DD", "HH:mm"), which
// is what the terminal-resource API stores, so no time zone conversion happens in the browser.

const TIME_STEP_MINS = 15

// "00:00" … "23:45"
const TIME_SLOTS = Array.from({ length: (24 * 60) / TIME_STEP_MINS }, (_, i) => {
  const mins = i * TIME_STEP_MINS
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`
})

const toDate = (ymd: string) => (ymd ? parse(ymd, "yyyy-MM-dd", new Date()) : undefined)
const toYmd = (d: Date) => format(d, "yyyy-MM-dd")

export function DatePicker({ id, value, onChange, minDate, disabled, placeholder = "Select a date", className }: {
  id?: string
  value: string                       // "YYYY-MM-DD" or ""
  onChange: (next: string) => void
  minDate?: string                    // days before this can't be picked
  disabled?: boolean
  placeholder?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const min = toDate(minDate ?? "")
  return (
    <Popover modal={true} open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" disabled={disabled} className={cn("justify-start font-normal", className)}>
          <CalendarIcon className="mr-2 h-4 w-4" />
          {value ? formatDate(value) : <span className="text-muted-foreground">{placeholder}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={toDate(value)}
          defaultMonth={toDate(value) ?? min}
          onSelect={(d) => { if (d) { onChange(toYmd(d)); setOpen(false) } }}
          disabled={min ? { before: min } : undefined}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  )
}

export function TimeSelect({ value, onChange, label, disabled, className }: {
  value: string                       // "HH:mm" or ""
  onChange: (next: string) => void
  label: string                       // accessible name, e.g. "Opens"
  disabled?: boolean
  className?: string
}) {
  // Keep a stored time that isn't on the 15-minute grid (e.g. 08:05) selectable.
  const slots = value && !TIME_SLOTS.includes(value) ? [...TIME_SLOTS, value].sort() : TIME_SLOTS
  return (
    <Select value={value || undefined} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label} className={cn("w-[130px]", className)}>
        <SelectValue placeholder="Time" />
      </SelectTrigger>
      <SelectContent className="max-h-64">
        {slots.map((slot) => (
          <SelectItem key={slot} value={slot}>{formatTime(slot)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

// One button that opens a Calendar plus a time Select, like I-3's "Requested Time".
export function DateTimePicker({ id, date, time, onChange, minDate, placeholder = "Select date and time" }: {
  id?: string
  date: string                        // "YYYY-MM-DD" or ""
  time: string                        // "HH:mm" or ""
  onChange: (next: { date: string, time: string }) => void
  minDate?: string
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const min = toDate(minDate ?? "")
  return (
    <Popover modal={true} open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" className="w-full justify-start font-normal">
          <CalendarIcon className="mr-2 h-4 w-4" />
          {date && time ? formatLocalDateTime(`${date}T${time}:00`) : <span className="text-muted-foreground">{placeholder}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={toDate(date)}
          defaultMonth={toDate(date) ?? min}
          onSelect={(d) => d && onChange({ date: toYmd(d), time })}
          disabled={min ? { before: min } : undefined}
          initialFocus
        />
        <div className="flex items-center gap-2 border-t p-3">
          <TimeSelect value={time} onChange={(t) => onChange({ date, time: t })} label="Time" disabled={!date} />
          <Button type="button" size="sm" className="ml-auto" disabled={!date || !time} onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
