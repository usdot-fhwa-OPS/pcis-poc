export type Primitive = string | number | boolean | null | undefined;

export interface TerminalCapacityRecord {
  capacity: number;
  capacityType: string;
  isActive: boolean;
  startDate: Date | null;
  endDate: Date | null;
  repeat: string;
  repeatConfig: Record<string, unknown>;
  updatedAt: Date;
}

export interface StatusDistribution {
  [status: string]: number;
}

export interface UpcomingEvent {
  cargoUnitID: string | null;
  containerID?: string | null;
  when: string;
  hoursUntil: number;
  containerStatus: string;
  bookingStatus: string;
  reservationStatus: string;
}

export interface OutcomeCounts {
  CONFIRMED: number;
  NO_SHOW: number;
  CANCELLED: number;
  LATE: number;
  COMPLETED: number;
}

export interface CancellationBreakdown {
  total: number;
  transportationCoordinator: number;
  terminal: number;
  other: number;
}

export interface MetricsSummary {
  totalReservations: number;
  totalMoves: number;
  totalDurationMins: number;
  outcomes: OutcomeCounts;
  cancellations: CancellationBreakdown;
}

export interface EquipmentUsageItem {
  equipmentType: string;
  moveCount: number;
  reservationCount: number;
  totalDurationMins: number;
}

export interface GangUsageItem {
  gangId: string;
  gangName: string;
  moveCount: number;
  reservationCount: number;
  totalDurationMins: number;
}

export interface TimeSeriesPoint {
  bucket: string;
  totalReservations: number;
  outcomes: OutcomeCounts;
  cancellations: {
    transportationCoordinator: number;
    terminal: number;
    other: number;
  };
  equipmentDurationMins: number;
  gangDurationMins: number;
}

export interface AppliedMetricsFilters {
  terminalId: string;
  from: string;
  to: string;
  direction: string | null;
  equipment: string | null;
  bucket: 'day' | 'week';
}

export interface TerminalAnalyticsData {
  filters?: AppliedMetricsFilters;
  summary?: MetricsSummary;
  equipmentUsage?: EquipmentUsageItem[];
  gangUsage?: GangUsageItem[];
  timeSeries?: TimeSeriesPoint[];
}

export interface BCOAnalyticsData {
  cargoStatus: StatusDistribution;
  shipmentTimeline: UpcomingEvent[];
  transportationAssignmentSummary: StatusDistribution;
}

export interface TransOpAnalyticsData {
  workloadByStatus: StatusDistribution;
  decisionSummary: StatusDistribution;
  calendarEvents: UpcomingEvent[];
}

export interface AnalyticsContext {
  email: string | null;
  destination: string | null;
  itemCount: number;
}

export interface AnalyticsResponse extends TerminalAnalyticsData {
  ok: boolean;
  role?: string;
  message?: string;
  context?: AnalyticsContext;
  data?: TerminalAnalyticsData | BCOAnalyticsData | TransOpAnalyticsData;
}

export type DashboardVariant = 'full' | 'compact';