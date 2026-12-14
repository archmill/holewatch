import { createListenerMiddleware } from '@reduxjs/toolkit';
import { adguardApi } from '../servers/adguard/api';
import { piholeApi } from '../servers/pihole/api';
import { logoutPiholeSession } from '../servers/pihole/logout';
import { recordChanges } from './changeListener';
import { deleteProfile, saveProfile, selectActiveProfile } from './piholeSlice';
import { sessionCleared } from './sessionSlice';
import type { SavedProfile } from '../types/models';
import type { RootState } from './index';

export const listenerMiddleware = createListenerMiddleware();
recordChanges(listenerMiddleware);

function sameServer(a: SavedProfile | null, b: SavedProfile | null): boolean {
  return (
    a?.id === b?.id &&
    a?.serverType === b?.serverType &&
    a?.baseUrl === b?.baseUrl &&
    a?.username === b?.username &&
    a?.tokenOrPassword === b?.tokenOrPassword
  );
}

// Cached data belongs to one server. When the active server (or how we reach
// it) changes, drop the cache so every screen refetches from the new one.
listenerMiddleware.startListening({
  predicate: (_action, currentState, previousState) =>
    !sameServer(selectActiveProfile(currentState as RootState), selectActiveProfile(previousState as RootState)),
  effect: (_action, listenerApi) => {
    listenerApi.dispatch(piholeApi.util.resetApiState());
    listenerApi.dispatch(adguardApi.util.resetApiState());
  },
});

// Pi-hole limits how many sessions can be open, so log out of one as soon as the app
// stops using it: the server was removed or edited, or another server became active.
listenerMiddleware.startListening({
  predicate: (action, currentState, previousState) =>
    saveProfile.match(action) ||
    deleteProfile.match(action) ||
    selectActiveProfile(currentState as RootState)?.id !== selectActiveProfile(previousState as RootState)?.id,
  effect: (action, listenerApi) => {
    const before = listenerApi.getOriginalState() as RootState;
    const ids = new Set<string>();
    if (saveProfile.match(action)) ids.add(action.payload.id);
    if (deleteProfile.match(action)) ids.add(action.payload);
    const previousActiveId = selectActiveProfile(before)?.id;
    if (previousActiveId) ids.add(previousActiveId);

    for (const id of ids) {
      const session = before.session.byProfileId[id];
      const profile = before.piholeUi.profiles.find((p) => p.id === id);
      if (!session?.token || profile?.serverType !== 'pihole') continue;
      listenerApi.dispatch(sessionCleared(id));
      void logoutPiholeSession(profile.baseUrl, session.token);
    }
  },
});
