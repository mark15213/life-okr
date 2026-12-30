import { NextRequest, NextResponse } from 'next/server';
import { hasValidAuthSession } from '@/lib/auth';
import { taskErrorResponse } from '@/lib/tasks/http';
import { transaction } from '@/lib/tasks/query';
import { closeTask, type TaskOutcome } from '@/lib/tasks/store';

/**
 * The body behind both `POST .../complete` and `POST .../wont-do`.
 *
 * Two routes rather than one route with an outcome in the body: the outcome is not a
 * parameter of the request so much as which request it is, and a mistyped body field would
 * otherwise silently fall back to whichever outcome the default happened to be — the one
 * mistake here that quietly rewrites history, since only a completed task scores as work done.
 *
 * The day's total is rebuilt from the tasks table rather than incremented, so it must not also
 * be written to `tasks_completed`: that column holds manual entries and the two are summed.
 */
export async function closeTaskRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
  outcome: TaskOutcome
): Promise<NextResponse> {
  if (!hasValidAuthSession(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: 'A task id is required' }, { status: 400 });
  }

  try {
    const task = await transaction((db) => closeTask(db, id, outcome, new Date()));
    return NextResponse.json({ closed: { id: task.id, title: task.title, outcome } });
  } catch (error) {
    return taskErrorResponse(error);
  }
}
