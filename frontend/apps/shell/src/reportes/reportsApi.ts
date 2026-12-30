import type { ObservedReport, ProjectionReport } from '@finance-ready/shared-types';
import { request } from '../transactions/transactionsApi';

export function getObservedReport(
  token: string,
  period: { from: string; to: string },
): Promise<ObservedReport> {
  const query = new URLSearchParams(period);
  return request<ObservedReport>(token, `/reports/observed?${query}`);
}

export function getProjections(
  token: string,
  horizon: number | { year: number },
): Promise<ProjectionReport> {
  const query = typeof horizon === 'number' ? `horizon_months=${horizon}` : `year=${horizon.year}`;
  return request<ProjectionReport>(token, `/reports/projections?${query}`);
}
