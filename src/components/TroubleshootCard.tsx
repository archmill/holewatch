import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppDispatch, useAppSelector } from '../store';
import { screenToggled } from '../store/troubleshootSlice';
import type { AppPalette } from '../theme/colors';

/** The way into Troubleshoot, and back to a test that was left. */
export function TroubleshootCard({ palette }: { palette: AppPalette }) {
  const dispatch = useAppDispatch();
  const session = useAppSelector((state) => state.troubleshoot.session);

  const device = session?.device.isThisPhone ? 'this phone' : session?.device.name;
  const [title, subtitle] = !session
    ? ['Something not working?', 'See what gets blocked while you use an app or site.']
    : session.stoppedAt === null
    ? ['Test running', `Watching ${device}. Tap to finish.`]
    : ['Test finished', `Tap to see what was blocked for ${device}.`];

  return (
    <Pressable
      onPress={() => dispatch(screenToggled(true))}
      accessibilityRole="button"
      style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
    >
      <Ionicons name="search-outline" size={20} color={palette.emerald} />
      <View style={styles.text}>
        <Text style={[styles.title, { color: palette.text }]}>{title}</Text>
        <Text style={[styles.subtitle, { color: palette.textSubtle }]}>{subtitle}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={palette.textSubtle} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  text: { flex: 1 },
  title: { fontSize: 15, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 1 },
});
