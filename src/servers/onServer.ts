import type { AppStore } from '../store/createStore';
import { selectActiveProfile } from '../store/piholeSlice';
import { selectSession, sessionCleared } from '../store/sessionSlice';
import type { BlockingState, DomainRule } from '../types/models';
import type { NetworkDevice } from '../utils/devices';
import { adguardApi } from './adguard/api';
import type { DeviceQueries, DeviceQueriesRequest, LogSettings } from './capture';
import { serverEndpoints } from './endpoints';
import { piholeApi } from './pihole/api';
import { logoutPiholeSession } from './pihole/logout';
import { blockingTag, domainListTag } from './tags';
import type { AddDomainRuleArgs, ChangeRequest, SetBlockingArgs } from './types';

/** What can be done on a saved server from outside the screens. Each call rejects if it fails. */
export interface ServerClient {
  getDomains(): Promise<DomainRule[]>;
  addDomain(rule: Omit<AddDomainRuleArgs, 'profileId'>): Promise<void>;
  deleteDomain(rule: DomainRule & Pick<ChangeRequest, 'source'>): Promise<void>;
  getBlocking(): Promise<BlockingState>;
  getLogSettings(): Promise<LogSettings>;
  /** Every device that has used the server, most recently active first. */
  getDevices(): Promise<NetworkDevice[]>;
  getDeviceQueries(request: DeviceQueriesRequest): Promise<DeviceQueries>;
  setBlocking(change: Omit<SetBlockingArgs, 'profileId'>): Promise<BlockingState>;
}

/** How many `onServer` calls are using each server, so only the last one logs out. */
const inUse = new Map<string, number>();

/** Reads fresh from the server, without keeping a subscription. */
const FRESH = { subscribe: false, forceRefetch: true } as const;

/**
 * A read can come back empty when the app switches servers during it and clears
 * the caches. That must not pass for an answer such as "no rules".
 */
function answered<T>(data: T | undefined): T {
  if (data === undefined) throw new Error('The request was interrupted.');
  return data;
}

function createClient(store: AppStore, profileId: string): ServerClient {
  const profile = store.getState().piholeUi.profiles.find((p) => p.id === profileId);
  if (!profile) throw new Error('This server is no longer saved.');

  const api = profile.serverType === 'adguard' ? adguardApi : piholeApi;
  const endpoints = serverEndpoints[profile.serverType];

  // The screens cache the active server's data under no id; tell them it changed.
  const changed = (tag: ReturnType<typeof domainListTag> | ReturnType<typeof blockingTag>) => {
    if (selectActiveProfile(store.getState())?.id === profileId) {
      store.dispatch(api.util.invalidateTags([tag]));
    }
  };

  return {
    getDomains: async () =>
      answered(await store.dispatch(endpoints.getDomains.initiate({ profileId }, FRESH)).unwrap()),
    getBlocking: async () =>
      answered(await store.dispatch(endpoints.getBlocking.initiate({ profileId }, FRESH)).unwrap()),
    getLogSettings: async () =>
      answered(await store.dispatch(endpoints.getLogSettings.initiate({ profileId }, FRESH)).unwrap()),
    getDevices: async () =>
      answered(await store.dispatch(endpoints.getDevices.initiate({ profileId }, FRESH)).unwrap()),
    getDeviceQueries: async (request) =>
      answered(await store.dispatch(endpoints.getDeviceQueries.initiate({ ...request, profileId }, FRESH)).unwrap()),
    addDomain: async (rule) => {
      try {
        await store.dispatch(endpoints.addDomain.initiate({ ...rule, profileId })).unwrap();
      } finally {
        changed(domainListTag());
      }
    },
    deleteDomain: async (rule) => {
      try {
        await store.dispatch(endpoints.deleteDomain.initiate({ ...rule, profileId })).unwrap();
      } finally {
        changed(domainListTag());
      }
    },
    setBlocking: async (change) => {
      try {
        return await store.dispatch(endpoints.setBlocking.initiate({ ...change, profileId })).unwrap();
      } finally {
        changed(blockingTag());
      }
    },
  };
}

/** Ends the Pi-hole session opened for a server the screens aren't showing. */
async function release(store: AppStore, profileId: string): Promise<void> {
  const state = store.getState();
  if (selectActiveProfile(state)?.id === profileId) return;
  const profile = state.piholeUi.profiles.find((p) => p.id === profileId);
  const session = selectSession(state, profileId);
  if (profile?.serverType !== 'pihole' || !session?.token) return;
  store.dispatch(sessionCleared(profileId));
  await logoutPiholeSession(profile.baseUrl, session.token);
}

/**
 * Runs `run` against one saved server, which doesn't have to be the active one,
 * without switching servers. For code outside the screens, such as undo and
 * launch cleanup.
 *
 *   await onServer(store, profileId, (server) => server.deleteDomain(rule));
 */
export async function onServer<T>(
  store: AppStore,
  profileId: string,
  run: (server: ServerClient) => Promise<T>
): Promise<T> {
  const client = createClient(store, profileId);
  inUse.set(profileId, (inUse.get(profileId) ?? 0) + 1);
  try {
    return await run(client);
  } finally {
    const left = (inUse.get(profileId) ?? 1) - 1;
    if (left > 0) {
      inUse.set(profileId, left);
    } else {
      inUse.delete(profileId);
      await release(store, profileId);
    }
  }
}
