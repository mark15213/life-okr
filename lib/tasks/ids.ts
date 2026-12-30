import { randomBytes } from 'node:crypto';

/** 24 hex characters: the id shape every client already stores in queues and focus sessions. */
export function newTaskId(): string {
  return randomBytes(12).toString('hex');
}
