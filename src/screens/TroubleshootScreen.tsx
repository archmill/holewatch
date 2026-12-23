import React, { useCallback, useEffect, useState } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getErrorMessage } from '../api/errors';
import { QueryStatus } from '../components/QueryStatus';
import { DEMO_PHONE_ADDRESSES, isDemoServer, openBrokenDemoSite } from '../demo';
import { useAsyncData } from '../hooks/useAsyncData';
import { readResult, readSetup, startTest } from '../servers/troubleshoot';
import { readPhoneNetwork } from '../services/phoneNetwork';
import { store, useAppDispatch, useAppSelector } from '../store';
import { setActionBanner } from '../store/piholeSlice';
import { screenToggled, testClosed, testStopped, type TroubleshootSession } from '../store/troubleshootSlice';
import type { AppPalette } from '../theme/colors';
import type { SavedProfile } from '../types/models';
import { describeLastQuery, findPhone, type NetworkDevice } from '../utils/devices';
import { BASELINE_MS, describeSuspect } from '../utils/troubleshoot';
import { checkSetup, describeProblem, explainNoQueries } from '../utils/troubleshootChecks';

/** Devices listed before "Show all": a server may remember hundreds. */
const DEVICES_SHOWN = 6;

type Device = TroubleshootSession['device'];

function formatTime(time: number): string {
  return new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function TroubleshootScreen({ palette }: { palette: AppPalette }) {
  const dispatch = useAppDispatch();
  const session = useAppSelector((state) => state.troubleshoot.session);
  const active = useAppSelector((state) => state.piholeUi.profile);
  const tested = useAppSelector((state) =>
    state.piholeUi.profiles.find((p) => p.id === session?.server.profileId)
  );
  const server = session ? tested : active;

  // Leaving keeps the test; the card on Overview leads back to it.
  const leave = useCallback(() => {
    dispatch(screenToggled(false));
  }, [dispatch]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => subscription.remove();
  }, [leave]);

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { borderBottomColor: palette.border }]}>
        <Pressable onPress={leave} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back to Overview">
          <Ionicons name="arrow-back" size={22} color={palette.text} />
        </Pressable>
        <View style={styles.flex}>
          <Text style={[styles.title, { color: palette.text }]}>Troubleshoot</Text>
          {server && (
            <Text style={[styles.small, { color: palette.textSubtle }]} numberOfLines={1}>
              On {server.label}
            </Text>
          )}
        </View>
      </View>
      {session && session.stoppedAt === null ? (
        <RunningStep palette={palette} session={session} />
      ) : session ? (
        <ResultStep palette={palette} session={session} />
      ) : active ? (
        <SetupStep key={active.id} palette={palette} profile={active} />
      ) : null}
    </View>
  );
}

function SetupStep({ palette, profile }: { palette: AppPalette; profile: SavedProfile }) {
  const [showAll, setShowAll] = useState(false);
  /** A device picked but not started yet, because something could spoil its test. */
  const [picked, setPicked] = useState<Device | null>(null);
  const profiles = useAppSelector((state) => state.piholeUi.profiles);
  const { id, baseUrl } = profile;
  const load = useCallback(async () => {
    const [setup, network] = await Promise.all([readSetup(store, id), readPhoneNetwork()]);
    // The real phone's network says nothing about the demo network.
    if (isDemoServer({ baseUrl })) return { setup, addresses: DEMO_PHONE_ADDRESSES };
    const phone = network.status === 'ok' ? network.network : undefined;
    return { setup, addresses: phone?.addresses ?? [], phone };
  }, [id, baseUrl]);
  const { data, error, retry } = useAsyncData(load);

  if (!data) {
    return (
      <QueryStatus
        palette={palette}
        isLoading={!error}
        error={error}
        onRetry={retry}
        loadingText="Reading the server's devices…"
      />
    );
  }

  const { settings, blocking, devices } = data.setup;
  const { phone, seen, others } = findPhone(devices, data.addresses);
  const check = (isThisPhone: boolean) =>
    checkSetup({
      settings,
      blockingEnabled: blocking.enabled,
      deviceSeen: !isThisPhone || seen,
      phone: isThisPhone ? data.phone : undefined,
      serverUrls: profiles.filter((saved) => !isDemoServer(saved)).map((saved) => saved.baseUrl),
    });

  const stops = check(false).filter((problem) => problem.stops);
  if (stops.length > 0) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <View style={[styles.card, { backgroundColor: palette.amberBg, borderColor: palette.amberBorder }]}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>This server can't be tested yet</Text>
          {stops.map((problem) => (
            <Text key={problem.code} style={[styles.body, { color: palette.textMuted }]}>
              {describeProblem(problem)}
            </Text>
          ))}
        </View>
        <Button palette={palette} label="Try again" onPress={retry} />
      </ScrollView>
    );
  }

  const now = Date.now() + settings.clockOffsetMs;
  const start = (device: Device) => {
    try {
      startTest(store, id, device, settings);
    } catch (err) {
      store.dispatch(setActionBanner(getErrorMessage(err, 'Could not start the test.')));
    }
  };

  if (picked) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <View style={[styles.card, { backgroundColor: palette.amberBg, borderColor: palette.amberBorder }]}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>Worth a look before you start</Text>
          {check(picked.isThisPhone).map((problem) => (
            <Text key={problem.code} style={[styles.body, { color: palette.textMuted }]}>
              {describeProblem(problem)}
            </Text>
          ))}
        </View>
        <Button palette={palette} label="Start anyway" primary onPress={() => start(picked)} />
        <Button
          palette={palette}
          label="Check again"
          onPress={() => {
            setPicked(null);
            retry();
          }}
        />
      </ScrollView>
    );
  }

  const pick = ({ name, addresses }: NetworkDevice, isThisPhone: boolean) => {
    const device: Device = { name, addresses, isThisPhone };
    if (check(isThisPhone).length > 0) setPicked(device);
    else start(device);
  };

  const row = (device: NetworkDevice, title: string, detail: string, isThisPhone: boolean) => (
    <Pressable
      key={isThisPhone ? 'this-phone' : device.addresses.join()}
      onPress={() => pick(device, isThisPhone)}
      accessibilityRole="button"
      style={[styles.row, { borderTopColor: palette.border }]}
    >
      <Ionicons
        name={isThisPhone ? 'phone-portrait-outline' : 'desktop-outline'}
        size={18}
        color={palette.textSubtle}
      />
      <View style={styles.flex}>
        <Text style={[styles.rowTitle, { color: palette.text }]} numberOfLines={1}>
          {title}
        </Text>
        <Text style={[styles.small, { color: palette.textSubtle }]} numberOfLines={1}>
          {detail}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={palette.textSubtle} />
    </Pressable>
  );
  const shown = showAll ? others : others.slice(0, DEVICES_SHOWN);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={[styles.body, { color: palette.textMuted }]}>
        Use the app or site that isn't working, and HoleWatch will show what this server blocked meanwhile. Nothing on
        the server is changed.
      </Text>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.text }]}>Which device has the problem?</Text>
        {data.addresses.length > 0 ? (
          row(
            phone,
            phone.name === 'This phone' ? phone.name : `This phone (${phone.name})`,
            seen ? describeLastQuery(phone.lastQueryAt, now) : 'This server has not seen it yet',
            true
          )
        ) : (
          <Text style={[styles.body, { color: palette.textMuted }]}>
            HoleWatch couldn't read this phone's address. If the problem is on this phone, look for it in the list.
          </Text>
        )}
        {shown.map((device) => {
          const lastQuery = describeLastQuery(device.lastQueryAt, now);
          const [address] = device.addresses;
          return row(device, device.name, device.name === address ? lastQuery : `${lastQuery} · ${address}`, false);
        })}
        {shown.length < others.length && (
          <Pressable
            onPress={() => setShowAll(true)}
            accessibilityRole="button"
            style={[styles.row, { borderTopColor: palette.border }]}
          >
            <Text style={[styles.rowTitle, { color: palette.emerald }]}>Show all {others.length} other devices</Text>
          </Pressable>
        )}
      </View>
    </ScrollView>
  );
}

function RunningStep({ palette, session }: { palette: AppPalette; session: TroubleshootSession }) {
  const dispatch = useAppDispatch();
  const { device, server, startedAt } = session;
  const where = device.isThisPhone ? 'this phone' : device.name;
  const [siteOpened, setSiteOpened] = useState(false);

  const openDemoSite = async () => {
    await openBrokenDemoSite();
    setSiteOpened(true);
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.text }]}>Now make the problem happen</Text>
        {[
          `On ${where}, close the app or site that isn't working, then open it again.`,
          'Do what went wrong before.',
          'Come back here and tap the button below.',
        ].map((step, index) => (
          <Text key={step} style={[styles.body, { color: palette.textMuted }]}>
            {index + 1}. {step}
          </Text>
        ))}
        <Text style={[styles.small, { color: palette.textSubtle }]}>
          Started at {formatTime(startedAt)}. You can leave HoleWatch; the test keeps going.
        </Text>
      </View>
      {isDemoServer(server) && device.isThisPhone && (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.body, { color: palette.textMuted }]}>
            {siteOpened
              ? 'The demo shop was opened, and its checkout did not load. Now see what was blocked.'
              : 'This is a demo server, so nothing real reaches it. Open a made-up shop that a blocklist breaks instead.'}
          </Text>
          <Button palette={palette} label={siteOpened ? 'Open it again' : 'Open the demo shop'} onPress={openDemoSite} />
        </View>
      )}
      <Button palette={palette} label="Show what was blocked" primary onPress={() => dispatch(testStopped(Date.now()))} />
      <Button palette={palette} label="Cancel test" onPress={() => dispatch(testClosed())} />
    </ScrollView>
  );
}

function ResultStep({ palette, session }: { palette: AppPalette; session: TroubleshootSession }) {
  const dispatch = useAppDispatch();
  const load = useCallback(() => readResult(store, session), [session]);
  const { data, error, retry } = useAsyncData(load);
  const { isThisPhone, name } = session.device;
  const where = isThisPhone ? 'this phone' : name;
  const profiles = useAppSelector((state) => state.piholeUi.profiles);
  const tested = profiles.find((p) => p.id === session.server.profileId);

  if (!data) {
    return (
      <QueryStatus
        palette={palette}
        isLoading={!error}
        error={error}
        onRetry={retry}
        loadingText="Reading the server's query log…"
      />
    );
  }

  const { suspects, queryCount, complete, baselineMs } = data;
  const summary =
    queryCount === 0
      ? `This server saw nothing from ${where} during the test. ${explainNoQueries(isThisPhone)}`
      : suspects.length === 0
      ? `Nothing was blocked for ${where} during the test. The problem may have another cause.`
      : 'Any of these may be worth a look. New ones come first. To try one, allow it on the Rules tab and test again.';

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.text }]}>
          {suspects.length > 0 ? `Blocked for ${where}` : 'Nothing to show'}
        </Text>
        <Text style={[styles.small, { color: palette.textSubtle }]}>
          {formatTime(session.startedAt)} to {formatTime(session.stoppedAt ?? session.startedAt)} · {queryCount}{' '}
          {queryCount === 1 ? 'query' : 'queries'}
        </Text>
        <Text style={[styles.body, { color: palette.textMuted }]}>{summary}</Text>
        {tested && profiles.length > 1 && (
          <Text style={[styles.body, { color: palette.textMuted }]}>
            Only {tested.label} was checked. If {where} uses your other servers too, they may have blocked
            something as well.
          </Text>
        )}
        {!complete && (
          <Text style={[styles.body, { color: palette.textMuted }]}>
            There were too many queries to read them all, so the start of the test is missing. A shorter test helps.
          </Text>
        )}
        {complete && suspects.length > 0 && baselineMs < BASELINE_MS / 2 && (
          <Text style={[styles.body, { color: palette.textMuted }]}>
            Only part of the day before the test could be read, so some of these may not be new.
          </Text>
        )}
        {suspects.map((suspect) => (
          <View key={suspect.domain} style={[styles.row, { borderTopColor: palette.border }]}>
            <View style={styles.flex}>
              <Text selectable style={[styles.rowTitle, { color: palette.text }]}>
                {suspect.domain}
              </Text>
              <Text style={[styles.small, { color: suspect.blockedBefore ? palette.textSubtle : palette.amber }]}>
                {describeSuspect(suspect)}
              </Text>
            </View>
          </View>
        ))}
      </View>
      <Button palette={palette} label="New test" primary onPress={() => dispatch(testClosed())} />
      <Button
        palette={palette}
        label="Done"
        onPress={() => {
          dispatch(testClosed());
          dispatch(screenToggled(false));
        }}
      />
    </ScrollView>
  );
}

interface ButtonProps {
  palette: AppPalette;
  label: string;
  primary?: boolean;
  onPress: () => void;
}

function Button({ palette, label, primary, onPress }: ButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={[
        styles.button,
        primary
          ? { backgroundColor: palette.primaryBtn, borderColor: palette.primaryBtn }
          : { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
      ]}
    >
      <Text style={[styles.buttonText, { color: primary ? palette.primaryBtnText : palette.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  title: { fontSize: 16, fontWeight: '700' },
  container: { padding: 16, gap: 12, paddingBottom: 28 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  body: { fontSize: 13, lineHeight: 19 },
  small: { fontSize: 12 },
  row: { minHeight: 48, borderTopWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  rowTitle: { fontSize: 14, fontWeight: '600' },
  button: { minHeight: 46, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 14, fontWeight: '700' },
});
