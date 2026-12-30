import { useEffect, useState } from 'react';
import type { SubscriptionResponsibility } from '@finance-ready/shared-types';
import { listResponsibilities } from '../subscriptions/subscriptionsApi';
import { errorMessage } from '../subscriptions/subscriptionText';
import type { TransactionsApiError } from '../transactions/transactionsApi';

/** What people still owe for shared subscriptions. `debts` is null while loading or on error. */
export function useSharedDebts(
  token: string | null,
  reloadKey: number,
  onUnauthorized: () => void,
) {
  const [result, setResult] = useState<{
    debts: SubscriptionResponsibility[] | null;
    error: string | null;
  }>({ debts: null, error: null });
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    listResponsibilities(token, 'pending')
      .then(({ items }) => {
        if (!cancelled) setResult({ debts: items, error: null });
      })
      .catch((caught: TransactionsApiError) => {
        if (cancelled) return;
        if (caught.status === 401) return onUnauthorized();
        setResult({ debts: null, error: errorMessage(caught) });
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey, onUnauthorized]);
  return result;
}
