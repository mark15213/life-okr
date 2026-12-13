import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { browserOwner } from '@/lib/usage/browser';
import { config, COOKIE } from '@/lib/usage/common';
import { query } from '@/lib/usage/database';
import { readUsage } from '@/lib/usage/records';
import { APP_TZ } from '@/lib/app-tz';

export const dynamic = 'force-dynamic';
export const metadata = { title: '我的 AI 用量 · Hustle', robots: { index: false, follow: false } };
const display = (n: number | undefined) => n === undefined ? '—' : n.toLocaleString('en-US');

export default async function UsagePage() {
  if (!config()) notFound();
  const owner = await browserOwner(query, (await cookies()).get(COOKIE)?.value);
  const usage = owner ? await readUsage(query, owner, 30) : null;
  const entries = usage?.entries ?? [];
  const latest = entries.map(e => e.updated_at).sort().at(-1);
  const dates = Array.from(new Set(entries.map(e => e.date)));
  const tools = ['codex', 'antigravity'];
  return <main className="min-h-screen bg-[#f7f6f1] text-[#162b40] px-5 pb-16">
    <div className="mx-auto max-w-3xl pt-10">
      <header className="flex items-center justify-between border-b-4 border-double pb-4">
        <span className="font-serif text-3xl font-bold tracking-tight">Hustle</span>
        <span className="text-sm">个人空间</span>
      </header>
      <h1 className="text-3xl font-semibold mt-9 mb-3">我的 AI 用量</h1>
      {!usage ? <p>请在 Codex 中连接 Hustle 并授权读取，然后在完成授权的浏览器中打开此页。</p> : <>
        <p className="text-sm text-slate-600">近 30 天 · {usage.start} 至 {usage.end}</p>
        <section className="grid sm:grid-cols-2 gap-4 my-7">
          {tools.map(tool => {
            const rows = entries.filter(e => e.tool === tool);
            return <div key={tool} className="rounded-xl border border-slate-200 bg-white px-5 py-4">
              <h2 className="font-medium">{tool === 'codex' ? 'Codex' : 'Antigravity'}</h2>
              <p className="mt-3 text-2xl tabular-nums font-bold">{display(rows.length ? rows.reduce((n, e) => n + e.total_tokens, 0) : undefined)}</p>
              <p className="text-sm text-slate-600 mt-1">Token · 已记录 {rows.length} 天</p>
            </div>;
          })}
        </section>
        {dates.length ? <div className="overflow-x-auto">
          <table className="text-right w-full text-sm tabular-nums">
            <thead><tr className="border-b border-slate-400"><th className="text-left py-3">日期</th><th>Codex</th><th>Antigravity</th></tr></thead>
            <tbody>{dates.map(date => <tr key={date} className="border-b border-slate-200">
              <td className="py-3 text-left whitespace-nowrap">{date}</td>
              {tools.map(tool => {
                const e = entries.find(row => row.tool === tool && row.date === date);
                return <td key={tool} className="pl-2 py-2">{display(e?.total_tokens)}
                  {e && <span className="block text-xs text-slate-500">{e.source === 'local' ? '本机' : '账号'}</span>}</td>;
              })}
            </tr>)}</tbody>
          </table>
        </div> : <p>连接成功。请在 Codex 中运行「同步我的 Token 用量」。</p>}
        <p className="mt-5 text-sm text-slate-600">按来源日期显示，空缺表示没有记录。本机数据仅覆盖当前采集设备。数据由客户端上报。</p>
        {latest && <p className="text-sm text-slate-600">最近更新于 {new Date(latest).toLocaleString('zh-CN', { timeZone: APP_TZ })}（{APP_TZ}）</p>}
        <form action="/usage/disconnect" method="post" className="mt-10">
          <button type="submit" className="rounded-lg border px-4 py-2 text-sm hover:bg-white">撤销本次 Codex 和浏览器授权</button>
        </form>
      </>}
    </div>
  </main>;
}
