import { NextResponse } from 'next/server';
import { getTodayRecord, ensureTodayRecord, getCumulativePushupBalance } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const [existingRecord, cumulativePushupBalance] = await Promise.all([
      getTodayRecord(),
      getCumulativePushupBalance()
    ]);

    const record = existingRecord ?? await ensureTodayRecord();

    return NextResponse.json({ record, cumulativePushupBalance }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Error fetching today record:', error);
    return NextResponse.json(
      { error: 'Failed to fetch today record' },
      { status: 500 }
    );
  }
}
