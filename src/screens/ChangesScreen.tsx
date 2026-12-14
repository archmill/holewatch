import React, { useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getErrorMessage } from '../api/errors';
import { undoBlocker, undoChange } from '../servers/undo';
import { store, useAppDispatch, useAppSelector } from '../store';
import { setActionBanner } from '../store/piholeSlice';
import type { AppPalette } from '../theme/colors';
import { describeChange, describeUndo, SOURCE_LABELS, type ChangeEntry } from '../utils/changeLog';

interface ChangesScreenProps {
  palette: AppPalette;
}

function formatTime(time: number): string {
  return new Date(time).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ChangesScreen({ palette }: ChangesScreenProps) {
  const dispatch = useAppDispatch();
  const entries = useAppSelector((state) => state.changeLog.entries);
  const profiles = useAppSelector((state) => state.piholeUi.profiles);
  const [undoing, setUndoing] = useState<string | null>(null);

  const undo = async (entry: ChangeEntry) => {
    setUndoing(entry.id);
    try {
      const result = await undoChange(store, entry.id);
      dispatch(setActionBanner(result.done ? 'Change undone' : result.reason));
    } catch (err) {
      dispatch(setActionBanner(getErrorMessage(err, 'Could not undo the change.')));
    } finally {
      setUndoing(null);
    }
  };

  const confirmUndo = (entry: ChangeEntry) => {
    Alert.alert('Undo this change?', `${describeUndo(entry)}\nServer: ${entry.server.label}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Undo', onPress: () => void undo(entry) },
    ]);
  };

  return (
    <FlatList
      data={entries}
      keyExtractor={(entry) => entry.id}
      contentContainerStyle={styles.container}
      ListHeaderComponent={
        <Text style={[styles.intro, { color: palette.textSubtle }]}>
          Changes HoleWatch made on your servers. Changes made elsewhere aren't listed.
        </Text>
      }
      ListEmptyComponent={
        <View style={styles.empty}>
          <Ionicons name="time-outline" size={34} color={palette.textSubtle} />
          <Text style={[styles.emptyText, { color: palette.textSubtle }]}>No changes yet.</Text>
        </View>
      }
      renderItem={({ item }) => {
        const blocker = undoBlocker(item, profiles);
        return (
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.text}>
              <Text style={[styles.title, { color: palette.text }]}>{describeChange(item)}</Text>
              <Text style={[styles.meta, { color: palette.textSubtle }]}>
                {item.server.label} · {formatTime(item.time)} · {SOURCE_LABELS[item.source]}
              </Text>
              {blocker && <Text style={[styles.meta, { color: palette.textMuted }]}>{blocker}</Text>}
            </View>
            {!blocker && (
              <Pressable
                onPress={() => confirmUndo(item)}
                disabled={undoing !== null}
                style={[styles.undo, { borderColor: palette.border, backgroundColor: palette.surfaceAlt }]}
                accessibilityRole="button"
                accessibilityLabel={`Undo: ${describeChange(item)}`}
              >
                <Text style={[styles.undoText, { color: palette.text }]}>
                  {undoing === item.id ? 'Undoing…' : 'Undo'}
                </Text>
              </Pressable>
            )}
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 10 },
  intro: { fontSize: 12, marginBottom: 4 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyText: { fontSize: 13 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1, gap: 3 },
  title: { fontSize: 14, fontWeight: '700' },
  meta: { fontSize: 11 },
  undo: { minHeight: 40, paddingHorizontal: 14, borderWidth: 1, borderRadius: 10, justifyContent: 'center' },
  undoText: { fontSize: 12, fontWeight: '700' },
});
