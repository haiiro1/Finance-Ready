import type { ObservedReport } from '@finance-ready/shared-types';
import { request } from '../transactions/transactionsApi';

export function getObservedReport(
  token: string,
  period: { from: string; to: string },
): Promise<ObservedReport> {
  const query = new URLSearchParams(period);
  return request<ObservedReport>(token, `/reports/observed?${query}`);
}
