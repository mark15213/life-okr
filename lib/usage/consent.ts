import { WRITE } from './common';

// The page has no scripts, third-party assets, or secrets embedded in the URL.
export function consent(scopes: string[]) {
  const write = scopes.includes(WRITE);
  return new Response(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>授权 Codex · Hustle</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f7f6f1;color:#152739;font:16px/1.65 system-ui,sans-serif}
main{margin:8vh auto;max-width:480px;padding:28px}header{font:700 26px Georgia;border-bottom:3px double;padding-bottom:14px}
h1{font-size:27px;margin:28px 0 8px}p,small{color:#506173}section{border-block:1px solid #c3c9cd;margin:24px 0;padding:16px 0}
label,small{display:block}button,input[type=password]{border-radius:8px;padding:14px;width:100%;font:inherit}
input{accent-color:#12365c}input[type=password]{background:white;border:1px solid #84919d;margin:8px 0}
button{background:#12365c;color:white;font-weight:600;border:0;cursor:pointer;margin:18px 0}
</style></head><body><main><header>Hustle</header><h1>连接这台电脑上的 Codex</h1>
<p>仅在你刚刚从本机发起连接时继续。此授权最长有效 30 天。你可以关闭页面取消连接。</p>
<form method="post"><section>
<strong>读取我的每日 Token 记录</strong><small>仅含已上报的日期、工具、来源、用量和更新时间。已绑定看板的账号可在登录 Hustle 后查看 AI Usage。</small>
${write ? '<label><input type="checkbox" name="write" value="yes"> 允许写入我的每日 Token 总量</label><small>仅支持最近 30 天的 Codex 和 Antigravity。未勾选时不会授予写入权限。</small>' : ''}
</section><label>一次性邀请码<input type="password" name="invite" autocomplete="off" required maxlength="43" minlength="43"></label>
<small>只填写 Hustle 发给你的邀请码。请勿填写账号密码或 API 密钥。</small>
<button type="submit">确认授权并返回 Codex</button></form></main></body></html>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' http://127.0.0.1:*",
      'Referrer-Policy': 'strict-origin', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
    },
  });
}
