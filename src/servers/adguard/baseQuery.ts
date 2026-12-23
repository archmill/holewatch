import type { BaseQueryFn, FetchBaseQueryError, FetchBaseQueryMeta } from '@reduxjs/toolkit/query/react';
import {
  noServerError,
  normalizeError,
  rawBaseQuery,
  resolveServer,
  splitArgs,
  toApiUrl,
  withHeaders,
  type ServerArgs,
  type ServerTarget,
} from '../baseQuery';

const API_ROOT = '/control';

/** `user:password` as a Basic auth value, UTF-8 safe (btoa alone only takes Latin-1). */
function basicCredentials(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

function authHeaders(server: ServerTarget): Record<string, string> {
  if (!server.username && !server.tokenOrPassword) return {};
  return { Authorization: `Basic ${basicCredentials(server.username, server.tokenOrPassword)}` };
}

/**
 * Base query for the AdGuard Home HTTP API (`/control`).
 *
 * AdGuard Home accepts HTTP Basic auth on every request, so there is no
 * session: each request carries the profile's username and password. Sends
 * requests to the active profile (or `args.profileId` / `args.target`).
 */
export const adguardBaseQuery: BaseQueryFn<ServerArgs, unknown, FetchBaseQueryError, {}, FetchBaseQueryMeta> = async (
  args,
  api,
  extraOptions
) => {
  const { target, profileId, ...request } = splitArgs(args);
  const server = resolveServer(api, { target, profileId });
  if (!server) return { error: noServerError };

  const result = await rawBaseQuery(
    withHeaders(request, toApiUrl(server, API_ROOT, request.url), authHeaders(server)),
    api,
    extraOptions
  );
  return result.error ? { ...result, error: normalizeError(result.error) } : result;
};
