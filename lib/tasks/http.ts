import { NextResponse } from 'next/server';
import { TaskNotFoundError } from './store';

export function taskErrorResponse(error: unknown): NextResponse {
  if (error instanceof TaskNotFoundError) {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  console.error('Task request failed:', error);
  return NextResponse.json({ error: 'Could not reach the task database' }, { status: 500 });
}
