import type {
  RenewalActionResponse,
  RenewalPayRequest,
  RenewalSkipRequest,
  Subscription,
  SubscriptionCreate,
  SubscriptionListResponse,
  SubscriptionParticipant,
  SubscriptionReimbursement,
  SubscriptionReimbursementRequest,
  SubscriptionResponsibility,
  SubscriptionShareRule,
  SubscriptionShareRuleUpdate,
  SubscriptionRenewalList,
  SubscriptionStatus,
  SubscriptionSummary,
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

export function listParticipants(
  token: string,
  includeArchived = false,
): Promise<{ items: SubscriptionParticipant[] }> {
  return request(token, `/subscriptions/participants?include_archived=${includeArchived}`);
}

export function createParticipant(token: string, alias: string): Promise<SubscriptionParticipant> {
  return request(token, '/subscriptions/participants', {
    method: 'POST',
    body: JSON.stringify({ alias }),
  });
}

export function renameParticipant(
  token: string,
  id: number,
  alias: string,
): Promise<SubscriptionParticipant> {
  return request(token, `/subscriptions/participants/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ alias }),
  });
}

export function archiveParticipant(token: string, id: number): Promise<SubscriptionParticipant> {
  return request(token, `/subscriptions/participants/${id}/archive`, { method: 'POST' });
}

export function getShareRule(token: string, id: number): Promise<SubscriptionShareRule> {
  return request(token, `/subscriptions/${id}/shares`);
}

export function setShareRule(
  token: string,
  id: number,
  data: SubscriptionShareRuleUpdate,
): Promise<SubscriptionShareRule> {
  return request(token, `/subscriptions/${id}/shares`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

export function listResponsibilities(
  token: string,
  status?: 'pending' | 'settled',
): Promise<{ items: SubscriptionResponsibility[] }> {
  return request(token, `/subscriptions/responsibilities${status ? `?status=${status}` : ''}`);
}

export function reimburse(
  token: string,
  responsibilityId: number,
  data: SubscriptionReimbursementRequest,
): Promise<SubscriptionReimbursement> {
  return request(token, `/subscriptions/responsibilities/${responsibilityId}/reimbursements`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function getSubscriptionSummary(token: string): Promise<SubscriptionSummary> {
  return request(token, '/subscriptions/summary');
}
