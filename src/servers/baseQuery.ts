import {
  fetchBaseQuery,
  type BaseQueryApi,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import { serverFetch } from '../demo';
import { selectActiveProfile, type StateWithUi } from '../store/piholeSlice';
import type { ConnectionProfile } from '../types/models';

/**
 * Request args of a server's base query. `url` is relative to the server's API
 * root (e.g. `/stats/summary`).
 */
export interface ServerRequest extends FetchArgs {
  /**
   * Send this request to an unsaved server instead of the active profile
   * (used by "Test connection"). Nothing is cached for it.
   */
  target?: ConnectionProfile;
  /**
   * Send this request to a saved server, active or not. Code outside the screens
   * uses it through `onServer` (`src/servers/onServer.ts`).
   */
  profileId?: string;
}

export type ServerArgs = string | ServerRequest;

/** The server a request goes to: a saved profile (has `id`) or an unsaved one being tested. */
export type ServerTarget = ConnectionProfile & { id?: string };

export const REQUEST_TIMEOUT_MS = 6500;

/** `fetch` with a timeout. The server base queries add their URL root and auth. */
export const rawBaseQuery = fetchBaseQuery({ timeout: REQUEST_TIMEOUT_MS, fetchFn: serverFetch });

export const noServerError: FetchBaseQueryError = {
  status: 'CUSTOM_ERROR',
  error: 'No server configured.',
};

export function splitArgs(args: ServerArgs): ServerRequest {
  return typeof args === 'string' ? { url: args } : args;
}

/**
 * The server a request goes to: `target` if given, else the saved profile named
 * by `profileId`, else the active profile. A `profileId` that is no longer saved
 * gives no server, so its request never lands on the active one.
 */
export function resolveServer(
  api: BaseQueryApi,
  { target, profileId }: Pick<ServerRequest, 'target' | 'profileId'>
): ServerTarget | null {
  if (target) return target;
  const state = api.getState() as StateWithUi;
  if (profileId === undefined) return selectActiveProfile(state);
  return state.piholeUi.profiles.find((profile) => profile.id === profileId) ?? null;
}

export function toApiUrl(server: ConnectionProfile, apiRoot: string, url: string): string {
  return `${server.baseUrl}${apiRoot}${url.startsWith('/') ? url : `/${url}`}`;
}

export function withHeaders(request: FetchArgs, url: string, headers: Record<string, string>): FetchArgs {
  const merged = new Headers(request.headers as HeadersInit | undefined);
  Object.entries(headers).forEach(([name, value]) => merged.set(name, value));
  return { ...request, url, headers: merged };
}

/**
 * An HTTP error whose body isn't JSON (AdGuard Home answers errors in plain
 * text) comes back as PARSING_ERROR; report it by its HTTP status instead.
 */
export function normalizeError(error: FetchBaseQueryError | undefined): FetchBaseQueryError | undefined {
  if (error?.status === 'PARSING_ERROR' && error.originalStatus >= 400) {
    return { status: error.originalStatus, data: error.data };
  }
  return error;
}
