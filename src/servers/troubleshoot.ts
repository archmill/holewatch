/** Runs a Troubleshoot test. It only reads from the server. */
import type { AppStore } from '../store/createStore';
import { testStarted, type TroubleshootSession } from '../store/troubleshootSlice';
import type { BlockingState } from '../types/models';
import type { NetworkDevice } from '../utils/devices';
import { analyzeCapture, BASELINE_MS, type CaptureAnalysis } from '../utils/troubleshoot';
import type { LogSettings } from './capture';
import { onServer } from './onServer';

export interface TroubleshootSetup {
  settings: LogSettings;
  blocking: BlockingState;
  devices: NetworkDevice[];
}

/** Everything needed to pick a device and check the setup. */
export function readSetup(store: AppStore, profileId: string): Promise<TroubleshootSetup> {
  return onServer(store, profileId, async (server) => {
    const [settings, blocking, devices] = await Promise.all([
      server.getLogSettings(),
      server.getBlocking(),
      server.getDevices(),
    ]);
    return { settings, blocking, devices };
  });
}

export function startTest(
  store: AppStore,
  profileId: string,
  device: TroubleshootSession['device'],
  { clockOffsetMs }: LogSettings,
  now = Date.now()
): void {
  const profile = store.getState().piholeUi.profiles.find((p) => p.id === profileId);
  if (!profile) throw new Error('This server is no longer saved.');
  const { serverType, baseUrl } = profile;
  store.dispatch(
    testStarted({ server: { profileId, serverType, baseUrl }, device, startedAt: now, stoppedAt: null, clockOffsetMs })
  );
}

/** The clocks are only compared to within about two seconds, so look a little wider. */
const CLOCK_SLACK_MS = 2000;

export interface TestResult extends CaptureAnalysis {
  /** False when there were too many queries to read back to the start of the test. */
  complete: boolean;
  /** How much of the day before the test was read, in ms. With less, "new" blocks are less certain. */
  baselineMs: number;
}

/** Reads what the device did during the test, up to now if it's still running. */
export async function readResult(
  store: AppStore,
  { server, device, startedAt, stoppedAt, clockOffsetMs }: TroubleshootSession,
  now = Date.now()
): Promise<TestResult> {
  const window = {
    start: startedAt + clockOffsetMs - CLOCK_SLACK_MS,
    stop: (stoppedAt ?? now) + clockOffsetMs + CLOCK_SLACK_MS,
  };
  const { queries, coveredFrom } = await onServer(store, server.profileId, (client) =>
    client.getDeviceQueries({ addresses: device.addresses, from: window.start - BASELINE_MS, until: window.stop })
  );
  return {
    ...analyzeCapture(queries, window),
    complete: coveredFrom <= window.start,
    baselineMs: Math.max(0, window.start - coveredFrom),
  };
}
