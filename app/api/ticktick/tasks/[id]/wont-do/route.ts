import { NextRequest } from 'next/server';
import { closeTaskRoute } from '../close';

export const dynamic = 'force-dynamic';

/**
 * Drop a task without doing it. It leaves the open list without ever counting as a
 * completed task. Reminders has no such state, so there it is simply ticked off.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return closeTaskRoute(request, params, 'wont-do');
}
