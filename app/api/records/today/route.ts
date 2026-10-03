import { hasValidAuthSession } from '@/lib/auth';
import { NextResponse } from 'next/server';
import { getTodayRecord, ensureTodayRecord, getCumulativePushupBalance } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!hasValidAuthSession(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  try {
    const [existingRecord, cumulativePushupBalance] = await Promise.all([
      getTodayRecord(),
      getCumulativePushupBalance()
    ]);

    const record = existingRecord ?? await ensureTodayRecord();

    return NextResponse.json({ record, cumulativePushupBalance }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Error fetching today record:', error);
    return NextResponse.json(
      { error: 'Failed to fetch today record' },
      { status: 500 }
    );
  }
}
