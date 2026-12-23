# Architecture

HoleWatch is an Expo (React Native) app written in TypeScript. State and server requests use Redux Toolkit and RTK Query.

## Layout

```
App.tsx                  App shell: header, tabs, storage hydration
src/
  api/errors.ts          Turns API errors into readable messages
  servers/               One RTK Query slice per DNS service
    index.ts             The hooks lookup table and useServerHooks
    endpoints.ts         The endpoints lookup table, for code outside React
    onServer.ts          Changes a saved server that may not be the active one
    undo.ts              Undoes a logged change
    types.ts             The hooks every server must provide
    info.ts              Per-service facts for the UI (name, login fields, rule kinds)
    baseQuery.ts         Request helpers shared by the servers' base queries
    pihole/              Pi-hole v6: slice, base query with session login, mappers
    adguard/             AdGuard Home: slice, Basic-auth base query, mappers, custom-rule syntax
  store/
    index.ts             The app's store, refetch on app focus
    createStore.ts       Store setup, shared with tests
    changeLogSlice.ts    The change log
    changeListener.ts    Writes an entry for every change made on a server
    piholeSlice.ts       UI state and saved server profiles
    sessionSlice.ts      Login sessions, e.g. Pi-hole's (in memory)
    listeners.ts         Clears the API caches when the active server changes
  screens/               Overview, Queries, Rules, Changes and Connect tabs
  components/            Shared UI (traffic chart, rule sheet, loading and error state)
  hooks/                 Shared query options and pull-to-refresh
  services/              Password storage (Keychain / Keystore) and the phone's network settings
  utils/piholeRules.ts   Domain and regex validation, rule matching, formatting
modules/holewatch-native/  Our own Android native module (Kotlin), no third-party code
plugins/                 Expo config plugins
scripts/                 Build and icon scripts
```

## How requests work

Each server has its own RTK Query slice (`piholeApi`, `adguardApi`) with its own base query and authentication. Endpoints are plain RTK Query: a `query` plus a `transformResponse` that maps the response to the app's models in `src/types/models.ts`, and cache tags so rule changes refresh the list automatically. An endpoint that needs several requests (such as AdGuard Home's summary) uses `queryFn` with `fetchWithBQ`.

`src/servers` holds two lookup tables keyed by server type, built from the same slices:

- `serverHooks` is for screens. `useServerHooks()` returns the active server's hooks, so a screen writes `const { useGetSummaryQuery } = useServerHooks()` and never checks the server type.
- `serverEndpoints` is for code outside React components, such as `store.dispatch(serverEndpoints[type].getSummary.initiate())`.

TypeScript checks that every server provides every shared endpoint and hook. The screens show only what the active server supports (for example its rule kinds, from `src/servers/info.ts`). Features only one service has go in that service's own slice and are used by their own screens, so they only appear for that service.

Requests go to the active server unless they name a saved one with `profileId`. Outside the screens, use `onServer(store, profileId, (server) => ...)`: it never switches the active server, keeps that server's cache and session as they are, and logs out of the other one when done. Cache tags carry the `profileId` (`src/servers/tags.ts`).

When the active server changes, `src/store/listeners.ts` resets every API cache so no screen shows another server's data.

## Demo mode

**Try with demo data** saves two ordinary profiles whose address is `http://demo.holewatch.invalid`. Every request to a server goes through `serverFetch` (`src/demo/index.ts`), which answers that address from the fake servers in `src/demo/fakeServers.mjs` and passes everything else to `fetch`. The screens and server clients don't know the difference. The same fake servers are what `npm run demo` serves over HTTP, so they use nothing specific to Node or to the phone.

## Change log and undo

`src/store/changeListener.ts` watches the three requests that change a server (add rule, delete rule, pause or resume blocking) and records each one the server accepted: server, time, where in the app it came from (`source`), and what changed. The Changes tab lists them. The log stays on the phone, holds no passwords, and keeps the last 500 entries or 90 days (`src/utils/changeLog.ts`).

Undo (`src/servers/undo.ts`) reads the server first. It refuses if the rule or the blocking state changed since, and it never removes a rule the app didn't add. A change made outside HoleWatch isn't logged.

A new endpoint that changes a server has to be added to the listener.

## Troubleshoot

A test only reads. It records when it started and stopped, then reads that part of the server's query log afterwards, so nothing has to run while the user is in another app.

- `src/screens/TroubleshootScreen.tsx` is the test on screen: pick a device, reproduce the problem, see what was blocked. It opens from a card on Overview and takes its place.
- `src/servers/troubleshoot.ts` runs a test: read the setup, start, and read the result.
- `src/store/troubleshootSlice.ts` holds the test. It's saved on the phone, because Android may close the app during one; the queries aren't.
- `getDeviceQueries`, `getLogSettings` and `getDevices` are the per-server reads, in each server's `capture.ts`, `devices.ts` and `api.ts`.
- `src/utils/troubleshoot.ts` ranks the blocked domains, and `troubleshootChecks.ts` says what could spoil a test. Some problems stop it, such as a query log that's off; the others are shown first, and the user can start anyway.

The phone's clock is corrected to the server's with the `Date` header of its response.

## Saved servers and passwords

Server profiles are saved in AsyncStorage without their passwords. Passwords go to the iOS Keychain or Android Keystore through `expo-secure-store` (`src/services/secretStore.ts`) and are loaded into memory when the app starts. Pi-hole session ids are kept in memory only (`sessionSlice`).

## Native module

`modules/holewatch-native` is a local [Expo module](https://docs.expo.dev/modules/overview/) that Expo links into the build automatically. It reads the current network's DNS servers, Private DNS setting and the phone's own addresses, using the `ACCESS_NETWORK_STATE` permission. Screens go through `src/services/phoneNetwork.ts`, which says why when there's nothing to report (no module, no network, or Android refused). Parsing is in `src/utils/phoneNetwork.ts`.

Development builds show the values in a "This phone" card on the Connect tab. Changing Kotlin code needs a new native build; it isn't available in Expo Go or on iOS.

## Adding a new server type

1. Add the type to `ServerType` in `src/types/models.ts`.
2. Create `src/servers/<name>/` with a base query (URL root and authentication), response types (`dtos.ts`), mappers into the app's models, and an `api.ts` that creates the slice with the shared endpoints. Look at `src/servers/pihole/` and `src/servers/adguard/` as examples.
3. Register the slice's reducer and middleware in `src/store/index.ts` and its cache reset in `src/store/listeners.ts`.
4. Add its entries to `serverEndpoints` and `serverHooks` in `src/servers/index.ts`, and to `SERVER_INFO` in `src/servers/info.ts`. TypeScript reports anything missing.
5. Add its form hints (address example, password label) to `FORM_HINTS` in `src/screens/ConnectionScreen.tsx`.
6. Add unit tests for any parsing logic, and describe the new server in the README.

Features that only the new service has should live in its own slice and screens, not in the shared contract.
