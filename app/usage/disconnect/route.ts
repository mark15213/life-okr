import { cookies } from 'next/headers';
import { disconnect } from '@/lib/usage/browser';
import { config, COOKIE, failure } from '@/lib/usage/common';
import { query } from '@/lib/usage/database';

export async function POST(req: Request) {
  const browser = (await cookies()).get(COOKIE)?.value;
  const cfg = config();
  if (!cfg || !browser || !(await disconnect(query, browser, req.headers.get('origin')))) {
    return failure(403, 'forbidden');
  }
  return new Response(null, { status: 303, headers: {
    Location: cfg.origin + '/#ai-usage', 'Cache-Control': 'no-store',
    'Set-Cookie': COOKIE + '=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
  } });
}
