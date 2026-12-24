import { useCallback, useEffect, useMemo, useState } from "react";
import FullCalendar, { useCalendarController } from "@fullcalendar/react";
import type { DatesSetInfo, EventClickInfo, EventDisplayInfo, EventInput } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import classicThemePlugin from "@fullcalendar/react/themes/classic";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { ContainerLetterE } from "../icons/container-letter-e";
import { ContainerLetterI } from "../icons/container-letter-i";

import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { listTerminalSchedule, ScheduledReservation } from "../reservation-cargo/reservation-manager-client";
import { formatDuration, formatReservationTime } from "../reservation-cargo/reservation-format";
import { listEquipments, TerminalHours } from "../terminal-resource/terminal-resource-manager-client";
import type { EquipmentDomain } from "../terminal-resource/equipment-domain";
import {
  businessHours,
  coordinatorKey,
  coordinatorName,
  DEFAULT_FILTERS,
  DEFAULT_TIME_ZONE,
  DIRECTIONS,
  directionLabel,
  displayStatus,
  gridTimeRange,
  BLOCK_COLOR,
  matchesFilters,
  ScheduleFilters,
  STATUSES,
  statusLabel,
  unitSummary,
} from "./schedule-model";

// Direction marker: the container "I" for imports, "E" for exports, both for a visit with each.
function DirectionIcon({ direction, className = "size-3.5" }: { direction: string; className?: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-px" role="img" aria-label={directionLabel(direction)}>
      {direction !== "EXPORT" && <ContainerLetterI className={className} aria-hidden />}
      {direction !== "IMPORT" && <ContainerLetterE className={className} aria-hidden />}
    </span>
  );
}

type Option = { value: string; label: string };

const VIEWS = [
  { value: "dayGridMonth", label: "Month" },
  { value: "timeGridWeek", label: "Week" },
] as const;

// Event times as HH:MM (24-hour) in every view, instead of FullCalendar's "7a" in month view.
const EVENT_TIME_FORMAT = { hour: "2-digit", minute: "2-digit", hour12: false } as const;

function MultiSelectFilter({ label, options, selected, onChange }: {
  label: string;
  options: Option[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const summary =
    selected.length === 0
      ? "All"
      : selected.length === 1
        ? options.find((o) => o.value === selected[0])?.label ?? selected[0]
        : `${selected.length} selected`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="bg-white justify-between gap-2 min-w-44">
          <span className="truncate">
            <span className="text-gray-500">{label}:</span> {summary}
          </span>
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {options.length === 0 && <p className="px-2 py-1.5 text-sm text-gray-500">None in this period</p>}
        {options.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.value}
            checked={selected.includes(o.value)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(on) =>
              onChange(on ? [...selected, o.value] : selected.filter((v) => v !== o.value))
            }
          >
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
        {selected.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <button type="button" className="w-full px-2 py-1.5 text-left text-sm text-gray-700 hover:bg-gray-100 rounded-sm" onClick={() => onChange([])}>
              Show all
            </button>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EventBlock({ info }: { info: EventDisplayInfo }) {
  const visit = info.event.extendedProps.visit as ScheduledReservation;
  const status = displayStatus(visit);
  const isMonth = info.view.type === "dayGridMonth";
  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden px-1 py-0.5 text-xs leading-tight"
      title={`${coordinatorName(visit)} · ${directionLabel(visit.direction)} · ${statusLabel(status)}`}
    >
      <div className="flex min-w-0 items-center gap-1">
        <DirectionIcon direction={visit.direction} />
        {info.timeText && <span className="shrink-0 font-medium">{info.timeText}</span>}
        <span className="truncate">{coordinatorName(visit)}</span>
      </div>
      {!isMonth && !info.isShort && (
        <div className="truncate opacity-90">
          {unitSummary(visit)} · {visit.equipment.map((e) => e.label).join(", ") || "No equipment"}
        </div>
      )}
    </div>
  );
}

function VisitDialog({ visit, timeZone, onClose }: { visit: ScheduledReservation | null; timeZone: string; onClose: () => void }) {
  return (
    <Dialog open={Boolean(visit)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        {visit && (
          <>
            <DialogHeader>
              <DialogTitle>Reservation {visit.confirmationCode}</DialogTitle>
              <DialogDescription>
                {directionLabel(visit.direction)} · {statusLabel(displayStatus(visit))}
                {visit.changeRequested ? " · Change requested" : ""}
                {visit.overtimeAccepted ? " · Overtime" : ""}
              </DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-gray-500">Start</dt>
              <dd>{formatReservationTime(visit.startAt, timeZone)}</dd>
              <dt className="text-gray-500">End</dt>
              <dd>{formatReservationTime(visit.endAt, timeZone)}</dd>
              <dt className="text-gray-500">Duration</dt>
              <dd>{formatDuration(visit.durationMins)}</dd>
              <dt className="text-gray-500">Transportation Coordinator</dt>
              <dd>
                {coordinatorName(visit)}
                {visit.requestingUserName && visit.requestingUserEmail ? (
                  <span className="text-gray-500"> ({visit.requestingUserEmail})</span>
                ) : null}
              </dd>
              <dt className="text-gray-500">Bill of Lading</dt>
              <dd>{visit.billOfLading ?? "—"}</dd>
              <dt className="text-gray-500">Equipment</dt>
              <dd>{visit.equipment.map((e) => e.label).join(", ") || "—"}</dd>
              {visit.gangs.length > 0 && (
                <>
                  <dt className="text-gray-500">Gangs</dt>
                  <dd>{visit.gangs.map((g) => g.name ?? g.gangId).join(", ")}</dd>
                </>
              )}
            </dl>
            <div className="mt-2 overflow-x-auto rounded-md border border-gray-200">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-left text-gray-600">
                  <tr>
                    <th className="px-3 py-2 font-medium">Cargo unit</th>
                    <th className="px-3 py-2 font-medium">Direction</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Equipment</th>
                    <th className="px-3 py-2 font-medium">Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {visit.moves.map((m) => (
                    <tr key={m.moveId} className="border-t border-gray-100">
                      <td className="px-3 py-2">{m.cargoUnitID}</td>
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5">
                          <DirectionIcon direction={m.direction ?? visit.direction} />
                          {directionLabel(m.direction ?? visit.direction)}
                        </span>
                      </td>
                      {/* The unit's Ongoing-tab status; the visit's when the API doesn't send one. */}
                      <td className="px-3 py-2">{m.pickupStatus ?? statusLabel(displayStatus(visit))}</td>
                      <td className="px-3 py-2">{m.equipmentLabel ?? "—"}</td>
                      <td className="px-3 py-2">{formatDuration(m.durationMins)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-gray-500">Times are in the terminal's time zone ({timeZone}).</p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// Month and week calendar of one terminal's visits, in the terminal's time zone and opening hours.
export function ScheduleCalendar({ terminal }: { terminal: TerminalHours }) {
  const timeZone = terminal.timezone || DEFAULT_TIME_ZONE;
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [visits, setVisits] = useState<ScheduledReservation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [equipmentTypes, setEquipmentTypes] = useState<Option[]>([]);
  const [filters, setFilters] = useState<ScheduleFilters>(DEFAULT_FILTERS);
  const [selected, setSelected] = useState<ScheduledReservation | null>(null);

  useEffect(() => {
    let cancelled = false;
    listEquipments(terminal.terminalId)
      .then((rows) => {
        if (cancelled) return;
        setEquipmentTypes(
          rows
            .map((r) => r.record as EquipmentDomain)
            .filter((r) => r?.equipmentType)
            .map((r) => ({ value: r.equipmentType, label: r.label || r.equipmentType }))
            .sort((a, b) => a.label.localeCompare(b.label))
        );
      })
      .catch(() => !cancelled && setEquipmentTypes([]));
    return () => { cancelled = true; };
  }, [terminal.terminalId]);

  const load = useCallback(async () => {
    if (!range) return;
    setLoading(true);
    try {
      const result = await listTerminalSchedule(terminal.terminalId, range.from, range.to);
      setVisits(result.items);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [terminal.terminalId, range]);

  useEffect(() => { load(); }, [load]);

  // startStr/endStr carry the offset, so this is the right instant whatever the calendar's time zone.
  const onDatesSet = useCallback((info: DatesSetInfo) => {
    const from = new Date(info.startStr).toISOString();
    const to = new Date(info.endStr).toISOString();
    setRange((prev) => (prev?.from === from && prev?.to === to ? prev : { from, to }));
  }, []);

  // Filter options: everything the terminal has, plus whatever shows up in the data (retired equipment, etc.).
  const equipmentOptions = useMemo(() => {
    const known = new Map(equipmentTypes.map((o) => [o.value, o.label]));
    for (const v of visits) for (const e of v.equipment) if (!known.has(e.equipmentType)) known.set(e.equipmentType, e.label);
    return [...known].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [equipmentTypes, visits]);

  const coordinatorOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const v of visits) if (coordinatorKey(v)) byKey.set(coordinatorKey(v), coordinatorName(v));
    for (const key of filters.coordinators) if (!byKey.has(key)) byKey.set(key, key);
    return [...byKey].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [visits, filters.coordinators]);

  const shown = useMemo(() => visits.filter((v) => matchesFilters(v, filters)), [visits, filters]);

  const events = useMemo<EventInput[]>(
    () =>
      shown.map((v) => ({
        id: v.reservationId,
        title: coordinatorName(v),
        start: v.startAt,
        end: v.endAt,
        color: BLOCK_COLOR,
        visit: v,
      })),
    [shown]
  );

  const { slotMinTime, slotMaxTime } = useMemo(() => gridTimeRange(terminal, visits, timeZone), [terminal, visits, timeZone]);
  const shading = useMemo(() => businessHours(terminal), [terminal]);
  const filtersChanged = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);

  // Our own toolbar (FullCalendar's buttons were low-contrast and didn't show the open view clearly).
  const calendar = useCalendarController();
  const viewType = calendar.view?.type ?? "timeGridWeek";
  const todayShown = calendar.getButtonState().today?.isDisabled ?? false;
  // Switching views always lands on the period that contains today.
  const switchView = (view: string) => {
    if (view !== viewType) calendar.changeView(view);
    calendar.today();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <MultiSelectFilter
          label="Direction"
          options={DIRECTIONS.map((d) => ({ value: d.value, label: d.label }))}
          selected={filters.directions}
          onChange={(directions) => setFilters((f) => ({ ...f, directions }))}
        />
        <MultiSelectFilter
          label="Equipment"
          options={equipmentOptions}
          selected={filters.equipment}
          onChange={(equipment) => setFilters((f) => ({ ...f, equipment }))}
        />
        <MultiSelectFilter
          label="Status"
          options={STATUSES.map((s) => ({ value: s.value, label: s.label }))}
          selected={filters.statuses}
          onChange={(statuses) => setFilters((f) => ({ ...f, statuses }))}
        />
        <MultiSelectFilter
          label="Transportation Coordinator"
          options={coordinatorOptions}
          selected={filters.coordinators}
          onChange={(coordinators) => setFilters((f) => ({ ...f, coordinators }))}
        />
        {filtersChanged && (
          <Button variant="ghost" onClick={() => setFilters(DEFAULT_FILTERS)}>
            Reset filters
          </Button>
        )}
        <span className="ml-auto text-sm text-gray-500" aria-live="polite">
          {loading ? "Loading…" : `${shown.length} of ${visits.length} reservations`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-700">
        {DIRECTIONS.map((d) => (
          <span key={d.value} className="inline-flex items-center gap-1.5">
            <DirectionIcon direction={d.value} className="size-4" />
            {d.label}
          </span>
        ))}
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          The schedule couldn't be loaded: {error}{" "}
          <button type="button" className="underline" onClick={load}>Try again</button>
        </p>
      )}

      <div className="rounded-md border border-gray-200 bg-white p-2">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" className="px-2" aria-label="Previous" onClick={() => calendar.prev()}>
              <ChevronLeft aria-hidden />
            </Button>
            <Button variant="outline" size="sm" className="px-2" aria-label="Next" onClick={() => calendar.next()}>
              <ChevronRight aria-hidden />
            </Button>
            <Button variant="outline" size="sm" disabled={todayShown} onClick={() => calendar.today()}>
              Today
            </Button>
          </div>
          <h2 className="text-base font-semibold text-gray-900" aria-live="polite">{calendar.view?.title}</h2>
          <div role="group" aria-label="Calendar view" className="inline-flex rounded-md border border-gray-300 p-0.5">
            {VIEWS.map((v) => {
              const active = viewType === v.value;
              return (
                <button
                  key={v.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => switchView(v.value)}
                  className={
                    "h-7 rounded px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 " +
                    (active ? "bg-gray-900 text-white" : "text-gray-700 hover:bg-gray-100")
                  }
                >
                  {v.label}
                </button>
              );
            })}
          </div>
        </div>
        <FullCalendar
          controller={calendar}
          plugins={[dayGridPlugin, timeGridPlugin, classicThemePlugin]}
          initialView="timeGridWeek"
          headerToolbar={false}
          className="!text-[13px]"
          eventTimeFormat={EVENT_TIME_FORMAT}
          timeZone={timeZone}
          weekends
          height="auto"
          allDaySlot={false}
          nowIndicator
          slotMinTime={slotMinTime}
          slotMaxTime={slotMaxTime}
          businessHours={shading}
          dayMaxEvents={4}
          eventDisplay="block"
          events={events}
          eventContent={(info: EventDisplayInfo) => <EventBlock info={info} />}
          eventClick={(info: EventClickInfo) => setSelected(info.event.extendedProps.visit as ScheduledReservation)}
          datesSet={onDatesSet}
        />
      </div>
      <p className="text-xs text-gray-500">
        Times are in the terminal's time zone ({timeZone}). Shaded times are outside opening hours.
      </p>

      <VisitDialog visit={selected} timeZone={timeZone} onClose={() => setSelected(null)} />
    </div>
  );
}
