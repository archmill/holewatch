/**
 * The record of every change HoleWatch made on a server, and the rules for
 * undoing one. Kept on the phone only; it never holds a password.
 */
import type { BlockingState, DomainRule, RuleKind, RuleType, ServerType } from '../types/models';

export const MAX_CHANGES = 500;
export const MAX_CHANGE_AGE_MS = 90 * 24 * 3_600_000;

/** Where in the app a change was made. */
export type ChangeSource = 'overview' | 'top-bar' | 'rules' | 'quick-rule' | 'undo' | 'app';

export const SOURCE_LABELS: Record<ChangeSource, string> = {
  overview: 'Overview',
  'top-bar': 'Top bar',
  rules: 'Rules',
  'quick-rule': 'Quick rule',
  undo: 'Undo',
  app: 'HoleWatch',
};

export interface ChangedServer {
  profileId: string;
  label: string;
  serverType: ServerType;
  baseUrl: string;
}

/** What is needed to find a rule again, or to put it back. */
export interface LoggedRule {
  /** The service's own identity for the rule, when the change returned one (AdGuard Home's rule line). */
  id?: string;
  domain: string;
  type: RuleType;
  kind: RuleKind;
  comment: string;
  enabled: boolean;
  /** Pi-hole group ids. */
  groups?: number[];
}

export type Change =
  | { type: 'rule-added'; rule: LoggedRule }
  | { type: 'rule-removed'; rule: LoggedRule }
  /** `before` is null when the app didn't know the state at the time. */
  | { type: 'blocking'; before: BlockingState | null; after: BlockingState };

export interface ChangeEntry {
  id: string;
  /** Epoch ms. */
  time: number;
  server: ChangedServer;
  source: ChangeSource;
  change: Change;
  /** Epoch ms of the undo, once undone. */
  undoneAt?: number;
}

/** Newest first, within the age and count limits. */
export function pruneChanges(entries: ChangeEntry[], now = Date.now()): ChangeEntry[] {
  return entries
    .filter((entry) => now - entry.time <= MAX_CHANGE_AGE_MS)
    .sort((a, b) => b.time - a.time)
    .slice(0, MAX_CHANGES);
}

/** Reads the stored log. Anything unreadable is dropped rather than shown wrong. */
export function parseStoredChanges(raw: string | null, now = Date.now()): ChangeEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const usable = parsed.filter(
      (entry): entry is ChangeEntry =>
        typeof entry?.id === 'string' &&
        typeof entry.time === 'number' &&
        typeof entry.server?.profileId === 'string' &&
        ['rule-added', 'rule-removed', 'blocking'].includes(entry.change?.type)
    );
    return pruneChanges(usable, now);
  } catch {
    return [];
  }
}

function minutes(seconds: number): string {
  return seconds < 90 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`;
}

/** One line saying what happened. */
export function describeChange({ change }: ChangeEntry): string {
  if (change.type === 'blocking') {
    const { enabled, timerSeconds } = change.after;
    if (enabled) return 'Blocking resumed';
    return timerSeconds ? `Blocking paused for ${minutes(timerSeconds)}` : 'Blocking paused';
  }
  const verb = change.type === 'rule-added' ? 'Added' : 'Removed';
  const kind = change.rule.type === 'allow' ? 'allow' : 'block';
  return `${verb} ${kind} rule: ${change.rule.domain}`;
}

/** What "Undo" would do, to confirm before doing it. */
export function describeUndo({ change }: ChangeEntry): string {
  if (change.type === 'blocking') {
    return change.after.enabled ? 'Pause blocking again.' : 'Resume blocking.';
  }
  const kind = change.rule.type === 'allow' ? 'allow' : 'block';
  return change.type === 'rule-added'
    ? `Remove the ${kind} rule for ${change.rule.domain}.`
    : `Add the ${kind} rule for ${change.rule.domain} back.`;
}

function sameRule(rule: DomainRule, logged: LoggedRule): boolean {
  if (logged.id !== undefined) return rule.id === logged.id;
  const domain = (value: string) => (logged.kind === 'regex' ? value : value.toLowerCase());
  return rule.type === logged.type && rule.kind === logged.kind && domain(rule.domain) === domain(logged.domain);
}

export type RuleUndo =
  | { action: 'delete'; rule: DomainRule }
  | { action: 'add'; rule: LoggedRule }
  | { action: 'none'; reason: string };

/**
 * Decides how to undo a rule change, given the rules on the server now. A rule
 * that isn't the one the app added, or that changed since, is left alone.
 */
export function planRuleUndo(change: Exclude<Change, { type: 'blocking' }>, rules: DomainRule[]): RuleUndo {
  const found = rules.find((rule) => sameRule(rule, change.rule));
  if (change.type === 'rule-removed') {
    return found ? { action: 'none', reason: 'The rule is already there.' } : { action: 'add', rule: change.rule };
  }
  if (!found) return { action: 'none', reason: 'The rule is no longer there.' };
  if (found.comment !== change.rule.comment || found.enabled !== change.rule.enabled) {
    return { action: 'none', reason: 'The rule was changed since, so it was left in place.' };
  }
  return { action: 'delete', rule: found };
}

export type BlockingUndo =
  | { action: 'set'; enabled: boolean; timerSeconds: number | null }
  | { action: 'none'; reason: string };

/** Decides how to undo a pause or resume, given the state on the server now. */
export function planBlockingUndo(
  entry: ChangeEntry & { change: { type: 'blocking' } },
  current: BlockingState,
  now = Date.now()
): BlockingUndo {
  const { before, after } = entry.change;
  if (current.enabled !== after.enabled) {
    return { action: 'none', reason: current.enabled ? 'Blocking is already on.' : 'Blocking is already paused.' };
  }
  if (after.enabled) {
    // Undoing a resume: pause again, for what was left of the earlier pause.
    if (before && !before.enabled && before.timerSeconds) {
      const left = Math.round(before.timerSeconds - (now - entry.time) / 1000);
      if (left <= 0) return { action: 'none', reason: 'That pause would have ended by now.' };
      return { action: 'set', enabled: false, timerSeconds: left };
    }
    return { action: 'set', enabled: false, timerSeconds: null };
  }
  // Undoing a pause. If it was already paused before, restore that pause.
  if (before && !before.enabled) {
    if (!before.timerSeconds) return { action: 'set', enabled: false, timerSeconds: null };
    const left = Math.round(before.timerSeconds - (now - entry.time) / 1000);
    if (left > 0) return { action: 'set', enabled: false, timerSeconds: left };
  }
  return { action: 'set', enabled: true, timerSeconds: null };
}
