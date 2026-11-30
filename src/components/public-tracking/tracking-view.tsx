import { useState } from 'react'
import { AlertTriangle, Check, MapPin, ShieldAlert, X } from 'lucide-react'
import { cn } from '../../lib/utils'
import type { TrackingCargoUnit, TrackingHistoryEntry, TrackingResult } from './tracking-client'

// All PCIS terminals are on the US East Coast; times are shown in terminal-local time so a driver
// checking from anywhere sees the window they must arrive in.
const TERMINAL_TIME_ZONE = 'America/New_York'

// ---------- status vocabulary ----------

type Status = 'REQUESTED' | 'CONFIRMED' | 'IN_PROGRESS' | 'COMPLETED' | 'LATE' | 'CANCELLED'

function normalizeStatus(raw: string | null | undefined): Status | null {
  const s = String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_')
  if (s === 'CANCELED') return 'CANCELLED'
  if (s === 'INPROGRESS' || s === 'CHECKED_IN') return 'IN_PROGRESS'
  if (s === 'COMPLETE') return 'COMPLETED'
  return (['REQUESTED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'LATE', 'CANCELLED'] as const).find((x) => x === s) ?? null
}

const STATUS_LABEL: Record<Status, string> = {
  REQUESTED: 'Requested',
  CONFIRMED: 'Confirmed',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  LATE: 'Late',
  CANCELLED: 'Cancelled',
}

const STATUS_PILL: Record<Status, string> = {
  REQUESTED: 'bg-blue-50 text-blue-700 border-blue-200',
  CONFIRMED: 'bg-green-50 text-green-700 border-green-200',
  IN_PROGRESS: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  COMPLETED: 'bg-gray-100 text-gray-700 border-gray-300',
  LATE: 'bg-amber-50 text-amber-800 border-amber-300',
  CANCELLED: 'bg-red-50 text-red-700 border-red-200',
}

const STATUS_DOT: Record<Status, string> = {
  REQUESTED: 'bg-blue-600',
  CONFIRMED: 'bg-green-600',
  IN_PROGRESS: 'bg-indigo-600',
  COMPLETED: 'bg-gray-500',
  LATE: 'bg-amber-500',
  CANCELLED: 'bg-red-600',
}

const STATUS_TEXT: Record<Status, string> = {
  REQUESTED: 'text-blue-700',
  CONFIRMED: 'text-green-700',
  IN_PROGRESS: 'text-indigo-700',
  COMPLETED: 'text-gray-700',
  LATE: 'text-amber-700',
  CANCELLED: 'text-red-700',
}

const statusLabel = (raw: string) => {
  const s = normalizeStatus(raw)
  return s ? STATUS_LABEL[s] : raw
}

// ---------- date helpers ----------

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

/** "Nov 19 · 2:57 PM" or "Today · 10:00 AM" */
function formatStamp(iso: string | null | undefined) {
  const d = parse(iso)
  return d ? `${dayLabel(d)} · ${time(d)}` : '—'
}

/** Always includes the weekday: "Tuesday, Nov 24" */
const longDay = (d: Date) =>
  d.toLocaleDateString('en-US', { timeZone: TERMINAL_TIME_ZONE, weekday: 'long', month: 'short', day: 'numeric' })

/** "Tuesday, Nov 24 · 10:00 AM – 12:30 PM EST" */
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

// ---------- formatting helpers ----------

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

// ---------- layout primitives ----------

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

// ---------- timeline ----------

type StepState = 'done' | 'current' | 'upcoming' | 'late' | 'cancelled'
type Step = { key: string; label: string; state: StepState; at?: string; note?: string }

/** Latest history entry for a status (or earliest, for the initial request). */
function historyAt(history: TrackingHistoryEntry[], status: Status, which: 'first' | 'last' = 'last') {
  const hits = history.filter((h) => normalizeStatus(h.status) === status)
  return (which === 'first' ? hits[0] : hits[hits.length - 1])?.at
}

function buildSteps(data: TrackingResult): Step[] {
  const status = normalizeStatus(data.status)
  const { history } = data
  const confirmedNote = data.modifiedByTerminal ? 'Time changed by terminal' : undefined
  const requested: Step = { key: 'REQUESTED', label: 'Requested', state: 'done', at: historyAt(history, 'REQUESTED', 'first') }
  const confirmed = (state: StepState): Step => ({
    key: 'CONFIRMED',
    label: 'Confirmed',
    state,
    at: historyAt(history, 'CONFIRMED'),
    note: state === 'upcoming' ? undefined : confirmedNote,
  })
  const inProgress = (state: StepState): Step => ({ key: 'IN_PROGRESS', label: 'In Progress', state, at: historyAt(history, 'IN_PROGRESS') })
  const completed = (state: StepState): Step => ({ key: 'COMPLETED', label: 'Completed', state, at: historyAt(history, 'COMPLETED') })

  switch (status) {
    case 'CONFIRMED':
      return [requested, confirmed('current'), inProgress('upcoming'), completed('upcoming')]
    case 'IN_PROGRESS':
      return [requested, confirmed('done'), inProgress('current'), completed('upcoming')]
    case 'COMPLETED':
      return [requested, confirmed('done'), inProgress('done'), completed('current')]
    case 'LATE':
      // Late takes the "In progress" slot: the driver hasn't arrived inside the confirmed window.
      return [
        requested,
        confirmed('done'),
        { key: 'LATE', label: 'Late', state: 'late', at: historyAt(history, 'LATE'), note: 'Arrival window missed' },
        completed('upcoming'),
      ]
    case 'CANCELLED': {
      // Show only the stages actually reached, then end the line at Cancelled.
      const reached: Step[] = [requested]
      if (historyAt(history, 'CONFIRMED')) reached.push(confirmed('done'))
      if (historyAt(history, 'IN_PROGRESS')) reached.push(inProgress('done'))
      return [...reached, { key: 'CANCELLED', label: 'Cancelled', state: 'cancelled', at: historyAt(history, 'CANCELLED') }]
    }
    case 'REQUESTED':
    default:
      return [{ ...requested, state: 'current' }, confirmed('upcoming'), inProgress('upcoming'), completed('upcoming')]
  }
}

function StepIcon({ state }: { state: StepState }) {
  const base = 'relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full'
  switch (state) {
    case 'done':
      return (
        <span className={cn(base, 'bg-green-600 text-white')}>
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        </span>
      )
    case 'current':
      return (
        <span className={cn(base, 'bg-green-600 text-white ring-4 ring-green-100')}>
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        </span>
      )
    case 'late':
      return (
        <span className={cn(base, 'bg-amber-500 text-white ring-4 ring-amber-100')}>
          <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2.5} />
        </span>
      )
    case 'cancelled':
      return (
        <span className={cn(base, 'bg-red-600 text-white ring-4 ring-red-100')}>
          <X className="h-3.5 w-3.5" strokeWidth={3} />
        </span>
      )
    default:
      return <span className={cn(base, 'border-2 border-gray-300 bg-white')} />
  }
}

const labelColor = (state: StepState) =>
  state === 'upcoming' ? 'text-gray-400' : state === 'late' ? 'text-amber-700' : state === 'cancelled' ? 'text-red-700' : 'text-gray-900'

// A segment is green when the step after it has been reached.
const segmentColor = (next: Step) =>
  next.state === 'upcoming' ? 'bg-gray-200' : next.state === 'late' ? 'bg-amber-400' : next.state === 'cancelled' ? 'bg-red-400' : 'bg-green-600'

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
            <StepIcon state={step.state} />
            <div className="min-w-0 pt-0.5">
              <p className={cn('text-sm font-medium', labelColor(step.state))}>{step.label}</p>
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
            <StepIcon state={step.state} />
            <p className={cn('mt-2 text-sm font-medium', labelColor(step.state))}>{step.label}</p>
            {step.at && <p className="text-xs text-gray-500">{formatStamp(step.at)}</p>}
            {step.note && <p className="text-xs font-medium text-amber-700">{step.note}</p>}
          </li>
        ))}
      </ol>
    </>
  )
}

// ---------- full result ----------

const HISTORY_LABEL: Record<Status, string> = {
  REQUESTED: 'Reservation requested',
  CONFIRMED: 'Reservation confirmed',
  IN_PROGRESS: 'Pickup in progress',
  COMPLETED: 'Pickup completed',
  LATE: 'Marked late',
  CANCELLED: 'Reservation cancelled',
}

function historyLabel(h: TrackingHistoryEntry, data: TrackingResult) {
  const s = normalizeStatus(h.status)
  if (!s) return `Status: ${titleCase(h.status)}`
  if (s === 'CONFIRMED' && h.type === 'MODIFIED' && data.modifiedByTerminal) return 'Confirmed with a new time'
  return HISTORY_LABEL[s]
}

export function TrackingResultView({ data, cargoUnitID }: { data: TrackingResult; cargoUnitID: string }) {
  const status = normalizeStatus(data.status)
  const units = data.cargoUnits
  const initial = Math.max(0, units.findIndex((u) => u.cargoUnitID.toUpperCase() === cargoUnitID.trim().toUpperCase()))
  const [selected, setSelected] = useState(initial)
  const unit = units[selected] as TrackingCargoUnit | undefined

  const terminalName = data.terminal.name ?? data.terminal.id
  const pickupWindow = data.window ? formatWindow(data.window.start, data.window.end) : null
  const requestedAt = formatWindow(data.requestedStartAt)
  const windowStart = parse(data.window?.start)
  const updates = [...data.history].reverse()
  const mapsHref = data.terminal.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([terminalName, data.terminal.address].filter(Boolean).join(', '))}`
    : null

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      {/* Header */}
      <Card>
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
      </Card>

      {/* Timeline */}
      <Card>
        <h2 className="mb-5 text-base font-semibold text-gray-900">Reservation Timeline</h2>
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
              {windowStart ? <span className="font-medium text-blue-600">{`${dayLabel(windowStart)} ${time(windowStart)}`}</span> : 'Not yet scheduled'}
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
              {data.modifiedByTerminal && status !== 'CANCELLED' && (
                <span className="mt-0.5 block text-xs font-medium text-amber-700">Terminal changed the requested time</span>
              )}
            </Row>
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
              {pickupWindow ?? <span className="text-gray-500">{status === 'CANCELLED' ? 'Cancelled' : 'Awaiting terminal confirmation'}</span>}
            </Row>
            {requestedAt && (data.modifiedByTerminal || !pickupWindow) && <Row label="You Requested">{requestedAt}</Row>}
            <Row label="Driver">{data.driver.name ?? '—'}</Row>
            {data.equipment.length > 0 && <Row label="Equipment">{data.equipment.map(titleCase).join(', ')}</Row>}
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
          {units.length > 1 && (
            <div className="-mt-1 mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Cargo units">
              {units.map((u, i) => (
                <button
                  key={u.cargoUnitID}
                  type="button"
                  role="tab"
                  aria-selected={i === selected}
                  onClick={() => setSelected(i)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                    i === selected ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                  )}
                >
                  {u.cargoUnitID}
                </button>
              ))}
            </div>
          )}
          {unit ? (
            <dl>
              <Row label="Cargo Unit ID">{unit.cargoUnitID}</Row>
              <Row label="Vessel">{unit.vessel ?? '—'}</Row>
              <Row label="Commodity">{unit.hazmatClass ? joinDot([unit.hazmatClass, unit.unNumber]) : 'Non-hazardous'}</Row>
              <Row label="Weight">{formatWeight(unit) ?? '—'}</Row>
              {unit.equipmentType && <Row label="Equipment">{titleCase(unit.equipmentType)}</Row>}
              <Row label="BCO">{unit.bcoName ?? '—'}</Row>
              <Row label="Origin → Destination">{route(unit) ?? '—'}</Row>
            </dl>
          ) : (
            <p className="text-sm text-gray-500">No cargo units on this reservation.</p>
          )}
        </Card>

        <Card title="Recent Updates">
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
