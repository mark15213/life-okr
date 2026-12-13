import type { DailyRecord, TokenUsageRow } from '../db';

export type TokenEntry = Pick<TokenUsageRow, 'date' | 'tool' | 'total_tokens' | 'source'>;
type Day = { date: string; total: number; tools: Partial<Record<TokenEntry['tool'], TokenEntry>> };
export type ChartDay = Pick<DailyRecord, 'date' | 'focus_minutes' | 'tasks_completed' | 'exercises'> & {
  total_tokens: number;
};

// A daily sync is a replacement, never an increment. Keep other tools and older history.
export function overlayUsage(legacy: TokenUsageRow[], synced: TokenUsageRow[]) {
  const rows = new Map<string, TokenUsageRow>();
  for (const row of [...legacy, ...synced]) rows.set(row.date + ':' + row.tool, row);
  return [...rows.values()].sort((a, b) => b.date.localeCompare(a.date) || a.tool.localeCompare(b.tool));
}

export function usageDays(entries: TokenEntry[]) {
  const byDate = new Map<string, Day>();
  for (const row of entries) {
    const day: Day = byDate.get(row.date) ?? { date: row.date, tools: {}, total: 0 };
    day.total += row.total_tokens - (day.tools[row.tool]?.total_tokens ?? 0);
    day.tools[row.tool] = row;
    byDate.set(row.date, day);
  }
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export function usageStats(entries: TokenEntry[], today: string) {
  const days = usageDays(entries);
  const average = (count: number) => {
    const start = new Date(Date.parse(today + 'T00:00:00Z') - (count - 1) * 86400000).toISOString().slice(0, 10);
    const recorded = days.filter(day => day.date >= start && day.date <= today);
    return recorded.length ? Math.round(recorded.reduce((sum, day) => sum + day.total, 0) / recorded.length) : undefined;
  };
  return { days, current: days.find(day => day.date === today), week: average(7), month: average(30) };
}

// Charts must also include days with usage but no habit record. Do not make synthetic
// habit records in the database or pass these chart rows into category statistics.
export function chartDays(records: DailyRecord[], entries: TokenEntry[]): ChartDay[] {
  const rows = new Map<string, ChartDay>(records.map(r => [r.date, { ...r, total_tokens: 0 }]));
  for (const { date, total } of usageDays(entries)) {
    const record = rows.get(date) ?? { date, focus_minutes: 0, tasks_completed: 0, exercises: 0 };
    rows.set(date, { ...record, total_tokens: total });
  }
  return [...rows.values()].sort((a, b) => b.date.localeCompare(a.date));
}
