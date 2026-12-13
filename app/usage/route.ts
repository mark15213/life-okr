import { cookies } from 'next/headers';
import { browserOwner } from '@/lib/usage/browser';
import { config, COOKIE, failure } from '@/lib/usage/common';
import { query } from '@/lib/usage/database';
import { readUsage } from '@/lib/usage/records';
import { APP_TZ } from '@/lib/app-tz';

export const dynamic = 'force-dynamic';
const display = (n: number | undefined) => n === undefined ? '—' : n.toLocaleString('en-US');
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// This page has its own identity. Do not load the dashboard's gated /_next assets.
export async function GET() {
  if (!config()) return failure(404, 'disabled');
  const owner = await browserOwner(query, (await cookies()).get(COOKIE)?.value);
  const usage = owner ? await readUsage(query, owner, 30) : null;
  const entries = usage?.entries ?? [];
  const latest = entries.map(e => e.updated_at).sort().at(-1);
  const dates = Array.from(new Set(entries.map(e => e.date)));
  const tools = ['codex', 'antigravity'];
  const cards = tools.map(tool => {
    const rows = entries.filter(e => e.tool === tool);
    const total = rows.length ? rows.reduce((n, e) => n + e.total_tokens, 0) : undefined;
    return `<article><b>${tool === 'codex' ? 'Codex' : 'Antigravity'}</b>
      <strong>${display(total)}</strong>Token · 已记录 ${rows.length} 天</article>`;
  }).join('');
  const rows = dates.map(day => `<tr><th>${escape(day)}</th>${tools.map(tool => {
    const e = entries.find(r => r.tool === tool && r.date === day);
    return `<td>${display(e?.total_tokens)}${e ? '<small>' + (e.source === 'local' ? '本机' : '账号') + '</small>' : ''}</td>`;
  }).join('')}</tr>`).join('');
  const content = usage ? `
    <p>近 30 天 · ${escape(usage.start)} 至 ${escape(usage.end)}</p>
    <section>${cards}</section>
    ${rows ? `<div><table><thead><tr><th>日期</th><th>Codex</th><th>Antigravity</th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : '<p>连接成功。请在 Codex 中运行「同步我的 Token 用量」。</p>'}
    <p>按来源日期显示，空缺表示没有记录。本机数据仅覆盖采集设备。数据由客户端上报。</p>
    ${latest ? '<p>最近更新于 ' + escape(new Date(latest).toLocaleString('zh-CN', {timeZone:APP_TZ})) + '（' + escape(APP_TZ) + '）</p>' : ''}
    <form action="/usage/disconnect" method="post"><button>撤销本次 Codex 和浏览器授权</button></form>` :
    '<p>请在 Codex 中连接 Hustle 并授权读取，然后在完成授权的浏览器中打开此页。</p>';
  return new Response(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>我的 AI 用量 · Hustle</title><style>
    *{box-sizing:border-box}body{background:#f7f6f1;color:#162b40;font:15px/1.65 system-ui,sans-serif;margin:auto;max-width:810px;padding:40px 20px;font-variant-numeric:tabular-nums}
    header{display:flex;justify-content:space-between;align-items:center;padding-bottom:12px;border-bottom:4px double}header b{font:700 30px Georgia,serif}
    h1{margin:32px 0 8px;font-size:28px}section{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr));margin:26px 0}
    article{padding:18px 22px;background:white;border:1px solid #dbe1e7;border-radius:12px}
    strong,small{display:block}strong{font-size:26px;overflow-wrap:anywhere}small,p{color:#52647a}p{margin:6px 0}
    div{overflow:auto;margin-bottom:24px}table{width:100%;text-align:right;border-collapse:collapse}
    th,td{white-space:nowrap;padding:9px 4px;border-bottom:1px solid #ccd4dc}th:first-child{text-align:left}tbody th{font-weight:400}
    button{margin-top:26px;font:inherit;color:inherit;border:1px solid;border-radius:7px;padding:8px 14px;cursor:pointer;background:white}
    </style></head><body><header><b>Hustle</b>个人空间</header><main><h1>我的 AI 用量</h1>${content}</main></body></html>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy': 'strict-origin', 'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
