'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import DashboardAnalytics from '@/components/DashboardAnalytics';
import CategoryBreakdown from '@/components/CategoryBreakdown';
import BackfillModal from '@/components/BackfillModal';
import type { DailyRecord, TokenUsageRow } from '@/lib/db';
import { withTicktickSummed } from '@/lib/utils';
import { ArrowLeft } from 'lucide-react';
import useSWR from 'swr';
import { usePasscode } from '@/lib/usePasscode';

type DailyRecordWithTokens = DailyRecord & { total_tokens: number };

export default function AnalyticsPage() {
    const { isAuthed, isChecking } = usePasscode();
    const fetcher = async (url: string) => {
        const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        if (res.status === 401) window.dispatchEvent(new Event('hustle-auth-changed'));
        if (!res.ok) throw new Error(`Request failed: ${res.status}`);
        return res.json();
    };
    const { data: recordsData, mutate } = useSWR(isAuthed ? '/api/records?days=365' : null, fetcher);
    const { data: tokensData, mutate: mutateTokens } = useSWR(isAuthed ? '/api/tokens?days=365' : null, fetcher);

    const loading = !recordsData || !tokensData;

    // Memoized so the two consumers below don't each recompute on every render. The `|| []`
    // fallbacks live inside the callback on purpose — hoisting them would mint a fresh array
    // identity every pass and defeat the memo (and the consumers' own memos with it).
    const records: DailyRecordWithTokens[] = useMemo(() => {
      const baseRecords: DailyRecord[] = recordsData?.records || [];
      const tokenEntries: TokenUsageRow[] = tokensData?.entries || [];
      const tokensByDate = new Map<string, number>();
      for (const e of tokenEntries) {
        tokensByDate.set(e.date, (tokensByDate.get(e.date) ?? 0) + e.total_tokens);
      }
      return baseRecords.map((r) => ({
        ...withTicktickSummed(r),
        total_tokens: tokensByDate.get(r.date) ?? 0,
      }));
    }, [recordsData, tokensData]);

    // Backfill can write tokens as well as daily_records, so both sources have to
    // revalidate — refreshing only the records would leave a backfilled token total invisible.
    const fetchData = () => {
        mutate();
        mutateTokens();
    };

    if (!isChecking && !isAuthed) {
        return <main className="min-h-screen flex items-center justify-center bg-zinc-50"><Link href="/" className="text-sm font-medium text-zinc-700 underline">Unlock on the dashboard to view analytics</Link></main>;
    }

    if (isChecking || loading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-zinc-50">
                <div className="w-12 h-12 border-4 border-zinc-300 border-t-zinc-800 rounded-full animate-spin"></div>
            </div>
        );
    }

    return (
        <main className="min-h-screen bg-zinc-50 relative overflow-hidden font-sans text-zinc-900 selection:bg-zinc-200">
            <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/cubes.png')] opacity-[0.03] mix-blend-multiply pointer-events-none" />
            <div className="absolute top-[-20%] left-[-10%] w-[70vw] h-[70vw] rounded-full bg-gradient-to-br from-blue-100/40 to-transparent blur-3xl pointer-events-none" />

            <div className="max-w-7xl mx-auto relative z-10 px-4 sm:px-8 py-12 md:py-20">
                <header className="mb-12 flex items-end justify-between border-b border-zinc-200 pb-6">
                    <div className="flex items-center gap-4">
                        <Link
                            href="/"
                            className="flex items-center gap-1.5 text-sm font-medium text-zinc-400 hover:text-zinc-900 transition-colors"
                        >
                            <ArrowLeft className="w-4 h-4" />
                            Back
                        </Link>
                        <h1 className="text-4xl md:text-5xl font-semibold tracking-tight text-zinc-900">
                            Analytics
                        </h1>
                    </div>
                    <div className="flex items-center">
                        <BackfillModal onSuccess={fetchData} />
                    </div>
                </header>

                <div className="w-full space-y-8">
                    <DashboardAnalytics records={records} />
                    <CategoryBreakdown records={records} />
                </div>
            </div>
        </main>
    );
}
