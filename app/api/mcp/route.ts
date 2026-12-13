import { handleMcp } from '@/lib/usage/server';
import { query } from '@/lib/usage/database';
import { failure } from '@/lib/usage/common';

export const dynamic = 'force-dynamic';
export async function POST(req: Request) {
  try { return await handleMcp(query, req); }
  catch { return failure(503, 'temporarily_unavailable'); }
}
export const GET = POST;
export const DELETE = POST;
