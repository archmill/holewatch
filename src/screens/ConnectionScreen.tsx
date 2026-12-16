import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { PhoneNetworkCard } from '../components/PhoneNetworkCard';
import { DEMO_PROFILES, isDemoServer } from '../demo';
import { useAppDispatch, useAppSelector } from '../store';
import { getErrorMessage } from '../api/errors';
import {
  DEFAULT_POLL_INTERVAL_MS,
  deleteProfile,
  newProfileId,
  saveProfile,
  selectProfile,
  setActionBanner,
  setActiveTab,
  THEME_STORAGE_KEY,
  toggleTheme,
} from '../store/piholeSlice';
import { getServerInfo, SERVER_INFO, SERVER_TYPES, useTestConnection } from '../servers';
import type { AppPalette } from '../theme/colors';
import type { SavedProfile, ServerType } from '../types/models';
import { validateConnectionUrl } from '../utils/piholeRules';

interface ConnectionScreenProps {
  palette: AppPalette;
}

const POLL_OPTIONS = [2000, 3000, 5000, 10000];

/** Per-service help text for the form. */
const FORM_HINTS: Record<ServerType, { description: string; label: string; url: string; password: string }> = {
  pihole: {
    description: 'Connect directly from your phone over LAN / Tailscale HTTP(S). Requires Pi-hole v6.',
    label: 'Home Pi-hole',
    url: 'http://192.168.1.10 or http://pi.hole',
    password: 'App password or web password (empty if none)',
  },
  adguard: {
    description:
      'Connect directly from your phone over LAN / Tailscale HTTP(S). Use the address of the AdGuard Home web interface, including its port.',
    label: 'Home AdGuard',
    url: 'http://192.168.1.10:3000',
    password: 'AdGuard Home password',
  },
};

export function ConnectionScreen({ palette }: ConnectionScreenProps) {
  const dispatch = useAppDispatch();
  const profile = useAppSelector((s) => s.piholeUi.profile);
  const profiles = useAppSelector((s) => s.piholeUi.profiles);
  const activeProfileId = useAppSelector((s) => s.piholeUi.activeProfileId);
  const theme = useAppSelector((s) => s.piholeUi.theme);

  const [serverType, setServerType] = useState<ServerType>(profile?.serverType ?? 'pihole');
  const [testConnection, { isLoading: isTesting }] = useTestConnection(serverType);
  const [label, setLabel] = useState(profile?.label ?? '');
  const [baseUrl, setBaseUrl] = useState(profile?.baseUrl ?? '');
  const [username, setUsername] = useState(profile?.username ?? '');
  const [tokenOrPassword, setTokenOrPassword] = useState(profile?.tokenOrPassword ?? '');
  const [pollIntervalMs, setPollIntervalMs] = useState(profile?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
  // Id of the saved profile being edited; null means "new server".
  const [editingId, setEditingId] = useState<string | null>(profile?.id ?? null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const adapter = getServerInfo(serverType);
  const hints = FORM_HINTS[serverType];

  const loadIntoForm = (p: SavedProfile) => {
    setEditingId(p.id);
    setServerType(p.serverType);
    setLabel(p.label);
    setBaseUrl(p.baseUrl);
    setUsername(p.username);
    setTokenOrPassword(p.tokenOrPassword);
    setPollIntervalMs(p.pollIntervalMs);
  };

  // Follow the active profile whenever it changes (switch, save, delete).
  useEffect(() => {
    if (profile) {
      loadIntoForm(profile);
    } else {
      resetForm();
    }
  }, [profile]);

  const resetForm = () => {
    setEditingId(null);
    setLabel('');
    setBaseUrl('');
    setUsername('');
    setTokenOrPassword('');
    setPollIntervalMs(DEFAULT_POLL_INTERVAL_MS);
  };

  const handleNewServer = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    resetForm();
  };

  const handleSelect = (p: SavedProfile) => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (p.id === activeProfileId) {
      loadIntoForm(p);
      return;
    }
    dispatch(selectProfile(p.id));
    dispatch(setActionBanner(`Switched to ${p.label}`));
  };

  const handleDelete = (p: SavedProfile) => {
    Alert.alert('Delete server?', `Remove "${p.label}" from saved servers?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          dispatch(deleteProfile(p.id));
          setStatusMsg(`Deleted "${p.label}".`);
        },
      },
    ]);
  };

  const handleDemo = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    // The last one saved becomes the active server.
    [...DEMO_PROFILES].reverse().forEach((demo) => dispatch(saveProfile(demo)));
    dispatch(setActiveTab('overview'));
    dispatch(setActionBanner('Showing made-up demo data'));
  };

  const buildCandidateProfile = (): SavedProfile | null => {
    const checked = validateConnectionUrl(baseUrl);
    if (!checked.valid) {
      setErrorMsg(checked.error ?? 'Enter a valid server URL.');
      return null;
    }
    return {
      id: editingId ?? newProfileId(),
      serverType,
      label: label.trim() || adapter.displayName,
      baseUrl: checked.normalized,
      username: adapter.requiresUsername ? username.trim() : '',
      tokenOrPassword,
      pollIntervalMs,
    };
  };

  const handleSave = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    const candidate = buildCandidateProfile();
    if (!candidate) return;

    const isNew = editingId === null;
    dispatch(saveProfile(candidate));
    dispatch(setActionBanner(`Active target: ${candidate.baseUrl}`));
    setStatusMsg(isNew ? 'Server added.' : 'Connection profile saved.');
  };

  const handleTest = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    const candidate = buildCandidateProfile();
    if (!candidate) return;

    try {
      const summary = await testConnection(candidate).unwrap();
      setStatusMsg(`Connected (${summary.totalQueries} queries, ${summary.percentBlocked}% blocked)`);
    } catch (err) {
      setErrorMsg(getErrorMessage(err, `Unable to reach the ${adapter.displayName} server.`));
    }
  };

  const handleToggleTheme = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    dispatch(toggleTheme());
    try {
      await AsyncStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage failures
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <View style={styles.cardHeaderRow}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>Saved Servers</Text>
          <Pressable
            onPress={handleNewServer}
            hitSlop={8}
            style={[styles.addBtn, { borderColor: palette.emeraldBorder, backgroundColor: palette.emeraldBg }]}
          >
            <Ionicons name="add" size={16} color={palette.emerald} />
            <Text style={[styles.addBtnText, { color: palette.emerald }]}>Add server</Text>
          </Pressable>
        </View>
        {profiles.length === 0 && (
          <>
            <Text style={[styles.cardSub, { color: palette.textSubtle }]}>
              No servers yet. Add your Pi-hole or AdGuard Home server below to start monitoring it, or look
              around with made-up data first.
            </Text>
            <Pressable
              onPress={handleDemo}
              accessibilityRole="button"
              style={[styles.demoBtn, { borderColor: palette.border, backgroundColor: palette.surfaceAlt }]}
            >
              <Ionicons name="play-outline" size={16} color={palette.text} />
              <Text style={[styles.secondaryBtnText, { color: palette.text }]}>Try with demo data</Text>
            </Pressable>
          </>
        )}
        {profiles.some(isDemoServer) && (
          <Text style={[styles.cardSub, { color: palette.textSubtle }]}>
            The demo servers hold made-up data inside the app. Delete them when you add your own.
          </Text>
        )}
        {profiles.map((p) => {
          const isActive = p.id === activeProfileId;
          const isEditing = p.id === editingId;
          return (
            <View
              key={p.id}
              style={[
                styles.serverRow,
                {
                  borderColor: isEditing ? palette.emeraldBorder : palette.border,
                  backgroundColor: isActive ? palette.emeraldBg : palette.surfaceAlt,
                },
              ]}
            >
              <Pressable onPress={() => handleSelect(p)} style={styles.serverMain}>
                <Ionicons
                  name={isActive ? 'radio-button-on' : 'radio-button-off'}
                  size={18}
                  color={isActive ? palette.emerald : palette.textSubtle}
                />
                <View style={styles.serverText}>
                  <Text style={[styles.serverLabel, { color: palette.text }]} numberOfLines={1}>
                    {p.label}
                  </Text>
                  <Text style={[styles.serverSub, { color: palette.textSubtle }]} numberOfLines={1}>
                    {getServerInfo(p.serverType).displayName} · {p.baseUrl}
                  </Text>
                </View>
              </Pressable>
              <Pressable onPress={() => handleDelete(p)} hitSlop={8} style={styles.iconBtn}>
                <Ionicons name="trash-outline" size={18} color={palette.crimson} />
              </Pressable>
            </View>
          );
        })}
      </View>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.text }]}>
          {editingId === null ? 'New Server' : 'Edit Server'}
        </Text>
        <Text style={[styles.cardSub, { color: palette.textSubtle }]}>
          {hints.description}
        </Text>

        <Text style={[styles.label, { color: palette.textMuted }]}>Server Type</Text>
        <View style={styles.pollRow}>
          {SERVER_TYPES.map((type) => SERVER_INFO[type]).map((option) => {
            const active = serverType === option.type;
            return (
              <Pressable
                key={option.type}
                onPress={() => setServerType(option.type)}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                style={[
                  styles.pollBtn,
                  {
                    backgroundColor: active ? palette.primaryBtn : palette.surfaceAlt,
                    borderColor: active ? palette.primaryBtn : palette.border,
                  },
                ]}
              >
                <Text style={[styles.pollText, { color: active ? palette.primaryBtnText : palette.textMuted }]}>
                  {option.displayName}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.label, { color: palette.textMuted }]}>Display Label</Text>
        <TextInput
          value={label}
          onChangeText={setLabel}
          placeholder={hints.label}
          placeholderTextColor={palette.textSubtle}
          style={[
            styles.input,
            { color: palette.text, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
          ]}
        />

        <Text style={[styles.label, { color: palette.textMuted }]}>Server Base URL</Text>
        <TextInput
          value={baseUrl}
          onChangeText={setBaseUrl}
          placeholder={hints.url}
          placeholderTextColor={palette.textSubtle}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={[
            styles.input,
            { color: palette.text, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
          ]}
        />

        {adapter.requiresUsername && (
          <>
            <Text style={[styles.label, { color: palette.textMuted }]}>Username</Text>
            <TextInput
              value={username}
              onChangeText={setUsername}
              placeholder="AdGuard Home username"
              placeholderTextColor={palette.textSubtle}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                { color: palette.text, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
              ]}
            />
          </>
        )}

        <Text style={[styles.label, { color: palette.textMuted }]}>Password</Text>
        <TextInput
          value={tokenOrPassword}
          onChangeText={setTokenOrPassword}
          placeholder={hints.password}
          placeholderTextColor={palette.textSubtle}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          style={[
            styles.input,
            { color: palette.text, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
          ]}
        />

        <Text style={[styles.label, { color: palette.textMuted }]}>Live Polling Interval</Text>
        <View style={styles.pollRow}>
          {POLL_OPTIONS.map((ms) => {
            const active = pollIntervalMs === ms;
            return (
              <Pressable
                key={ms}
                onPress={() => setPollIntervalMs(ms)}
                style={[
                  styles.pollBtn,
                  {
                    backgroundColor: active ? palette.primaryBtn : palette.surfaceAlt,
                    borderColor: active ? palette.primaryBtn : palette.border,
                  },
                ]}
              >
                <Text style={[styles.pollText, { color: active ? palette.primaryBtnText : palette.textMuted }]}>
                  {ms / 1000}s
                </Text>
              </Pressable>
            );
          })}
        </View>

        {errorMsg && <Text style={[styles.errorText, { color: palette.crimson }]}>{errorMsg}</Text>}
        {statusMsg && <Text style={[styles.successText, { color: palette.emerald }]}>{statusMsg}</Text>}

        <View style={styles.actionRow}>
          <Pressable
            onPress={handleTest}
            disabled={isTesting}
            style={[styles.secondaryBtn, { borderColor: palette.border, backgroundColor: palette.surfaceAlt }]}
          >
            <Text style={[styles.secondaryBtnText, { color: palette.text }]}>
              {isTesting ? 'Testing...' : 'Test Connection'}
            </Text>
          </Pressable>
          <Pressable onPress={handleSave} style={[styles.primaryBtn, { backgroundColor: palette.emerald }]}>
            <Text style={styles.primaryBtnText}>{editingId === null ? 'Add & Connect' : 'Save Profile'}</Text>
          </Pressable>
        </View>
      </View>

      {__DEV__ && <PhoneNetworkCard palette={palette} />}

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.text }]}>Appearance</Text>
        <Pressable
          onPress={handleToggleTheme}
          style={[styles.themeRow, { borderColor: palette.border, backgroundColor: palette.surfaceAlt }]}
        >
          <View style={styles.themeLeft}>
            <Ionicons name={theme === 'dark' ? 'moon' : 'sunny'} size={18} color={palette.text} />
            <Text style={[styles.themeLabel, { color: palette.text }]}>
              {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
            </Text>
          </View>
          <Text style={[styles.themeSwitch, { color: palette.emerald }]}>Switch</Text>
        </Pressable>
      </View>

      <Text style={[styles.disclaimer, { color: palette.textMuted }]}>
        HoleWatch is a third-party app. It isn't made, endorsed or supported by Pi-hole or AdGuard.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 14,
    paddingBottom: 28,
  },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  addBtn: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  addBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  serverRow: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  serverMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  serverText: {
    flex: 1,
  },
  disclaimer: {
    fontSize: 11,
    textAlign: 'center',
    marginTop: 4,
  },
  serverLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  serverSub: {
    fontSize: 11,
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  cardSub: {
    fontSize: 12,
    lineHeight: 17,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  pollRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pollBtn: {
    flex: 1,
    minHeight: 42,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pollText: {
    fontSize: 13,
    fontWeight: '700',
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  successText: {
    fontSize: 12,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoBtn: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  primaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  themeRow: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  themeLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  themeLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  themeSwitch: {
    fontSize: 13,
    fontWeight: '700',
  },
});
