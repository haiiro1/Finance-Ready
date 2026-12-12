import type { ObservedReport, ProjectionReport } from '@finance-ready/shared-types';
import { request } from '../transactions/transactionsApi';

export function getObservedReport(
  token: string,
  period: { from: string; to: string },
): Promise<ObservedReport> {
  const query = new URLSearchParams(period);
  return request<ObservedReport>(token, `/reports/observed?${query}`);
}

export function getProjections(token: string, horizonMonths: number): Promise<ProjectionReport> {
  return request<ProjectionReport>(token, `/reports/projections?horizon_months=${horizonMonths}`);
}
