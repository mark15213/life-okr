import { NextRequest, NextResponse } from 'next/server';
import { hasValidAuthSession } from '@/lib/auth';
import { taskErrorResponse } from '@/lib/tasks/http';
import { CAPTURE_LIST_KEYS, type TaskListKey } from '@/lib/tasks/lists';
import { query } from '@/lib/tasks/query';
import { createTask, listOpenTasks, readRemindersStatus } from '@/lib/tasks/store';
import { sortPanelTasks, toPanelTask } from '@/lib/tasks/tasks';

export const dynamic = 'force-dynamic';

function isCaptureList(value: unknown): value is TaskListKey {
  return typeof value === 'string' && (CAPTURE_LIST_KEYS as readonly string[]).includes(value);
}

/** Reads are gated too: the dashboard's numbers are public, the task list is not. */
export async function GET(request: NextRequest) {
  if (!hasValidAuthSession(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const now = new Date();
    const [tasks, reminders] = await Promise.all([listOpenTasks(query), readRemindersStatus(query)]);
    return NextResponse.json({ tasks: sortPanelTasks(tasks.map((task) => toPanelTask(task, now))), reminders });
  } catch (error) {
    return taskErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  if (!hasValidAuthSession(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { title?: unknown; list?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) {
    return NextResponse.json({ error: 'A task title is required' }, { status: 400 });
  }
  if (!isCaptureList(body.list)) {
    return NextResponse.json(
      { error: `list must be one of ${CAPTURE_LIST_KEYS.join(', ')}` },
      { status: 400 }
    );
  }

  try {
    const now = new Date();
    // Echoed in panel shape so the client can show the row without another fetch.
    const task = toPanelTask(await createTask(query, title, body.list, now), now);
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    return taskErrorResponse(error);
  }
}
