import type { AppStore } from '../store/createStore';
import { changeUndone } from '../store/changeLogSlice';
import { planBlockingUndo, planRuleUndo, type ChangeEntry } from '../utils/changeLog';
import { onServer } from './onServer';

export type UndoResult = { done: true } | { done: false; reason: string };

/** Why an entry can't be undone at all, or null if it can be tried. */
export function undoBlocker(entry: ChangeEntry, profiles: Array<{ id: string; baseUrl: string; serverType: string }>): string | null {
  if (entry.undoneAt) return 'Already undone.';
  const profile = profiles.find((p) => p.id === entry.server.profileId);
  if (!profile) return 'This server is no longer saved.';
  if (profile.baseUrl !== entry.server.baseUrl || profile.serverType !== entry.server.serverType) {
    return 'This saved server now points somewhere else.';
  }
  return null;
}

const running = new Set<string>();

/**
 * Undoes one logged change on the server it was made on, whether or not that
 * server is active. It reads the server first and leaves alone anything that
 * changed since. Rejects if the server can't be reached.
 */
export async function undoChange(store: AppStore, entryId: string): Promise<UndoResult> {
  const state = store.getState();
  const entry = state.changeLog.entries.find((e) => e.id === entryId);
  if (!entry) return { done: false, reason: 'This entry is no longer in the log.' };
  const blocker = undoBlocker(entry, state.piholeUi.profiles);
  if (blocker) return { done: false, reason: blocker };
  if (running.has(entryId)) return { done: false, reason: 'Already being undone.' };

  running.add(entryId);
  try {
    const result = await onServer<UndoResult>(store, entry.server.profileId, async (server) => {
      const { change } = entry;
      if (change.type === 'blocking') {
        const plan = planBlockingUndo({ ...entry, change }, await server.getBlocking());
        if (plan.action === 'none') return { done: false, reason: plan.reason };
        await server.setBlocking({ enabled: plan.enabled, timerSeconds: plan.timerSeconds, source: 'undo' });
        return { done: true };
      }
      const plan = planRuleUndo(change, await server.getDomains());
      if (plan.action === 'none') return { done: false, reason: plan.reason };
      if (plan.action === 'delete') {
        await server.deleteDomain({ ...plan.rule, source: 'undo' });
      } else {
        const { id: _id, ...rule } = plan.rule;
        await server.addDomain({ ...rule, source: 'undo' });
      }
      return { done: true };
    });
    if (result.done) store.dispatch(changeUndone({ id: entryId, time: Date.now() }));
    return result;
  } finally {
    running.delete(entryId);
  }
}
