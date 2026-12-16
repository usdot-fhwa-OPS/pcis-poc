import { Link } from '@tanstack/react-router'
import { AlertTriangle, Check, Info, LogOut, MapPin, PenLine, ShieldAlert, X } from 'lucide-react'
import { cn } from '../../lib/utils'
import type { TrackingCargoUnit, TrackingHistoryEntry, TrackingResult } from './tracking-client'

const TERMINAL_TIME_ZONE = 'America/New_York'

const STATUSES = [
  'REQUESTED', 'CONFIRMED', 'DENIED', 'IN_PROGRESS', 'COMPLETED', 'LATE', 'NO_SHOW', 'CANCELLED', 'CHANGE_REQUESTED',
] as const
type Status = (typeof STATUSES)[number]

function normalizeStatus(raw: string | null | undefined): Status | null {
  const s = String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_')
  if (s === 'CANCELED') return 'CANCELLED'
  if (s === 'INPROGRESS' || s === 'CHECKED_IN') return 'IN_PROGRESS'
  if (s === 'COMPLETE') return 'COMPLETED'
  if (s === 'NOSHOW') return 'NO_SHOW'
  return STATUSES.find((x) => x === s) ?? null
}

const STATUS_LABEL: Record<Status, string> = {
  REQUESTED: 'Requested',
  CONFIRMED: 'Confirmed',
  DENIED: 'Denied',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  LATE: 'Late',
  NO_SHOW: 'No Show',
  CANCELLED: 'Cancelled',
  CHANGE_REQUESTED: 'Change Requested',
}

const STATUS_PILL: Record<Status, string> = {
  REQUESTED: 'bg-blue-50 text-blue-700 border-blue-200',
  CONFIRMED: 'bg-green-50 text-green-700 border-green-200',
  DENIED: 'bg-red-50 text-red-700 border-red-200',
  IN_PROGRESS: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  COMPLETED: 'bg-gray-100 text-gray-700 border-gray-300',
  LATE: 'bg-amber-50 text-amber-800 border-amber-300',
  NO_SHOW: 'bg-red-50 text-red-700 border-red-200',
  CANCELLED: 'bg-red-50 text-red-700 border-red-200',
  CHANGE_REQUESTED: 'bg-violet-50 text-violet-700 border-violet-200',
}

const STATUS_DOT: Record<Status, string> = {
  REQUESTED: 'bg-blue-600',
  CONFIRMED: 'bg-green-600',
  DENIED: 'bg-red-600',
  IN_PROGRESS: 'bg-indigo-600',
  COMPLETED: 'bg-gray-500',
  LATE: 'bg-amber-500',
  NO_SHOW: 'bg-red-600',
  CANCELLED: 'bg-red-600',
  CHANGE_REQUESTED: 'bg-violet-600',
}

const STATUS_TEXT: Record<Status, string> = {
  REQUESTED: 'text-blue-700',
  CONFIRMED: 'text-green-700',
  DENIED: 'text-red-700',
  IN_PROGRESS: 'text-indigo-700',
  COMPLETED: 'text-gray-700',
  LATE: 'text-amber-700',
  NO_SHOW: 'text-red-700',
  CANCELLED: 'text-red-700',
  CHANGE_REQUESTED: 'text-violet-700',
}

const statusLabel = (raw: string) => {
  const s = normalizeStatus(raw)
  return s ? STATUS_LABEL[s] : raw
}

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

const dayKey = (d: Date) => d.toLocaleDateString('en-US', { timeZone: TERMINAL_TIME_ZONE })

function dayLabel(d: Date, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) {
  const now = new Date()
  const yesterday = new Date(now.getTime() - 86_400_000)
  const tomorrow = new Date(now.getTime() + 86_400_000)
  if (dayKey(d) === dayKey(now)) return 'Today'
  if (dayKey(d) === dayKey(yesterday)) return 'Yesterday'
  if (dayKey(d) === dayKey(tomorrow)) return 'Tomorrow'
  return d.toLocaleDateString('en-US', { timeZone: TERMINAL_TIME_ZONE, ...opts })
}

const time = (d: Date) => d.toLocaleTimeString('en-US', { timeZone: TERMINAL_TIME_ZONE, hour: 'numeric', minute: '2-digit' })

const tzAbbrev = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { timeZone: TERMINAL_TIME_ZONE, timeZoneName: 'short' })
    .formatToParts(d)
    .find((p) => p.type === 'timeZoneName')?.value ?? ''

function formatStamp(iso: string | null | undefined) {
  const d = parse(iso)
  return d ? `${dayLabel(d)} · ${time(d)}` : '—'
}

const longDay = (d: Date) =>
  d.toLocaleDateString('en-US', { timeZone: TERMINAL_TIME_ZONE, weekday: 'long', month: 'short', day: 'numeric' })

function formatWindow(start: string | null | undefined, end?: string | null) {
  const s = parse(start)
  if (!s) return null
  const e = parse(end)
  if (!e) return `${longDay(s)} · ${time(s)} ${tzAbbrev(s)}`
  const sameDay = dayKey(s) === dayKey(e)
  return sameDay
    ? `${longDay(s)} · ${time(s)} – ${time(e)} ${tzAbbrev(s)}`
    : `${longDay(s)} ${time(s)} – ${longDay(e)} ${time(e)} ${tzAbbrev(s)}`
}

function relative(iso: string | null | undefined) {
  const d = parse(iso)
  if (!d) return ''
  const mins = Math.round((Date.now() - d.getTime()) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs} hr${hrs === 1 ? '' : 's'} ago`
  const days = Math.round(hrs / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

function formatWeight(unit: TrackingCargoUnit) {
  if (!unit.weight) return null
  const n = Number(unit.weight)
  const value = Number.isFinite(n) ? n.toLocaleString('en-US') : unit.weight
  const u = (unit.weightUnit ?? '').toUpperCase()
  const label = u === 'K' || u === 'KG' ? 'kg' : u === 'L' || u === 'LB' || u === 'LBS' ? 'lbs' : unit.weightUnit ?? ''
  return `${value} ${label}`.trim()
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s_-])\w/g, (m) => m.toUpperCase()).replace(/_/g, ' ')

const route = (u?: TrackingCargoUnit) => (u?.origin || u?.destination ? `${u.origin ?? '—'} → ${u.destination ?? '—'}` : null)

const joinDot = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')

function Card({ title, children, className }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6', className)}>
      {title && <h2 className="mb-4 border-b border-gray-100 pb-3 text-base font-semibold text-gray-900">{title}</h2>}
      {children}
    </section>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-1.5 text-sm">
      <dt className="text-gray-500">{label}</dt>
      <dd className="min-w-0 break-words text-gray-900">{children ?? '—'}</dd>
    </div>
  )
}

function StatusPill({ status }: { status: string }) {
  const s = normalizeStatus(status)
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        s ? STATUS_PILL[s] : 'border-gray-300 bg-gray-100 text-gray-700'
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', s ? STATUS_DOT[s] : 'bg-gray-500')} />
      {statusLabel(status)}
    </span>
  )
}

// Timeline

type StepTone = 'done' | 'warn' | 'change' | 'stop' | 'upcoming'
type Step = { key: string; label: string; tone: StepTone; current?: boolean; at?: string; note?: string }

function historyAt(history: TrackingHistoryEntry[], status: Status, which: 'first' | 'last' = 'last') {
  const hits = history.filter((h) => normalizeStatus(h.status) === status)
  return (which === 'first' ? hits[0] : hits[hits.length - 1])?.at
}

function buildSteps(data: TrackingResult): Step[] {
  const status = normalizeStatus(data.status) ?? 'REQUESTED'
  const { history } = data
  const step = (key: Status, tone: StepTone, extra: Partial<Step> = {}): Step => ({
    key,
    label: STATUS_LABEL[key],
    tone,
    at: tone === 'upcoming' ? undefined : historyAt(history, key, key === 'REQUESTED' ? 'first' : 'last'),
    ...extra,
  })
  const confirmedNote = data.modifiedByTerminal ? 'Time changed by terminal' : undefined
  const requested = step('REQUESTED', 'done')
  const confirmed = step('CONFIRMED', 'done', { note: confirmedNote })
  const inProgress = step('IN_PROGRESS', 'done')
  const wasLate = status === 'LATE' || !!historyAt(history, 'LATE')
  const late = step('LATE', 'warn', { current: status === 'LATE', note: 'Arrival window missed' })
  const confirmedPath = [requested, confirmed, inProgress]

  switch (status) {
    case 'REQUESTED':
      return [{ ...requested, current: true }, step('CONFIRMED', 'upcoming'), step('IN_PROGRESS', 'upcoming'), step('COMPLETED', 'upcoming')]
    case 'DENIED':
      return [requested, step('DENIED', 'stop', { current: true, note: 'Request denied by terminal' })]
    case 'CONFIRMED':
      return [requested, { ...confirmed, current: true }, step('IN_PROGRESS', 'upcoming'), step('COMPLETED', 'upcoming')]
    case 'IN_PROGRESS':
      return [requested, confirmed, { ...inProgress, current: true }, step('COMPLETED', 'upcoming')]
    case 'LATE':
      return [...confirmedPath, late, step('COMPLETED', 'upcoming')]
    case 'COMPLETED':
      return [...confirmedPath, ...(wasLate ? [late] : []), step('COMPLETED', 'done', { current: true })]
    case 'NO_SHOW':
      return [...confirmedPath, ...(wasLate ? [late] : []), step('NO_SHOW', 'stop', { current: true })]
    case 'CANCELLED':
      return [...confirmedPath, step('CANCELLED', 'stop', { current: true })]
    case 'CHANGE_REQUESTED':
      return [...confirmedPath, step('CHANGE_REQUESTED', 'change', { current: true })]
  }
}

const TONE_STYLE: Record<StepTone, { icon: string; ring: string; label: string; line: string }> = {
  done: { icon: 'bg-green-600 text-white', ring: 'ring-4 ring-green-100', label: 'text-gray-900', line: 'bg-green-600' },
  warn: { icon: 'bg-amber-500 text-white', ring: 'ring-4 ring-amber-100', label: 'text-amber-700', line: 'bg-amber-400' },
  change: { icon: 'bg-violet-600 text-white', ring: 'ring-4 ring-violet-100', label: 'text-violet-700', line: 'bg-violet-400' },
  stop: { icon: 'bg-red-600 text-white', ring: 'ring-4 ring-red-100', label: 'text-red-700', line: 'bg-red-400' },
  upcoming: { icon: 'border-2 border-gray-300 bg-white', ring: '', label: 'text-gray-400', line: 'bg-gray-200' },
}

function StepIcon({ step }: { step: Step }) {
  const style = TONE_STYLE[step.tone]
  const Icon = { done: Check, warn: AlertTriangle, change: PenLine, stop: X, upcoming: null }[step.tone]
  return (
    <span
      className={cn(
        'relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
        style.icon,
        step.current && style.ring
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5" strokeWidth={step.tone === 'done' || step.tone === 'stop' ? 3 : 2.5} />}
    </span>
  )
}

const labelColor = (step: Step) => TONE_STYLE[step.tone].label

// A segment takes the colour of the step it leads to.
const segmentColor = (next: Step) => TONE_STYLE[next.tone].line

function Timeline({ steps }: { steps: Step[] }) {
  return (
    <>
      {/* Phone: vertical, package-tracker style */}
      <ol className="sm:hidden">
        {steps.map((step, i) => (
          <li key={step.key} className="relative flex gap-3 pb-5 last:pb-0">
            {i < steps.length - 1 && (
              <span className={cn('absolute left-[11px] top-6 h-[calc(100%-1.5rem)] w-0.5', segmentColor(steps[i + 1]))} aria-hidden />
            )}
            <StepIcon step={step} />
            <div className="min-w-0 pt-0.5">
              <p className={cn('text-sm font-medium', labelColor(step))}>{step.label}</p>
              {step.at && <p className="text-xs text-gray-500">{formatStamp(step.at)}</p>}
              {step.note && <p className="text-xs font-medium text-amber-700">{step.note}</p>}
            </div>
          </li>
        ))}
      </ol>

      {/* Tablet / desktop: horizontal like the mockup */}
      <ol className="hidden sm:flex">
        {steps.map((step, i) => (
          <li key={step.key} className="relative flex flex-1 flex-col items-center text-center">
            {i < steps.length - 1 && (
              <span className={cn('absolute left-1/2 top-[11px] h-0.5 w-full', segmentColor(steps[i + 1]))} aria-hidden />
            )}
            <StepIcon step={step} />
            <p className={cn('mt-2 text-sm font-medium', labelColor(step))}>{step.label}</p>
            {step.at && <p className="text-xs text-gray-500">{formatStamp(step.at)}</p>}
            {step.note && <p className="text-xs font-medium text-amber-700">{step.note}</p>}
          </li>
        ))}
      </ol>
    </>
  )
}

// Search results

const HISTORY_LABEL: Record<Status, string> = {
  REQUESTED: 'Reservation requested',
  CONFIRMED: 'Reservation confirmed',
  IN_PROGRESS: 'Pickup in progress',
  COMPLETED: 'Pickup completed',
  LATE: 'Marked late',
  CANCELLED: 'Reservation cancelled',
  DENIED: 'Request denied',
  NO_SHOW: 'Marked no-show',
  CHANGE_REQUESTED: 'Change requested',
}

function historyLabel(h: TrackingHistoryEntry, data: TrackingResult) {
  const s = normalizeStatus(h.status)
  if (!s) return `Status: ${titleCase(h.status)}`
  if (s === 'CONFIRMED' && h.type === 'MODIFIED' && data.modifiedByTerminal) return 'Confirmed with a new time'
  return HISTORY_LABEL[s]
}

// What to show where the pickup window would be, when the API has none for this status.
const NO_WINDOW_TEXT: Partial<Record<Status, string>> = {
  REQUESTED: 'Awaiting terminal confirmation',
  DENIED: 'Request denied',
  CANCELLED: 'Cancelled',
}

/**
 * Only the cargo unit the guest entered is shown
 */
function matchedUnit(data: TrackingResult, factor: string): TrackingCargoUnit | undefined {
  const units = data.cargoUnits
  const f = factor.trim().toUpperCase()
  return (
    units.find((u) => u.cargoUnitID?.toUpperCase() === f) ??
    units.find((u) => u.cargoUnitID && data.matchedCargoUnitIDs?.includes(u.cargoUnitID)) ??
    (units.length === 1 ? units[0] : undefined)
  )
}

export function TrackingResultView({ data, factor }: { data: TrackingResult; factor: string }) {
  const status = normalizeStatus(data.status)
  const units = data.cargoUnits
  const unit = matchedUnit(data, factor)
  const noWindowText = (status && NO_WINDOW_TEXT[status]) ?? 'Not available'

  const terminalName = data.terminal.name ?? data.terminal.id
  const pickupWindow = data.window ? formatWindow(data.window.start, data.window.end) : null
  const windowStart = parse(data.window?.start)
  const updates = [...data.history].reverse()
  const mapsHref = data.terminal.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([terminalName, data.terminal.address].filter(Boolean).join(', '))}`
    : null

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      {/* Header */}
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="break-all text-2xl font-bold text-blue-600 sm:text-3xl">{data.confirmationCode}</h1>
              <StatusPill status={data.status} />
            </div>
            <p className="mt-2 text-sm text-gray-500">{joinDot([unit?.vessel, terminalName, unit?.location && `Block ${unit.location}`, route(unit)])}</p>
            <p className="mt-0.5 text-sm text-gray-500">
              {joinDot([
                unit?.bcoName && `BCO: ${unit.bcoName}`,
                unit?.transportationCoordinatorName && `TC: ${unit.transportationCoordinatorName}`,
                `${units.length} cargo unit${units.length === 1 ? '' : 's'}`,
              ])}
            </p>
          </div>
          {/* Leaves the public page for the sign-in screen. */}
          <Link
            to="/"
            className="inline-flex shrink-0 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-900 shadow-sm transition-colors hover:bg-gray-50"
          >
            <LogOut className="h-4 w-4" />
            Exit
          </Link>
        </div>
      </Card>

      {data.terminalNote && <TerminalNote note={data.terminalNote} />}

      {/* Timeline */}
      <Card>
        <h2 className="mb-5 text-base font-semibold text-gray-900">Movement Timeline</h2>
        <Timeline steps={buildSteps(data)} />
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
        <Card title="Current Status">
          <dl>
            <Row label="Reservation">
              <span className={cn('font-medium', status ? STATUS_TEXT[status] : '')}>{statusLabel(data.status)}</span>
            </Row>
            <Row label="Cargo Status">{unit?.containerStatus ?? '—'}</Row>
            <Row label="Location">{joinDot([unit?.location && `Block ${unit.location}`, terminalName]) || '—'}</Row>
            <Row label="Pickup">
              {windowStart ? <span className="font-medium text-blue-600">{`${dayLabel(windowStart)} ${time(windowStart)}`}</span> : noWindowText}
            </Row>
            <Row label="TC Assigned">{unit?.transportationCoordinatorName ?? '—'}</Row>
            <Row label="Last Updated">
              {data.updatedAt ? (
                <span className="text-gray-500">
                  {formatStamp(data.updatedAt)} · {relative(data.updatedAt)}
                </span>
              ) : (
                '—'
              )}
            </Row>
          </dl>
        </Card>

        <Card title="Pickup Confirmation">
          <dl>
            <Row label="Reservation">
              <span className={cn('font-medium', status ? STATUS_TEXT[status] : '')}>{statusLabel(data.status)}</span>
              {data.modifiedByTerminal && status !== 'CANCELLED' && status !== 'DENIED' && (
                <span className="mt-0.5 block text-xs font-medium text-amber-700">Terminal changed the requested time</span>
              )}
            </Row>
            {status === 'DENIED' && data.denialReason && (
              <Row label="Reason for denial">
                <span className="whitespace-pre-wrap">{data.denialReason}</span>
              </Row>
            )}
            <Row label="Driver">{data.driver.name ?? '—'}</Row>
            <Row label="Terminal">{terminalName ?? '—'}</Row>
            <Row label="Address">
              {data.terminal.address ? (
                <a href={mapsHref ?? undefined} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1 text-blue-600 hover:underline">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {data.terminal.address}
                </a>
              ) : (
                '—'
              )}
            </Row>
            <Row label="Pickup Window">
              {pickupWindow ?? <span className="text-gray-500">{noWindowText}</span>}
            </Row>
            <Row label="TWIC Escort">
              {data.twicEscortRequired === true ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                  <ShieldAlert className="h-3.5 w-3.5 text-red-600" /> TWIC Escort Required
                </span>
              ) : data.twicEscortRequired === false ? (
                'Not required'
              ) : (
                '—'
              )}
            </Row>
          </dl>
        </Card>

        <Card title="Cargo Details">
          {unit ? (
            <dl>
              {unit.cargoUnitID ? (
                <Row label="Cargo Unit ID">{unit.cargoUnitID}</Row>
              ) : (
                <>
                  <Row label="Units">{`${unit.quantity ?? '—'} (the terminal will choose which units)`}</Row>
                  {unit.description && <Row label="Description">{unit.description}</Row>}
                </>
              )}
              <Row label="Vessel">{unit.vessel ?? '—'}</Row>
              <Row label="Commodity">{unit.hazmatClass ? joinDot([unit.hazmatClass, unit.unNumber]) : 'Non-hazardous'}</Row>
              <Row label="Weight">{formatWeight(unit) ?? '—'}</Row>
              <Row label="BCO">{unit.bcoName ?? '—'}</Row>
              <Row label="Origin → Destination">{route(unit) ?? '—'}</Row>
            </dl>
          ) : (
            <p className="text-sm text-gray-500">Cargo unit details aren't available for this lookup.</p>
          )}
        </Card>

        <Card title="Recent Movement Updates">
          {updates.length === 0 ? (
            <p className="text-sm text-gray-500">No updates yet.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {updates.map((h, i) => {
                const s = normalizeStatus(h.status)
                const who = h.actor.name ? (h.actor.role ? `${h.actor.name} (${h.actor.role})` : h.actor.name) : 'System'
                return (
                  <li key={`${h.at}-${i}`} className="flex gap-2.5">
                    <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', i === 0 && s ? STATUS_DOT[s] : 'bg-gray-300')} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900">{historyLabel(h, data)}</p>
                      <p className="text-xs text-gray-500">
                        {who} · {formatStamp(h.at)}
                      </p>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

const TERMINAL_NOTE_TITLE = {
  NO_SHOW: 'Note from the terminal on the No Show',
  CANCELLED: 'Note from the terminal on the cancellation',
  RESCHEDULED: 'Note from the terminal on the new time',
} as const

// The Terminal Operator's note on a No Show, a cancel or a reschedule, in a blue note under the header.
function TerminalNote({ note }: { note: NonNullable<TrackingResult['terminalNote']> }) {
  return (
    <div role="note" className="flex gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
      <div className="min-w-0">
        <p className="font-semibold">{TERMINAL_NOTE_TITLE[note.kind]}</p>
        <p className="mt-0.5 whitespace-pre-wrap break-words">{note.note}</p>
        {note.at && <p className="mt-1 text-xs text-blue-700">{formatStamp(note.at)}</p>}
      </div>
    </div>
  )
}
