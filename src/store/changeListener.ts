import { isAnyOf, type ListenerMiddlewareInstance, type UnknownAction } from '@reduxjs/toolkit';
import { adguardApi } from '../servers/adguard/api';
import { formatRule } from '../servers/adguard/rules';
import { piholeApi } from '../servers/pihole/api';
import type { AddDomainRuleArgs, ChangeRequest, SetBlockingArgs } from '../servers/types';
import type { BlockingState, DomainRule, ServerType } from '../types/models';
import type { Change, ChangedServer } from '../utils/changeLog';
import { changeRecorded } from './changeLogSlice';
import type { RootState } from './index';

/**
 * Records every change HoleWatch makes on a server. It watches the requests
 * themselves rather than the screens, so a new caller can't forget to log.
 * Only changes the server accepted are recorded.
 */

interface MutationMeta {
  requestId: string;
  arg: { originalArgs: unknown };
}
type MutationAction = UnknownAction & { meta: MutationMeta; payload?: unknown };

const APIS = { pihole: piholeApi, adguard: adguardApi } as const;

/** The blocking state the app last read for a server, with its timer brought up to date. */
function knownBlocking(state: RootState, serverType: ServerType, args: ChangeRequest): BlockingState | null {
  const select = APIS[serverType].endpoints.getBlocking.select;
  const keyed = args.profileId === undefined ? undefined : select({ profileId: args.profileId })(state);
  const isActive = args.profileId === undefined || args.profileId === state.piholeUi.profile?.id;
  const cached = keyed?.data ? keyed : isActive ? select(undefined)(state) : undefined;
  if (!cached?.data) return null;
  const { enabled, timerSeconds } = cached.data;
  if (!timerSeconds) return { enabled, timerSeconds: null };
  const left = Math.round(timerSeconds - (Date.now() - (cached.fulfilledTimeStamp ?? Date.now())) / 1000);
  return { enabled, timerSeconds: Math.max(left, 0) };
}

function toChange(
  endpoint: string,
  serverType: ServerType,
  args: unknown,
  result: unknown,
  before: BlockingState | null
): Change | null {
  // AdGuard Home says when a request left its rule list as it was.
  const outcome = result as { changed?: boolean; ruleId?: string } | null;
  if (outcome?.changed === false) return null;

  if (endpoint === 'setBlocking') {
    const { enabled, timerSeconds } = args as SetBlockingArgs;
    return { type: 'blocking', before, after: { enabled, timerSeconds: enabled ? null : timerSeconds } };
  }
  if (endpoint === 'deleteDomain') {
    const { domain, type, kind, comment, enabled, groups } = args as DomainRule;
    return { type: 'rule-removed', rule: { domain, type, kind, comment, enabled, groups } };
  }
  const { domain, type, kind, comment = '', enabled = true, groups } = args as AddDomainRuleArgs;
  const id =
    serverType === 'adguard'
      ? outcome?.ruleId ?? formatRule({ domain, type, kind })
      : undefined;
  return {
    type: 'rule-added',
    rule: { id, domain, type, kind, comment: comment.replace(/[\r\n]+/g, ' ').trim(), enabled, groups },
  };
}

export function recordChanges(listener: ListenerMiddlewareInstance) {
  for (const [serverType, api] of Object.entries(APIS) as Array<[ServerType, (typeof APIS)[ServerType]]>) {
    const { addDomain, deleteDomain, setBlocking } = api.endpoints;
    listener.startListening({
      matcher: isAnyOf(addDomain.matchPending, deleteDomain.matchPending, setBlocking.matchPending),
      effect: async (action, listenerApi) => {
        const pending = action as unknown as MutationAction;
        // Read before anything else: the state as it was when the request started.
        const state = listenerApi.getOriginalState() as RootState;
        const args = pending.meta.arg.originalArgs as ChangeRequest;
        const profileId = args.profileId ?? state.piholeUi.profile?.id;
        const profile = state.piholeUi.profiles.find((p) => p.id === profileId);
        if (!profile) return;

        const server: ChangedServer = {
          profileId: profile.id,
          label: profile.label,
          serverType: profile.serverType,
          baseUrl: profile.baseUrl,
        };
        const endpoint = addDomain.matchPending(action)
          ? 'addDomain'
          : deleteDomain.matchPending(action)
            ? 'deleteDomain'
            : 'setBlocking';
        const before = endpoint === 'setBlocking' ? knownBlocking(state, serverType, args) : null;

        const [done] = await listenerApi.take(
          (next) => (next as unknown as MutationAction).meta?.requestId === pending.meta.requestId
        );
        if (!done.type.endsWith('/fulfilled')) return;

        const change = toChange(endpoint, serverType, args, (done as MutationAction).payload, before);
        if (!change) return;
        const time = Date.now();
        listenerApi.dispatch(
          changeRecorded({
            id: `${time.toString(36)}-${pending.meta.requestId}`,
            time,
            server,
            source: args.source ?? 'app',
            change,
          })
        );
      },
    });
  }
}
