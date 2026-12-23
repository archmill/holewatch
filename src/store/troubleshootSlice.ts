import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { ServerType } from '../types/models';
import { deleteProfile, hydrateState, saveProfile } from './piholeSlice';

export const TROUBLESHOOT_STORAGE_KEY = 'holewatch_mobile_troubleshoot_v1';

/**
 * A test in progress or just finished. It's kept on the phone because Android may
 * close HoleWatch while the user reproduces the problem in another app. The
 * queries aren't: they're read again from the server's log.
 */
export interface TroubleshootSession {
  server: { profileId: string; serverType: ServerType; baseUrl: string };
  device: { name: string; addresses: string[]; isThisPhone: boolean };
  /** Epoch ms on the phone's clock. */
  startedAt: number;
  stoppedAt: number | null;
  /** Server time minus phone time, measured at the start. */
  clockOffsetMs: number;
}

export interface TroubleshootState {
  session: TroubleshootSession | null;
  /** True once the stored session has been read; nothing is written back before that. */
  loaded: boolean;
  /** Whether the Troubleshoot screen is showing, in place of Overview. */
  open: boolean;
}

const initialState: TroubleshootState = { session: null, loaded: false, open: false };

/** The stored session, or null if there's none or it can't be used. */
export function parseStoredSession(raw: string | null): TroubleshootSession | null {
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as TroubleshootSession | null;
    const usable =
      typeof session?.server?.profileId === 'string' &&
      typeof session.startedAt === 'number' &&
      (session.stoppedAt === null || typeof session.stoppedAt === 'number') &&
      typeof session.clockOffsetMs === 'number' &&
      Array.isArray(session.device?.addresses);
    return usable ? session : null;
  } catch {
    return null;
  }
}

export const troubleshootSlice = createSlice({
  name: 'troubleshoot',
  initialState,
  reducers: {
    sessionLoaded(state, action: PayloadAction<TroubleshootSession | null>) {
      state.session ??= action.payload;
      state.loaded = true;
      // Coming back to a running test, the user wants to finish it.
      if (state.session?.stoppedAt === null) state.open = true;
    },
    testStarted(state, action: PayloadAction<TroubleshootSession>) {
      state.session = action.payload;
    },
    testStopped(state, action: PayloadAction<number>) {
      if (state.session && state.session.stoppedAt === null) state.session.stoppedAt = action.payload;
    },
    testClosed(state) {
      state.session = null;
    },
    /** Leaving the screen keeps the test. */
    screenToggled(state, action: PayloadAction<boolean>) {
      state.open = action.payload;
    },
  },
  extraReducers: (builder) => {
    // A test belongs to one server. Without that server, or once the saved entry
    // points somewhere else, its log can't be read.
    builder.addCase(deleteProfile, (state, action) => {
      if (state.session?.server.profileId === action.payload) state.session = null;
    });
    builder.addCase(saveProfile, (state, { payload }) => {
      const server = state.session?.server;
      if (server?.profileId !== payload.id) return;
      if (server.baseUrl !== payload.baseUrl || server.serverType !== payload.serverType) state.session = null;
    });
    builder.addCase(hydrateState, (state, { payload }) => {
      const id = state.session?.server.profileId;
      if (payload.profiles && !payload.profiles.some((p) => p.id === id)) state.session = null;
    });
  },
});

export const { sessionLoaded, testStarted, testStopped, testClosed, screenToggled } = troubleshootSlice.actions;
export default troubleshootSlice.reducer;
