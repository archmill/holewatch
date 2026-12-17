import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { pruneChanges, type ChangeEntry } from '../utils/changeLog';
import { deleteProfile, hydrateState } from './piholeSlice';

export const CHANGES_STORAGE_KEY = 'holewatch_mobile_changes_v1';

export interface ChangeLogState {
  /** Newest first. */
  entries: ChangeEntry[];
  /** True once the stored log has been read; nothing is written back before that. */
  loaded: boolean;
}

const initialState: ChangeLogState = { entries: [], loaded: false };

export const changeLogSlice = createSlice({
  name: 'changeLog',
  initialState,
  reducers: {
    changesLoaded(state, action: PayloadAction<ChangeEntry[]>) {
      state.entries = pruneChanges([...state.entries, ...action.payload]);
      state.loaded = true;
    },
    changeRecorded(state, action: PayloadAction<ChangeEntry>) {
      state.entries = pruneChanges([action.payload, ...state.entries]);
    },
    changeUndone(state, action: PayloadAction<{ id: string; time: number }>) {
      const entry = state.entries.find((e) => e.id === action.payload.id);
      if (entry) entry.undoneAt = action.payload.time;
    },
  },
  extraReducers: (builder) => {
    // A removed server can't be undone against, so its history goes with it.
    builder.addCase(deleteProfile, (state, action) => {
      state.entries = state.entries.filter((e) => e.server.profileId !== action.payload);
    });
    // Same for servers removed before this was done: drop their leftovers once the saved list is known.
    builder.addCase(hydrateState, (state, action) => {
      const { profiles } = action.payload;
      if (!profiles) return;
      const saved = new Set(profiles.map((p) => p.id));
      state.entries = state.entries.filter((e) => saved.has(e.server.profileId));
    });
  },
});

export const { changesLoaded, changeRecorded, changeUndone } = changeLogSlice.actions;
export default changeLogSlice.reducer;
