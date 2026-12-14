import { useEffect, useState } from 'react';
import { useAuthenticator } from '@aws-amplify/ui-react';
import { fetchAuthSession } from 'aws-amplify/auth';
import type { AnalyticsResponse, TerminalCapacityRecord } from './analytics-types';
import { unwrapDynamoValue, parseDateInput } from './analytics-utils';

const API_ENDPOINT = 'https://44ymq6eqfa.execute-api.us-east-1.amazonaws.com/metrics';
const TERMINAL_CAPACITY_API_ENDPOINT =
  'https://xlj2x9eurh.execute-api.us-east-1.amazonaws.com/dev/terminalCapacityList';

export interface MetricsFilters {
  terminalId?: string;
  from?: string;
  to?: string;
  direction?: 'IMPORT' | 'EXPORT' | '';
  equipment?: string;
  bucket?: 'day' | 'week';
}

export function useAnalyticsData(role: string, filters: MetricsFilters = {}) {
  const { user } = useAuthenticator();
  const [analyticsData, setAnalyticsData] = useState<AnalyticsResponse | null>(null);
  const [terminalCapacityRecords, setTerminalCapacityRecords] = useState<TerminalCapacityRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { terminalId, from, to, direction, equipment, bucket = 'day' } = filters;

  useEffect(() => {
    if (!user || role !== 'Terminal Operator') {
      setAnalyticsData(null);
      setTerminalCapacityRecords([]);
      return;
    }

    const controller = new AbortController();

    async function fetchAnalytics() {
      try {
        setLoading(true);
        setError(null);

        const session = await fetchAuthSession();
        const idToken = session.tokens?.idToken?.toString();
        if (!idToken) {
          throw new Error('No authentication token available');
        }
        
        const rawTerminalIds = String(session.tokens?.idToken?.payload?.['custom:terminalId'] || '');
        const userTerminalIds = rawTerminalIds
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean);
        
        const resolvedTerminalId = terminalId || userTerminalIds[0];
        
        const params = new URLSearchParams();
        if (resolvedTerminalId) params.set('terminalId', resolvedTerminalId);
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        if (direction) params.set('direction', direction);
        if (equipment) params.set('equipment', equipment);
        if (bucket) params.set('bucket', bucket);

        const url = params.toString() ? `${API_ENDPOINT}?${params.toString()}` : API_ENDPOINT;

        const response = await fetch(url, {
          method: 'GET',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.message || `HTTP error! status: ${response.status}`);
        }

        const data: AnalyticsResponse = await response.json();
        if (!data.ok) {
          throw new Error(data.message || 'Failed to fetch analytics');
        }

        setAnalyticsData(data);

        // Existing terminal capacity fetch (keep if capacity widgets are still displayed)
        const accessToken = session.tokens?.accessToken?.toString();
        if (accessToken) {
          const capacityResponse = await fetch(TERMINAL_CAPACITY_API_ENDPOINT, {
            method: 'GET',
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
          });

          if (capacityResponse.ok) {
            const capacityItems = await capacityResponse.json();
            const normalized = Array.isArray(capacityItems)
              ? capacityItems
                  .map((item): TerminalCapacityRecord | null => {
                    const unwrapped = unwrapDynamoValue(item) as Record<string, unknown>;
                    const startDate = parseDateInput(unwrapped.startDate);
                    const updatedAt = parseDateInput(unwrapped.updatedAt || unwrapped.createdAt);
                    const repeatConfigRaw = unwrapDynamoValue(unwrapped.repeatConfig);
                    const repeatConfig =
                      repeatConfigRaw && typeof repeatConfigRaw === 'object'
                        ? (repeatConfigRaw as Record<string, unknown>)
                        : {};

                    if (!startDate || !updatedAt) return null;

                    return {
                      capacity: Number(unwrapped.capacity || 0),
                      capacityType: String(unwrapped.capacityType || ''),
                      isActive: Boolean(unwrapped.isActive ?? true),
                      startDate,
                      endDate: parseDateInput(unwrapped.endDate),
                      repeat: String(unwrapped.repeat || 'Never'),
                      repeatConfig,
                      updatedAt,
                    };
                  })
                  .filter((item): item is TerminalCapacityRecord => item !== null)
              : [];

            setTerminalCapacityRecords(normalized);
          } else {
            setTerminalCapacityRecords([]);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const errorMessage = err instanceof Error ? err.message : 'Failed to fetch analytics data';
        setError(errorMessage);
        console.error('Analytics fetch error:', err);
      } finally {
        setLoading(false);
      }
    }

    fetchAnalytics();
    return () => controller.abort();
  }, [user, role, terminalId, from, to, direction, equipment, bucket]);

  return { analyticsData, terminalCapacityRecords, loading, error };
}