import { useEffect, useState } from 'react';
import { getFinancialPreferences } from './settingsApi';

/** ISO date (YYYY-MM-DD) of `now` in `timeZone`; the browser's zone when none is given. */
export function todayIn(timeZone?: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Today in the user's financial timezone, so "vencido" and default dates follow it and not the browser. */
export function useFinancialToday(token: string): string {
  const [today, setToday] = useState(() => todayIn());
  useEffect(() => {
    const controller = new AbortController();
    getFinancialPreferences(token, controller.signal)
      .then((preferences) => setToday(todayIn(preferences.timezone)))
      // Without preferences the browser date stays: it only differs near midnight.
      .catch(() => undefined);
    return () => controller.abort();
  }, [token]);
  return today;
}
