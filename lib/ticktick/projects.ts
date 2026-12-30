import { CAPTURE_LIST_KEYS, type TaskListKey } from '../tasks/lists';

export interface ProjectProfile {
  id?: string;
  name?: string;
  closed?: boolean | null;
}

function namedListKey(name: string | undefined): TaskListKey | null {
  const key = (name ?? '').trim().toLowerCase();
  for (const candidate of CAPTURE_LIST_KEYS) {
    if (key === candidate) return candidate;
  }
  return null;
}

/**
 * projectId → panel list. Archived ("closed") lists are skipped so a resurrected old list
 * named "Work" cannot shadow the live one. Inbox is added last and unconditionally: its id
 * comes from the sync payload, so no name matching is involved.
 */
export function buildListKeyByProjectId(
  profiles: ProjectProfile[] | undefined,
  inboxId: string | null | undefined
): Map<string, TaskListKey> {
  const map = new Map<string, TaskListKey>();
  for (const profile of profiles ?? []) {
    if (!profile?.id || profile.closed) continue;
    const key = namedListKey(profile.name);
    if (key) map.set(profile.id, key);
  }
  if (inboxId) map.set(inboxId, 'inbox');
  return map;
}
