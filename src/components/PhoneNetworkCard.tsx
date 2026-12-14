import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { readPhoneNetwork } from '../services/phoneNetwork';
import type { AppPalette } from '../theme/colors';
import type { PhoneNetworkResult, PrivateDns } from '../utils/phoneNetwork';

const UNAVAILABLE = {
  unsupported: "This build can't read the phone's network settings.",
  offline: "The phone isn't connected to a network.",
  failed: "Android didn't share the network settings.",
};

function describePrivateDns(dns: PrivateDns): string {
  if (dns.mode === 'server') return `Set to ${dns.hostname}`;
  if (dns.mode === 'automatic') return 'Automatic, encrypting';
  return dns.mode === 'off' ? 'Not in use' : 'Unknown';
}

/**
 * Shows what the native module reads, to check it on a device. Only in
 * development builds; Troubleshoot will use the same values.
 */
export function PhoneNetworkCard({ palette }: { palette: AppPalette }) {
  const [result, setResult] = useState<PhoneNetworkResult | null>(null);
  const refresh = useCallback(() => {
    readPhoneNetwork().then(setResult);
  }, []);
  useEffect(refresh, [refresh]);

  const row = (label: string, value: string) => (
    <View key={label}>
      <Text style={[styles.label, { color: palette.textSubtle }]}>{label}</Text>
      <Text selectable style={[styles.value, { color: palette.text }]}>
        {value}
      </Text>
    </View>
  );

  return (
    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: palette.text }]}>This phone (development only)</Text>
        <Pressable onPress={refresh} hitSlop={10} accessibilityRole="button">
          <Text style={[styles.refresh, { color: palette.emerald }]}>Refresh</Text>
        </Pressable>
      </View>
      {result?.status === 'ok' ? (
        <>
          {row('DNS servers', result.network.dnsServers.join('\n') || 'None reported')}
          {row('Private DNS', describePrivateDns(result.network.privateDns))}
          {row('Addresses', result.network.addresses.join('\n') || 'None reported')}
        </>
      ) : (
        <Text style={[styles.value, { color: palette.textMuted }]}>
          {result ? UNAVAILABLE[result.status] : 'Reading…'}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 15, fontWeight: '700' },
  refresh: { fontSize: 12, fontWeight: '700' },
  label: { fontSize: 11 },
  value: { fontSize: 13 },
});
