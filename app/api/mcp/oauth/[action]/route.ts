import { oauth } from '@/lib/usage/oauth';
import { query } from '@/lib/usage/database';
import { failure } from '@/lib/usage/common';

export const dynamic = 'force-dynamic';
export async function GET(req: Request, ctx: { params: Promise<{ action: string }> }) {
  try { return await oauth(query, (await ctx.params).action, req); }
  catch { return failure(503, 'temporarily_unavailable'); }
}
export const POST = GET;
