import * as React from 'react';
import { Link } from '@tanstack/react-router';
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import type { DashboardVariant, TerminalAnalyticsData, TerminalCapacityRecord } from './analytics-types';
import { ANALYTICS_CHART_COLORS, appliesOnDate, startOfDay } from './analytics-utils';

interface TerminalAnalyticsDashboardProps {
  data?: TerminalAnalyticsData;
  terminalCapacityRecords: TerminalCapacityRecord[];
  variant?: DashboardVariant;
}

export function TerminalAnalyticsDashboard({
  data,
  terminalCapacityRecords,
  variant = 'full',
}: TerminalAnalyticsDashboardProps) {
  const isCompact = variant === 'compact';
  const now = new Date();

  const summary = data?.summary;

  const outcomeChartData = React.useMemo(() => {
    if (!summary?.outcomes) return [];
    return Object.entries(summary.outcomes)
      .filter(([, count]) => count > 0)
      .map(([status, count]) => ({ name: status, value: count }));
  }, [summary]);

  const equipmentChartData = React.useMemo(() => {
    return (data?.equipmentUsage || []).map((item) => ({
      name: item.equipmentType,
      durationMins: item.totalDurationMins,
      moves: item.moveCount,
    }));
  }, [data?.equipmentUsage]);

  const gangChartData = React.useMemo(() => {
    return (data?.gangUsage || []).map((item) => ({
      name: item.gangName,
      durationMins: item.totalDurationMins,
      moves: item.moveCount,
    }));
  }, [data?.gangUsage]);

  const timeSeriesData = React.useMemo(() => {
    return (data?.timeSeries || []).map((point) => ({
      bucket: point.bucket,
      reservations: point.totalReservations,
      equipmentDurationMins: point.equipmentDurationMins,
    }));
  }, [data?.timeSeries]);

  const terminalCapacityTrendData = React.useMemo(() => {
    if (terminalCapacityRecords.length === 0) return [];

    const recordsByPriority = [...terminalCapacityRecords].sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()
    );
    const today = startOfDay(now);

    return Array.from({ length: 14 }, (_, offset) => {
      const day = new Date(today);
      day.setDate(today.getDate() + offset);

      const activeForDay = recordsByPriority.filter((record) => appliesOnDate(record, day));
      const chosen =
        activeForDay.find((record) => record.capacityType.toUpperCase() === 'TEMPORARY') ??
        activeForDay.find((record) => record.capacityType.toUpperCase() === 'MAXIMUM') ??
        activeForDay[0];

      return {
        date: day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        fullDate: day.toISOString().split('T')[0],
        capacity: chosen?.capacity ?? 0,
      };
    });
  }, [terminalCapacityRecords, now]);

  if (!data || !summary) return null;

  const cardPad = isCompact ? 'p-4' : 'p-6';
  const cardLabel = isCompact ? 'text-xs' : 'text-sm';
  const cardValue = isCompact ? 'text-2xl' : 'text-3xl';

  return (
    <div className={isCompact ? 'mb-8' : ''}>
      {/* KPI Cards */}
      <div className="mb-6 grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className={`border rounded-lg ${cardPad} bg-white shadow-sm`}>
          <div className={`${cardLabel} text-gray-600 mb-1`}>Total Reservations</div>
          <div className={`${cardValue} font-bold text-blue-600`}>{summary.totalReservations}</div>
          <div className="text-xs text-gray-500 mt-1">In selected date range</div>
        </div>
        <div className={`border rounded-lg ${cardPad} bg-white shadow-sm`}>
          <div className={`${cardLabel} text-gray-600 mb-1`}>Total Moves</div>
          <div className={`${cardValue} font-bold text-purple-600`}>{summary.totalMoves}</div>
          <div className="text-xs text-gray-500 mt-1">Equipment &amp; cargo moves</div>
        </div>
        <div className={`border rounded-lg ${cardPad} bg-white shadow-sm`}>
          <div className={`${cardLabel} text-gray-600 mb-1`}>Total Duration</div>
          <div className={`${cardValue} font-bold text-emerald-600`}>
            {Math.round(summary.totalDurationMins / 60)} hrs
          </div>
          <div className="text-xs text-gray-500 mt-1">{summary.totalDurationMins} mins scheduled</div>
        </div>
        <div className={`border rounded-lg ${cardPad} bg-white shadow-sm`}>
          <div className={`${cardLabel} text-gray-600 mb-1`}>Cancellations</div>
          <div className={`${cardValue} font-bold text-red-600`}>{summary.cancellations.total}</div>
          <div className="text-xs text-gray-500 mt-1">
            TC: {summary.cancellations.transportationCoordinator} &middot; Terminal: {summary.cancellations.terminal}
          </div>
        </div>
      </div>

      {/* Outcomes & Reservations Over Time */}
      <div className={isCompact ? 'grid grid-cols-1 gap-4' : 'mb-6 grid grid-cols-1 lg:grid-cols-2 gap-4'}>
        <div className={`border rounded-lg ${cardPad} bg-white shadow-sm`}>
          <h3 className="text-lg font-semibold mb-3">Reservation Outcomes</h3>
          {outcomeChartData.length === 0 ? (
            <div className="text-sm text-gray-600">No outcome data in this range</div>
          ) : (
            <div className={isCompact ? 'h-56' : 'h-72'}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={outcomeChartData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={isCompact ? 70 : 90}
                    label
                  >
                    {outcomeChartData.map((entry, idx) => (
                      <Cell key={entry.name} fill={ANALYTICS_CHART_COLORS[idx % ANALYTICS_CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-gray-600">
            {outcomeChartData.map((entry, idx) => (
              <div key={entry.name} className="flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: ANALYTICS_CHART_COLORS[idx % ANALYTICS_CHART_COLORS.length] }}
                />
                <span className="truncate">
                  {entry.name}: {entry.value}
                </span>
              </div>
            ))}
          </div>
        </div>

        {!isCompact && (
          <div className={`border rounded-lg ${cardPad} bg-white shadow-sm`}>
            <h3 className="text-lg font-semibold mb-3">Reservations Over Time</h3>
            {timeSeriesData.length === 0 ? (
              <div className="h-72 flex items-center justify-center text-sm text-gray-600 border border-dashed rounded-md">
                No reservation activity in this range
              </div>
            ) : (
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={timeSeriesData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="reservations" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Equipment & Gang Usage */}
      {!isCompact && (
        <div className="mb-6 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className={`border rounded-lg ${cardPad} bg-white shadow-sm`}>
            <h3 className="text-lg font-semibold mb-3">Equipment Usage (Minutes)</h3>
            {equipmentChartData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-gray-600 border border-dashed rounded-md">
                No equipment usage data
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={equipmentChartData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="durationMins" fill="#22c55e" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className={`border rounded-lg ${cardPad} bg-white shadow-sm`}>
            <h3 className="text-lg font-semibold mb-3">Gang Usage (Minutes)</h3>
            {gangChartData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-gray-600 border border-dashed rounded-md">
                No gang usage data
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={gangChartData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="durationMins" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Terminal Capacity Trend */}
      {!isCompact && (
        <div className="mb-6">
          <div className={`border rounded-lg ${cardPad} bg-white shadow-sm`}>
            <h3 className="text-lg font-semibold mb-3">Terminal Capacity Trend (Next 14 Days)</h3>
            {terminalCapacityTrendData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-gray-600 border border-dashed rounded-md">
                No terminal capacity schedules available
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={terminalCapacityTrendData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="capacity" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {isCompact && (
        <div className="flex justify-end mt-2">
          <Link to="/analytics" className="text-sm text-blue-600 hover:underline">
            View full analytics &rarr;
          </Link>
        </div>
      )}
    </div>
  );
}