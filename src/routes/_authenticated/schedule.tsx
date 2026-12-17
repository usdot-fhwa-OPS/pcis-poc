import { createFileRoute } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { requireRouteAccess } from "../../lib/auth"
import { Button } from "../../components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select"
import { listTerminalHours, TerminalHours } from "../../components/terminal-resource/terminal-resource-manager-client"
import { ScheduleCalendar } from "../../components/schedule/schedule-calendar"

export const Route = createFileRoute("/_authenticated/schedule")({
  beforeLoad: requireRouteAccess("/schedule"),
  component: SchedulePage,
})

// Terminal Operators: the terminal's reservations on a month or week calendar (weekends included), in the
// terminal's time zone, with the week grid fitted to its opening hours.
function SchedulePage() {
  const [terminals, setTerminals] = useState<TerminalHours[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [terminalId, setTerminalId] = useState("")   // the terminal the page shows
  const [pendingId, setPendingId] = useState("")     // chosen in Location, applied by Go

  useEffect(() => {
    listTerminalHours()
      .then((rows) => {
        const sorted = [...rows].sort((a, b) => (a.terminalName ?? a.terminalId).localeCompare(b.terminalName ?? b.terminalId))
        setTerminals(sorted)
        if (sorted.length) {
          setTerminalId(sorted[0].terminalId)
          setPendingId(sorted[0].terminalId)
        }
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false))
  }, [])

  const terminal = terminals.find((t) => t.terminalId === terminalId)

  return (
    <div className="w-full px-6 py-6 md:px-10 md:py-8">
      {terminals.length > 1 && (
        <form
          className="mb-6 flex flex-wrap items-center gap-3"
          onSubmit={(e) => { e.preventDefault(); if (pendingId) setTerminalId(pendingId) }}
        >
          <label htmlFor="schedule-location" className="text-sm text-gray-700">Location:</label>
          <Select value={pendingId} onValueChange={setPendingId}>
            <SelectTrigger id="schedule-location" className="w-64 bg-white">
              <SelectValue placeholder="Choose a terminal" />
            </SelectTrigger>
            <SelectContent>
              {terminals.map((t) => (
                <SelectItem key={t.terminalId} value={t.terminalId}>{t.terminalName ?? t.terminalId}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" variant="outline" className="bg-white" disabled={!pendingId}>Go</Button>
        </form>
      )}

      <h1 className="mb-6 text-2xl font-semibold text-gray-900">
        Reservation Schedule{terminal ? `: ${terminal.terminalName ?? terminal.terminalId}` : ""}
      </h1>

      {loading ? (
        <div className="flex h-64 items-center justify-center text-gray-500">Loading terminal…</div>
      ) : error ? (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          The terminal's hours couldn't be loaded: {error}
        </p>
      ) : !terminal ? (
        <p className="text-gray-600">Your account isn't linked to a terminal yet.</p>
      ) : (
        <ScheduleCalendar key={terminal.terminalId} terminal={terminal} />
      )}
    </div>
  )
}
