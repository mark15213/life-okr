'use client';

import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Sparkles, X } from 'lucide-react';
import { formatTokens } from '@/lib/format';
import { usageStats, type TokenEntry } from '@/lib/usage/dashboard';

interface TokenCardProps {
  feed?: { entries: TokenEntry[]; today: string; canDisconnect: boolean };
  failed: boolean;
  onRetry: () => void;
}

const tools = [
  ['codex', 'Codex'],
  ['antigravity', 'Antigravity'],
  ['claude_code', 'Claude'],
] as const;
const compact = (n?: number) => n === undefined ? '—' : formatTokens(n);
const exact = (n?: number) => n === undefined ? '—' : n.toLocaleString('en-US');
const source = (entry?: TokenEntry) => entry?.source === 'account' ? 'Account' : entry?.source === 'local' ? 'Local' : '';

export default function TokenCard({ feed, failed, onRetry }: TokenCardProps) {
  const details = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const stats = feed && usageStats(feed.entries, feed.today);
  const today = stats?.current;
  useEffect(() => {
    if (window.location.hash === '#ai-usage') card.current?.scrollIntoView({ block: 'center' });
  }, []);

  return (
    <motion.div
      ref={card} id="ai-usage"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.15 }}
      whileHover={{ y: -3, boxShadow: '0 18px 40px -18px rgba(15, 23, 42, 0.22)' }}
      className="relative flex min-h-[390px] flex-col overflow-hidden rounded-lg border border-zinc-200/80 bg-white/85 p-6 shadow-[0_10px_30px_rgba(15,23,42,0.05)] backdrop-blur-md transition-all duration-300"
    >
      <div className="mb-5 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-3 text-xs font-semibold uppercase tracking-widest text-zinc-500">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-pink-100 bg-pink-50">
            <Sparkles className="h-4 w-4 text-pink-500" />
          </span>
          AI Usage
        </h2>
        {feed && <button type="button" onClick={() => details.current?.showModal()}
          className="rounded-md px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
          aria-haspopup="dialog" aria-label="AI usage details">Details</button>}
      </div>

      <div className="flex flex-1 flex-col items-center justify-center text-center">
        {failed ? <button onClick={onRetry} className="text-sm text-zinc-500 underline">Unable to load. Retry</button> : <>
          <motion.div key={today?.total} title={exact(today?.total)}
            initial={{ scale: 1.1, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
            className="text-5xl font-light tracking-tight text-zinc-900 tabular-nums sm:text-6xl">
            {compact(today?.total)}
          </motion.div>
          <div className="mt-2 text-sm font-medium text-zinc-400">Today&apos;s Tokens</div>
          <div className="mt-4 mb-3 flex flex-wrap justify-center gap-1.5">
            {tools.map(([key, label]) => {
              const row = today?.tools[key];
              return <span key={key} title={[exact(row?.total_tokens), source(row)].filter(Boolean).join(' · ')}
                className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-600">
                {label} {compact(row?.total_tokens)}
              </span>;
            })}
          </div>
        </>}
      </div>

      <div className="grid grid-cols-2 gap-3 border-t border-zinc-100 pt-4">
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-widest text-zinc-400">Week Avg</div>
          <div className="text-lg font-semibold text-zinc-900 tabular-nums" title={exact(stats?.week)}>{compact(stats?.week)}</div>
        </div>
        <div className="text-right">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-widest text-zinc-400">Month Avg</div>
          <div className="text-lg font-semibold text-zinc-900 tabular-nums" title={exact(stats?.month)}>{compact(stats?.month)}</div>
        </div>
      </div>

      <dialog ref={details} aria-labelledby="usage-title"
        className="fixed m-auto w-[min(94vw,760px)] rounded-2xl bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-zinc-900/30">
        <header className="flex items-center justify-between gap-3 px-5 py-4">
          <h3 id="usage-title" className="font-semibold">AI Usage <span className="text-sm font-normal text-zinc-500">· Last 30 days</span></h3>
          <button type="button" aria-label="Close" onClick={() => details.current?.close()} className="rounded-md p-2 hover:bg-zinc-100"><X size={16} /></button>
        </header>
        <div className="max-h-[55vh] overflow-auto border-y border-zinc-100">
          <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
            <thead className="sticky top-0 bg-zinc-50 text-xs text-zinc-500">
              <tr><th className="py-3 pl-5 text-left">Date</th>
                {tools.map(([key, label]) => <th key={key} className="px-3">{label}</th>)}
                <th className="pl-3 pr-5">Total</th></tr>
            </thead>
            <tbody>{stats?.days.map(day => (
              <tr key={day.date} className="border-t border-zinc-100">
                <th className="py-3 pl-5 text-left font-medium">{day.date}</th>
                {tools.map(([key]) => <td className="px-3 py-2" key={key}>{exact(day.tools[key]?.total_tokens)}
                  <small className="block text-zinc-500">{source(day.tools[key])}</small></td>)}
                <td className="pl-3 pr-5 font-semibold">{exact(day.total)}</td>
              </tr>
            ))}</tbody>
          </table>
          {!stats?.days.length && <p className="p-5 text-sm text-zinc-500">No usage recorded.</p>}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-xs text-zinc-500">
          <p>Daily averages use recorded days only. A dash means no report.</p>
          {feed?.canDisconnect && <form method="post" action="/usage/disconnect"
            onSubmit={event => { if (!window.confirm('Disconnect this Codex session? Saved usage will be kept.')) event.preventDefault(); }}>
            <button className="underline hover:text-zinc-900">Disconnect this Codex session</button>
          </form>}
        </footer>
      </dialog>
    </motion.div>
  );
}
