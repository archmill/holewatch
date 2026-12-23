import type { BaseQueryApi, BaseQueryFn, FetchBaseQueryError, FetchBaseQueryMeta } from '@reduxjs/toolkit/query/react';
import {
  selectSession,
  sessionCleared,
  sessionStarted,
  type ServerSession,
  type SessionState,
} from '../../store/sessionSlice';
import {
  noServerError,
  rawBaseQuery,
  resolveServer,
  splitArgs,
  toApiUrl,
  withHeaders,
  type ServerArgs,
  type ServerTarget,
} from '../baseQuery';
import type { AuthResponseDto } from './dtos';
import { logoutPiholeSession } from './logout';

const API_ROOT = '/api';

// Base queries read state through their own small types, not `RootState`: the store's
// type is built from this slice, so naming `RootState` here would be circular.
type StateWithSession = { session: SessionState };
/** Renew a session this long before Pi-hole would expire it. */
const SESSION_RENEW_MARGIN_MS = 15_000;

type LoginResult = { session: ServerSession } | { error: FetchBaseQueryError };

/** In-flight logins, so parallel requests share one `POST /api/auth`. */
const pendingLogins = new Map<string, Promise<LoginResult>>();

async function login(server: ServerTarget, api: BaseQueryApi, extraOptions: object): Promise<LoginResult> {
  const result = await rawBaseQuery(
    {
      url: toApiUrl(server, API_ROOT, '/auth'),
      method: 'POST',
      body: { password: server.tokenOrPassword },
    },
    api,
    extraOptions
  );
  if (result.error) return { error: result.error };

  const { session } = result.data as AuthResponseDto;
  if (!session.valid) {
    return { error: { status: 401, data: { error: { key: 'unauthorized', message: 'Wrong password.' } } } };
  }
  return { session: { token: session.sid, expiresAt: Date.now() + session.validity * 1000 } };
}

/** Logs in once per profile, even if many requests need a session at the same time. */
function loginOnce(profileId: string, run: () => Promise<LoginResult>): Promise<LoginResult> {
  const pending = pendingLogins.get(profileId);
  if (pending) return pending;
  const promise = run().finally(() => pendingLogins.delete(profileId));
  pendingLogins.set(profileId, promise);
  return promise;
}

/** Returns a usable session for a saved profile, logging in if needed. */
async function ensureSession(
  server: ServerTarget & { id: string },
  api: BaseQueryApi,
  extraOptions: object
): Promise<LoginResult> {
  const cached = selectSession(api.getState() as StateWithSession, server.id);
  if (cached && cached.expiresAt - SESSION_RENEW_MARGIN_MS > Date.now()) {
    return { session: cached };
  }
  if (!server.tokenOrPassword) {
    // Password-less server: no login needed.
    return { session: { token: null, expiresAt: Number.POSITIVE_INFINITY } };
  }
  const result = await loginOnce(server.id, () => login(server, api, extraOptions));
  if ('session' in result) {
    api.dispatch(sessionStarted({ profileId: server.id, session: result.session }));
  }
  return result;
}

function sidHeader(sid: string | null): Record<string, string> {
  return sid ? { 'X-FTL-SID': sid } : {};
}

/** One request to an unsaved server: log in, call, log out. */
async function requestOnce(
  request: ReturnType<typeof splitArgs>,
  server: ServerTarget,
  api: BaseQueryApi,
  extraOptions: object
) {
  let sid: string | null = null;
  if (server.tokenOrPassword) {
    const auth = await login(server, api, extraOptions);
    if ('error' in auth) return { error: auth.error };
    sid = auth.session.token;
  }
  const { target: _target, profileId: _profileId, ...fetchArgs } = request;
  const result = await rawBaseQuery(
    withHeaders(fetchArgs, toApiUrl(server, API_ROOT, request.url), sidHeader(sid)),
    api,
    extraOptions
  );
  // Pi-hole limits concurrent sessions; release the one we opened.
  if (sid) await logoutPiholeSession(server.baseUrl, sid);
  return result;
}

/**
 * Base query for the Pi-hole v6 REST API (`/api`).
 *
 * - Sends requests to the active profile (or `args.profileId` / `args.target`).
 * - Logs in with the profile's password and keeps the session in the
 *   `session` slice; parallel requests share a single login.
 * - On 401 (expired or revoked session) logs in again and retries once.
 */
export const piholeBaseQuery: BaseQueryFn<ServerArgs, unknown, FetchBaseQueryError, {}, FetchBaseQueryMeta> = async (
  args,
  api,
  extraOptions
) => {
  const request = splitArgs(args);
  const server = resolveServer(api, request);
  if (!server) return { error: noServerError };

  // Unsaved server (Test connection): throwaway session, nothing cached.
  if (request.target || !server.id) return requestOnce(request, server, api, extraOptions);

  const saved = server as ServerTarget & { id: string };
  const { target: _target, profileId: _profileId, ...fetchArgs } = request;
  const send = async (sid: string | null) =>
    rawBaseQuery(withHeaders(fetchArgs, toApiUrl(saved, API_ROOT, request.url), sidHeader(sid)), api, extraOptions);

  const auth = await ensureSession(saved, api, extraOptions);
  if ('error' in auth) return { error: auth.error };

  let result = await send(auth.session.token);
  if (result.error?.status === 401 && saved.tokenOrPassword) {
    api.dispatch(sessionCleared(saved.id));
    const retry = await ensureSession(saved, api, extraOptions);
    if ('error' in retry) return { error: retry.error };
    result = await send(retry.session.token);
  }
  return result;
};
