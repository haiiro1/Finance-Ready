import type {
  Goal,
  GoalContributionCreate,
  GoalContributionListResponse,
  GoalContributionResult,
  GoalCreate,
  GoalListResponse,
  GoalUpdate,
} from '@finance-ready/shared-types';
import { request } from '../transactions/transactionsApi';

export function listGoals(token: string): Promise<GoalListResponse> {
  return request(token, '/goals');
}

export function createGoal(token: string, data: GoalCreate): Promise<Goal> {
  return request(token, '/goals', { method: 'POST', body: JSON.stringify(data) });
}

export function updateGoal(token: string, id: number, data: GoalUpdate): Promise<Goal> {
  return request(token, `/goals/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
}

export function setGoalArchived(token: string, id: number, archived: boolean): Promise<Goal> {
  return request(token, `/goals/${id}/${archived ? 'archive' : 'restore'}`, { method: 'POST' });
}

export function listContributions(
  token: string,
  id: number,
  offset = 0,
): Promise<GoalContributionListResponse> {
  return request(token, `/goals/${id}/contributions?limit=20&offset=${offset}`);
}

export function addContribution(
  token: string,
  id: number,
  data: GoalContributionCreate,
): Promise<GoalContributionResult> {
  return request(token, `/goals/${id}/contributions`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function deleteContribution(
  token: string,
  id: number,
  contributionId: number,
): Promise<Goal> {
  return request(token, `/goals/${id}/contributions/${contributionId}`, { method: 'DELETE' });
}
