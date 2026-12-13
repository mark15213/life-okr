'use client';

import useSWR from 'swr';
import type { TokenEntry } from './usage/dashboard';

type Feed = { entries: TokenEntry[]; today: string; canDisconnect: boolean };

// Partition the SWR cache when the dashboard locks or unlocks, and pick up
// uploads from the Mac while a dashboard stays open on another device.
export function useDashboardTokens(days: number, unlocked: boolean) {
  return useSWR<Feed>(['/api/tokens?days=' + days, unlocked], async ([url]: [string, boolean]) => {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('Unable to load AI usage');
    return response.json();
  }, { refreshInterval: 60000, revalidateOnFocus: true });
}
