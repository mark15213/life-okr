import { NextRequest, NextResponse } from 'next/server';
import { bridgeAuthorized, parseSnapshot, serializeCommand } from '@/lib/tasks/bridge';
import { taskErrorResponse } from '@/lib/tasks/http';
import { transaction } from '@/lib/tasks/query';
import { syncReminders } from '@/lib/tasks/store';

export const dynamic = 'force-dynamic';

/**
 * One round with the Mac bridge: it posts what Apple Reminders holds, the reply says what to
 * change there. Apple offers no server-side access to Reminders, so this has to be driven
 * from a signed-in device.
 */
export async function POST(request: NextRequest) {
  if (!bridgeAuthorized(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const snapshot = parseSnapshot(body);
  if (!snapshot.ok) return NextResponse.json({ error: snapshot.error }, { status: 400 });

  try {
    const result = await transaction((db) => syncReminders(db, snapshot, new Date()));
    return NextResponse.json({ ...result, commands: result.commands.map(serializeCommand) });
  } catch (error) {
    return taskErrorResponse(error);
  }
}
