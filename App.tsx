import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Provider } from 'react-redux';
import { RuleModal } from './src/components/RuleModal';
import { ChangesScreen } from './src/screens/ChangesScreen';
import { ConnectionScreen } from './src/screens/ConnectionScreen';
import { OverviewScreen } from './src/screens/OverviewScreen';
import { QueryLogScreen } from './src/screens/QueryLogScreen';
import { RulesScreen } from './src/screens/RulesScreen';
import { TroubleshootScreen } from './src/screens/TroubleshootScreen';
import { deleteProfileSecret, getProfileSecret, setProfileSecret } from './src/services/secretStore';
import { store, useAppDispatch, useAppSelector } from './src/store';
import { CHANGES_STORAGE_KEY, changesLoaded } from './src/store/changeLogSlice';
import { parseStoredSession, sessionLoaded, TROUBLESHOOT_STORAGE_KEY } from './src/store/troubleshootSlice';
import { parseStoredChanges } from './src/utils/changeLog';
import { getErrorMessage } from './src/api/errors';
import { useServerQueryOptions } from './src/hooks/useServerQueryOptions';
import { useServerHooks } from './src/servers';
import {
  hydrateState,
  LEGACY_PROFILE_STORAGE_KEY,
  MobileTab,
  newProfileId,
  type PersistedProfiles,
  PROFILES_STORAGE_KEY,
  setActionBanner,
  setActiveTab,
  THEME_STORAGE_KEY,
} from './src/store/piholeSlice';
import { DARK_PALETTE, LIGHT_PALETTE } from './src/theme/colors';
import type { ConnectionProfile, SavedProfile } from './src/types/models';

const TABS: Array<{
  key: MobileTab;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: 'overview', label: 'Overview', icon: 'pulse-outline', activeIcon: 'pulse' },
  { key: 'queries', label: 'Queries', icon: 'list-outline', activeIcon: 'list' },
  { key: 'rules', label: 'Rules', icon: 'shield-half-outline', activeIcon: 'shield-half' },
  { key: 'changes', label: 'Changes', icon: 'time-outline', activeIcon: 'time' },
  { key: 'connection', label: 'Connect', icon: 'settings-outline', activeIcon: 'settings' },
];

function HoleWatchShell() {
  
  const dispatch = useAppDispatch();
  const activeTab = useAppSelector((s) => s.piholeUi.activeTab);
  const profile = useAppSelector((s) => s.piholeUi.profile);
  const theme = useAppSelector((s) => s.piholeUi.theme);
  const actionBanner = useAppSelector((s) => s.piholeUi.actionBanner);
  const hydrated = useAppSelector((s) => s.piholeUi.hydrated);

  const palette = theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;

  const profiles = useAppSelector((s) => s.piholeUi.profiles);
  const activeProfileId = useAppSelector((s) => s.piholeUi.activeProfileId);
  // Secrets as last written to secure storage, keyed by profile id.
  const persistedSecrets = useRef<Map<string, string> | null>(null);
  const hadLegacyProfile = useRef(false);
  // Serializes storage writes so an older save can never land after a newer one.
  const persistQueue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let mounted = true;
    Promise.all([
      AsyncStorage.getItem(PROFILES_STORAGE_KEY).catch(() => null),
      AsyncStorage.getItem(LEGACY_PROFILE_STORAGE_KEY).catch(() => null),
      AsyncStorage.getItem(THEME_STORAGE_KEY).catch(() => null),
      AsyncStorage.getItem(CHANGES_STORAGE_KEY).catch(() => null),
      AsyncStorage.getItem(TROUBLESHOOT_STORAGE_KEY).catch(() => null),
    ]).then(async ([rawProfiles, rawLegacy, rawTheme, rawChanges, rawTest]) => {
      if (!mounted) return;
      dispatch(changesLoaded(parseStoredChanges(rawChanges)));
      dispatch(sessionLoaded(parseStoredSession(rawTest)));
      hadLegacyProfile.current = rawLegacy !== null;
      let saved: SavedProfile[] | undefined;
      let activeId: string | undefined;
      if (rawProfiles) {
        try {
          const parsed = JSON.parse(rawProfiles) as PersistedProfiles;
          if (Array.isArray(parsed.profiles)) {
            saved = parsed.profiles;
            activeId = parsed.activeProfileId ?? undefined;
          }
        } catch {
          saved = undefined;
        }
      } else if (rawLegacy) {
        // Migrate the old single-profile format into the saved list.
        try {
          const legacy = JSON.parse(rawLegacy) as ConnectionProfile;
          const migrated: SavedProfile = { ...legacy, id: newProfileId() };
          saved = [migrated];
          activeId = migrated.id;
        } catch {
          saved = undefined;
        }
      }

      // Passwords live in secure storage, not in the AsyncStorage JSON. A
      // profile that still carries a plaintext password (older app versions)
      // is left out of `known`, so the persist effect below moves it into
      // secure storage and rewrites the JSON without it.
      const known = new Map<string, string>();
      if (saved) {
        saved = await Promise.all(
          saved.map(async (p) => {
            if (p.tokenOrPassword) return p;
            const secret = await getProfileSecret(p.id);
            known.set(p.id, secret);
            return { ...p, tokenOrPassword: secret };
          })
        );
      }
      if (!mounted) return;
      persistedSecrets.current = known;

      dispatch(
        hydrateState({
          profiles: saved,
          activeProfileId: activeId,
          theme: rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : undefined,
        })
      );
    });
    return () => {
      mounted = false;
    };
  }, [dispatch]);

  // Persist the saved servers whenever the list or the active one changes.
  // Passwords go to secure storage; the AsyncStorage JSON never holds them.
  useEffect(() => {
    if (!hydrated || !persistedSecrets.current) return;
    const previous = persistedSecrets.current;
    const next = new Map(profiles.map((p) => [p.id, p.tokenOrPassword] as const));
    persistedSecrets.current = next;

    const persist = async () => {
      for (const [id, secret] of next) {
        if (previous.get(id) !== secret) {
          await setProfileSecret(id, secret).catch(() => {
            // ignore storage failures; the user can re-enter the password
          });
        }
      }
      for (const id of previous.keys()) {
        if (!next.has(id)) await deleteProfileSecret(id);
      }
      const payload: PersistedProfiles = {
        profiles: profiles.map((p) => ({ ...p, tokenOrPassword: '' })),
        activeProfileId,
      };
      await AsyncStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(payload));
      if (hadLegacyProfile.current) {
        // The v1 key stored the password in plain text; it has been migrated.
        await AsyncStorage.removeItem(LEGACY_PROFILE_STORAGE_KEY);
        hadLegacyProfile.current = false;
      }
    };
    persistQueue.current = persistQueue.current.then(persist).catch(() => {
      // ignore storage failures
    });
  }, [hydrated, profiles, activeProfileId]);

  const changes = useAppSelector((state) => state.changeLog.entries);
  const changesReady = useAppSelector((state) => state.changeLog.loaded);
  const changesQueue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!changesReady) return;
    changesQueue.current = changesQueue.current
      .then(() => AsyncStorage.setItem(CHANGES_STORAGE_KEY, JSON.stringify(changes)))
      .catch(() => {
        // ignore storage failures
      });
  }, [changes, changesReady]);

  // A Troubleshoot test has to outlive the app: Android may close it during one.
  const test = useAppSelector((state) => state.troubleshoot.session);
  const testReady = useAppSelector((state) => state.troubleshoot.loaded);
  const troubleshooting = useAppSelector((state) => state.troubleshoot.open);
  const testQueue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!testReady) return;
    testQueue.current = testQueue.current
      .then(() => AsyncStorage.setItem(TROUBLESHOOT_STORAGE_KEY, JSON.stringify(test)))
      .catch(() => {
        // ignore storage failures
      });
  }, [test, testReady]);

  useEffect(() => {
    if (!actionBanner) return;
    const timer = setTimeout(() => dispatch(setActionBanner(null)), 3600);
    return () => clearTimeout(timer);
  }, [actionBanner, dispatch]);

  const { useGetBlockingQuery, useSetBlockingMutation } = useServerHooks();
  const { data: blocking } = useGetBlockingQuery(undefined, useServerQueryOptions());

  const [setBlocking, { isLoading: isTogglingBlocking }] = useSetBlockingMutation();
  const isBlockingEnabled = blocking?.enabled ?? true;

  const handleQuickToggleBlocking = async () => {
    try {
      await setBlocking({
        enabled: !isBlockingEnabled,
        timerSeconds: null,
        source: 'top-bar',
      }).unwrap();
      dispatch(setActionBanner(!isBlockingEnabled ? 'DNS blocking enabled' : 'DNS blocking paused'));
    } catch (err) {
      dispatch(setActionBanner(getErrorMessage(err, 'Failed to toggle blocking')));
    }
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />

      {/* Top Header */}
      <View style={[styles.header, { backgroundColor: palette.surface, borderBottomColor: palette.border }]}>
        <View style={styles.brandRow}>
          <View style={[styles.logoBox, { backgroundColor: palette.emerald }]}>
            <Ionicons name="shield-checkmark" size={18} color="#FFFFFF" />
          </View>
          <View>
            <Text style={[styles.brandTitle, { color: palette.text }]}>HoleWatch</Text>
            <Text style={[styles.brandSub, { color: palette.textSubtle }]} numberOfLines={1}>
              {profile ? profile.label : 'No server configured'}
            </Text>
          </View>
        </View>

        <Pressable
          onPress={handleQuickToggleBlocking}
          disabled={isTogglingBlocking || !blocking}
          style={[
            styles.shieldChip,
            {
              backgroundColor: isBlockingEnabled ? palette.emeraldBg : palette.crimsonBg,
              borderColor: isBlockingEnabled ? palette.emeraldBorder : palette.crimsonBorder,
            },
          ]}
        >
          <View
            style={[
              styles.dot,
              { backgroundColor: isBlockingEnabled ? palette.emerald : palette.crimson },
            ]}
          />
          <Text
            style={[
              styles.shieldText,
              { color: isBlockingEnabled ? palette.emerald : palette.crimson },
            ]}
          >
            {isBlockingEnabled ? 'Active' : 'Paused'}
          </Text>
        </Pressable>
      </View>

      {/* Main Content */}
      <View style={styles.content}>
        {!hydrated ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={palette.emerald} />
          </View>
        ) : activeTab === 'connection' ? (
          <ConnectionScreen palette={palette} />
        ) : activeTab === 'changes' ? (
          <ChangesScreen palette={palette} />
        ) : !profile ? (
          <View style={styles.centerBox}>
            <Ionicons name="server-outline" size={34} color={palette.textSubtle} />
            <Text style={[styles.errorTitle, { color: palette.text }]}>No server yet</Text>
            <Text style={[styles.errorSub, { color: palette.textSubtle }]}>
              Add your Pi-hole or AdGuard Home server on the Connect tab to start monitoring.
            </Text>
            <View style={styles.errorActions}>
              <Pressable
                onPress={() => dispatch(setActiveTab('connection'))}
                style={[styles.retryBtn, { backgroundColor: palette.emerald }]}
              >
                <Text style={styles.retryText}>Add server</Text>
              </Pressable>
            </View>
          </View>
        ) : activeTab === 'overview' && troubleshooting ? (
          <TroubleshootScreen palette={palette} />
        ) : activeTab === 'overview' ? (
          <OverviewScreen palette={palette} />
        ) : activeTab === 'queries' ? (
          <QueryLogScreen palette={palette} />
        ) : (
          <RulesScreen palette={palette} />
        )}

        {actionBanner && (
          // A strip across the screen, not a rounded box: it must not look like a button.
          <View
            style={[styles.notice, { backgroundColor: palette.surfaceAlt, borderTopColor: palette.border }]}
            pointerEvents="none"
            accessibilityLiveRegion="polite"
          >
            <Ionicons name="information-circle-outline" size={16} color={palette.textSubtle} />
            <Text style={[styles.noticeText, { color: palette.textMuted }]} numberOfLines={2}>
              {actionBanner}
            </Text>
          </View>
        )}
      </View>

      {/* Bottom Tab Bar */}
      <View style={[styles.tabBar, { backgroundColor: palette.tabBarBg, borderTopColor: palette.border }]}>
        {TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => dispatch(setActiveTab(tab.key))}
              style={styles.tabBtn}
            >
              <Ionicons
                name={active ? tab.activeIcon : tab.icon}
                size={21}
                color={active ? palette.emerald : palette.textSubtle}
              />
              <Text
                style={[
                  styles.tabLabel,
                  { color: active ? palette.emerald : palette.textSubtle, fontWeight: active ? '700' : '500' },
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <RuleModal palette={palette} />
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <Provider store={store}>
      <SafeAreaProvider>
        <HoleWatchShell />
      </SafeAreaProvider>
    </Provider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    minHeight: 58,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  logoBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  brandSub: {
    fontSize: 11,
  },
  shieldChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  shieldText: {
    fontSize: 12,
    fontWeight: '700',
  },
  content: {
    flex: 1,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  errorSub: {
    fontSize: 13,
    textAlign: 'center',
  },
  errorActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  retryBtn: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 10,
    justifyContent: 'center',
  },
  retryText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  notice: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -1, // covers the hairline that rounding can leave above the tab bar
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  noticeText: {
    flex: 1,
    fontSize: 13,
  },
  tabBar: {
    minHeight: 62,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabBtn: {
    flex: 1,
    minHeight: 54,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  tabLabel: {
    fontSize: 11,
  },
});
