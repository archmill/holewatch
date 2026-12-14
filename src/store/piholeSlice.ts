import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { SavedProfile } from '../types/models';

export type MobileTab = 'overview' | 'queries' | 'rules' | 'changes' | 'connection';

/** Legacy single-profile key (v1). Read once for migration. */
export const LEGACY_PROFILE_STORAGE_KEY = 'holewatch_mobile_profile_v1';
/** Stores `{ profiles: SavedProfile[]; activeProfileId: string }`. */
export const PROFILES_STORAGE_KEY = 'holewatch_mobile_profiles_v2';
export const THEME_STORAGE_KEY = 'holewatch_mobile_theme_v1';

export function newProfileId(): string {
  return `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export const DEFAULT_POLL_INTERVAL_MS = 3000;

export interface PersistedProfiles {
  profiles: SavedProfile[];
  activeProfileId: string | null;
}

/**
 * Normalizes a profile read from storage. Older app versions also stored a
 * built-in "sandbox" profile with no server URL; those have no server to talk
 * to, so they are dropped (returns null). Profiles saved before AdGuard Home
 * support have no `serverType`: they are Pi-hole servers.
 */
function normalizeStoredProfile(raw: Partial<SavedProfile>): SavedProfile | null {
  if (!raw.baseUrl) return null;
  const serverType = raw.serverType === 'adguard' ? 'adguard' : 'pihole';
  return {
    id: raw.id || newProfileId(),
    serverType,
    label: raw.label || (serverType === 'adguard' ? 'AdGuard Home' : 'Pi-hole'),
    baseUrl: raw.baseUrl,
    username: raw.username ?? '',
    tokenOrPassword: raw.tokenOrPassword ?? '',
    pollIntervalMs: raw.pollIntervalMs || DEFAULT_POLL_INTERVAL_MS,
  };
}

export interface PiHoleUiState {
  activeTab: MobileTab;
  /** All saved servers (Pi-hole or AdGuard Home). Empty until the user adds one. */
  profiles: SavedProfile[];
  activeProfileId: string | null;
  /** The active profile, or null when no server is saved. */
  profile: SavedProfile | null;
  theme: 'light' | 'dark';
  isLivePolling: boolean;
  sheetDomain: string | null;
  actionBanner: string | null;
  hydrated: boolean;
}

const initialState: PiHoleUiState = {
  activeTab: 'overview',
  profiles: [],
  activeProfileId: null,
  profile: null,
  theme: 'light',
  isLivePolling: true,
  sheetDomain: null,
  actionBanner: null,
  hydrated: false,
};

function syncActive(state: PiHoleUiState) {
  const active = state.profiles.find((p) => p.id === state.activeProfileId) ?? state.profiles[0] ?? null;
  state.activeProfileId = active?.id ?? null;
  state.profile = active;
}

export const piholeUiSlice = createSlice({
  name: 'piholeUi',
  initialState,
  reducers: {
    hydrateState(
      state,
      action: PayloadAction<{
        profiles?: Partial<SavedProfile>[];
        activeProfileId?: string | null;
        theme?: 'light' | 'dark';
      }>
    ) {
      const { profiles, activeProfileId, theme } = action.payload;
      if (profiles) {
        state.profiles = profiles
          .map(normalizeStoredProfile)
          .filter((p): p is SavedProfile => p !== null);
        state.activeProfileId = activeProfileId ?? null;
      }
      syncActive(state);
      if (!state.profile) {
        // Nothing to monitor yet: start on the Connect tab.
        state.activeTab = 'connection';
      }
      if (theme === 'light' || theme === 'dark') {
        state.theme = theme;
      }
      state.hydrated = true;
    },
    setActiveTab(state, action: PayloadAction<MobileTab>) {
      state.activeTab = action.payload;
    },
    /** Insert or update a saved profile (matched by id) and make it active. */
    saveProfile(state, action: PayloadAction<SavedProfile>) {
      const idx = state.profiles.findIndex((p) => p.id === action.payload.id);
      if (idx >= 0) {
        state.profiles[idx] = action.payload;
      } else {
        state.profiles.push(action.payload);
      }
      state.activeProfileId = action.payload.id;
      syncActive(state);
    },
    selectProfile(state, action: PayloadAction<string>) {
      if (state.profiles.some((p) => p.id === action.payload)) {
        state.activeProfileId = action.payload;
        syncActive(state);
      }
    },
    deleteProfile(state, action: PayloadAction<string>) {
      state.profiles = state.profiles.filter((p) => p.id !== action.payload);
      syncActive(state);
    },
    toggleTheme(state) {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
    },
    setIsLivePolling(state, action: PayloadAction<boolean>) {
      state.isLivePolling = action.payload;
    },
    toggleLivePolling(state) {
      state.isLivePolling = !state.isLivePolling;
    },
    setSheetDomain(state, action: PayloadAction<string | null>) {
      state.sheetDomain = action.payload;
    },
    setActionBanner(state, action: PayloadAction<string | null>) {
      state.actionBanner = action.payload;
    },
  },
});

export const {
  hydrateState,
  setActiveTab,
  saveProfile,
  selectProfile,
  deleteProfile,
  toggleTheme,
  setIsLivePolling,
  toggleLivePolling,
  setSheetDomain,
  setActionBanner,
} = piholeUiSlice.actions;

export default piholeUiSlice.reducer;

/** The part of the store these selectors read. Lets base queries read state without importing `RootState`. */
export type StateWithUi = { piholeUi: PiHoleUiState };

export const selectActiveProfile = (state: StateWithUi): SavedProfile | null => state.piholeUi.profile;
export const selectIsLivePolling = (state: StateWithUi): boolean => state.piholeUi.isLivePolling;
