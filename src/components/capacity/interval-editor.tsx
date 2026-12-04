import { Plus, X } from "lucide-react"
import { Button } from "../ui/button"
import { TimeSelect } from "./pickers"
import type { OpenInterval } from "../terminal-resource/terminal-resource-manager-client"

// Edits a list of open periods for one day, e.g. 07:00–12:00 and 13:00–17:00. Empty = closed.
export function IntervalEditor({ intervals, onChange, addLabel = "Add hours" }: {
  intervals: OpenInterval[]
  onChange: (next: OpenInterval[]) => void
  addLabel?: string
}) {
  const update = (i: number, patch: Partial<OpenInterval>) =>
    onChange(intervals.map((iv, j) => (j === i ? { ...iv, ...patch } : iv)))
  const remove = (i: number) => onChange(intervals.filter((_, j) => j !== i))
  const add = () => {
    const last = intervals[intervals.length - 1]
    onChange([...intervals, last ? { open: last.close, close: last.close < "23:00" ? "23:00" : "23:45" } : { open: "07:00", close: "17:00" }])
  }

  return (
    <div className="grid gap-2">
      {intervals.map((iv, i) => (
        <div key={i} className="flex items-center gap-2">
          <TimeSelect label="Opens" value={iv.open} onChange={(open) => update(i, { open })} />
          <span className="text-gray-500">to</span>
          <TimeSelect label="Closes" value={iv.close} onChange={(close) => update(i, { close })} />
          <Button type="button" variant="ghost" size="icon" onClick={() => remove(i)} aria-label="Remove these hours">
            <X />
          </Button>
        </div>
      ))}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus /> {addLabel}
        </Button>
      </div>
    </div>
  )
}

