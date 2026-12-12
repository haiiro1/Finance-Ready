import type {
  RenewalActionResponse,
  RenewalPayRequest,
  RenewalSkipRequest,
  Subscription,
  SubscriptionCreate,
  SubscriptionListResponse,
  SubscriptionRenewalList,
  SubscriptionStatus,
  SubscriptionUpdate,
} from '@finance-ready/shared-types';
import { request } from '../transactions/transactionsApi';

export type SubscriptionAction = 'pause' | 'resume' | 'cancel' | 'archive';

export function listSubscriptions(
  token: string,
  params: {
    status?: SubscriptionStatus;
    include_archived?: boolean;
    cursor?: string;
    limit?: number;
  } = {},
): Promise<SubscriptionListResponse> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const text = query.toString();
  return request(token, `/subscriptions${text ? `?${text}` : ''}`);
}

export function createSubscription(token: string, data: SubscriptionCreate): Promise<Subscription> {
  return request(token, '/subscriptions', { method: 'POST', body: JSON.stringify(data) });
}

export function updateSubscription(
  token: string,
  id: number,
  data: SubscriptionUpdate,
): Promise<Subscription> {
  return request(token, `/subscriptions/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
}

export function changeSubscriptionStatus(
  token: string,
  id: number,
  action: SubscriptionAction,
): Promise<Subscription> {
  return request(token, `/subscriptions/${id}/${action}`, { method: 'POST' });
}

export function listRenewals(token: string, id: number): Promise<SubscriptionRenewalList> {
  return request(token, `/subscriptions/${id}/renewals`);
}

export function payRenewal(
  token: string,
  id: number,
  data: RenewalPayRequest,
): Promise<RenewalActionResponse> {
  return request(token, `/subscriptions/${id}/renewals/pay`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function skipRenewal(
  token: string,
  id: number,
  data: RenewalSkipRequest,
): Promise<RenewalActionResponse> {
  return request(token, `/subscriptions/${id}/renewals/skip`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}
