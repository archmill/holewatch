import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { pruneChanges, type ChangeEntry } from '../utils/changeLog';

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
});

export const { changesLoaded, changeRecorded, changeUndone } = changeLogSlice.actions;
export default changeLogSlice.reducer;
