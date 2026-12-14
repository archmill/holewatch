import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getErrorMessage } from '../api/errors';
import { useServerHooks, useServerInfo } from '../servers';
import { useAppDispatch, useAppSelector } from '../store';
import { setActionBanner, setSheetDomain } from '../store/piholeSlice';
import type { AppPalette } from '../theme/colors';
import type { RuleKind, RuleType } from '../types/models';
import { RULE_KIND_LABELS, suggestRegexFromDomain, validateDomainInput } from '../utils/piholeRules';
import { RuleKindSelector } from './RuleKindSelector';

interface RuleModalProps {
  palette: AppPalette;
}

export function RuleModal({ palette }: RuleModalProps) {
  const dispatch = useAppDispatch();
  const sheetDomain = useAppSelector((s) => s.piholeUi.sheetDomain);
  const { useAddDomainMutation } = useServerHooks();
  const [addRule, { isLoading }] = useAddDomainMutation();
  const { ruleKinds } = useServerInfo();

  const [type, setType] = useState<RuleType>('deny');
  const [kind, setKind] = useState<RuleKind>('exact');
  const [domainInput, setDomainInput] = useState('');
  const [comment, setComment] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (sheetDomain) {
      setDomainInput(sheetDomain);
      setType('deny');
      setKind(ruleKinds[0]);
      setComment('Added from HoleWatch mobile');
      setErrorMsg(null);
    }
  }, [sheetDomain]);

  const validation = useMemo(() => validateDomainInput(domainInput, kind), [domainInput, kind]);

  const handleClose = () => {
    dispatch(setSheetDomain(null));
  };

  const handleKindChange = (nextKind: RuleKind) => {
    setKind(nextKind);
    if (nextKind === 'regex' && sheetDomain) {
      setDomainInput(suggestRegexFromDomain(sheetDomain, 'subdomains'));
    } else if (nextKind !== 'regex' && sheetDomain) {
      setDomainInput(sheetDomain);
    }
    setErrorMsg(null);
  };

  const handleSubmit = async () => {
    if (!validation.valid) {
      setErrorMsg(validation.error ?? 'Check your domain or regex pattern.');
      return;
    }

    try {
      await addRule({
        domain: validation.normalized,
        type,
        kind,
        comment: comment.trim(),
        source: 'quick-rule',
      }).unwrap();

      dispatch(
        setActionBanner(
          `${type === 'deny' ? 'Blocked' : 'Allowed'} (${RULE_KIND_LABELS[kind].label}): ${
            validation.normalized
          }`
        )
      );
      dispatch(setSheetDomain(null));
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to save rule.'));
    }
  };

  return (
    <Modal visible={Boolean(sheetDomain)} transparent animationType="slide" onRequestClose={handleClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <Pressable style={styles.scrim} onPress={handleClose} />
        <View style={[styles.sheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={styles.sheetHeader}>
            <View>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>Create Domain Rule</Text>
              <Text style={[styles.sheetSubtitle, { color: palette.textSubtle }]}>
                Block or allow a domain or pattern
              </Text>
            </View>
            <Pressable
              onPress={handleClose}
              style={[styles.closeBtn, { backgroundColor: palette.surfaceAlt }]}
              accessibilityLabel="Close rule modal"
            >
              <Ionicons name="close" size={20} color={palette.textMuted} />
            </Pressable>
          </View>

          <View style={styles.segmentRow}>
            <Pressable
              onPress={() => setType('deny')}
              style={[
                styles.segmentBtn,
                {
                  borderColor: type === 'deny' ? palette.crimsonBorder : palette.border,
                  backgroundColor: type === 'deny' ? palette.crimsonBg : palette.surfaceAlt,
                },
              ]}
            >
              <Text style={[styles.segmentText, { color: type === 'deny' ? palette.crimson : palette.textMuted }]}>
                Block (Deny)
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setType('allow')}
              style={[
                styles.segmentBtn,
                {
                  borderColor: type === 'allow' ? palette.emeraldBorder : palette.border,
                  backgroundColor: type === 'allow' ? palette.emeraldBg : palette.surfaceAlt,
                },
              ]}
            >
              <Text style={[styles.segmentText, { color: type === 'allow' ? palette.emerald : palette.textMuted }]}>
                Allow (Whitelist)
              </Text>
            </Pressable>
          </View>

          <RuleKindSelector palette={palette} kinds={ruleKinds} value={kind} onChange={handleKindChange} />

          {kind === 'regex' && sheetDomain && (
            <View style={styles.helperRow}>
              <Pressable
                onPress={() => setDomainInput(suggestRegexFromDomain(sheetDomain, 'subdomains'))}
                style={[styles.helperBtn, { borderColor: palette.border, backgroundColor: palette.surfaceAlt }]}
              >
                <Text style={[styles.helperText, { color: palette.textMuted }]}>Root + Subdomains</Text>
              </Pressable>
              <Pressable
                onPress={() => setDomainInput(suggestRegexFromDomain(sheetDomain, 'exact'))}
                style={[styles.helperBtn, { borderColor: palette.border, backgroundColor: palette.surfaceAlt }]}
              >
                <Text style={[styles.helperText, { color: palette.textMuted }]}>Anchored Exact</Text>
              </Pressable>
            </View>
          )}

          <Text style={[styles.label, { color: palette.textMuted }]}>
            {kind === 'regex' ? 'Regular Expression' : 'Domain Name'}
          </Text>
          <TextInput
            value={domainInput}
            onChangeText={(val) => {
              setDomainInput(val);
              setErrorMsg(null);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={kind === 'regex' ? '^ads?\\.' : 'tracker.example.com'}
            placeholderTextColor={palette.textSubtle}
            style={[
              styles.input,
              styles.monoInput,
              {
                color: palette.text,
                backgroundColor: palette.surfaceAlt,
                borderColor: validation.valid || !domainInput ? palette.border : palette.crimson,
              },
            ]}
          />

          <Text style={[styles.label, { color: palette.textMuted }]}>Comment (optional)</Text>
          <TextInput
            value={comment}
            onChangeText={setComment}
            placeholder="Reason for rule"
            placeholderTextColor={palette.textSubtle}
            style={[
              styles.input,
              { color: palette.text, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
            ]}
          />

          {(errorMsg || (!validation.valid && domainInput.length > 0)) && (
            <Text style={[styles.errorText, { color: palette.crimson }]}>
              {errorMsg || validation.error}
            </Text>
          )}

          <Pressable
            onPress={handleSubmit}
            disabled={isLoading}
            style={[
              styles.submitBtn,
              {
                backgroundColor: type === 'deny' ? palette.crimson : palette.emerald,
                opacity: isLoading ? 0.65 : 1,
              },
            ]}
          >
            <Text style={styles.submitText}>
              {isLoading ? 'Applying Rule...' : type === 'deny' ? 'Block Domain' : 'Allow Domain'}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(15, 23, 42, 0.52)',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    padding: 20,
    paddingBottom: 28,
    gap: 10,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  sheetSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '700',
  },
  helperRow: {
    flexDirection: 'row',
    gap: 8,
  },
  helperBtn: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 8,
    justifyContent: 'center',
  },
  helperText: {
    fontSize: 12,
    fontWeight: '600',
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
  input: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  monoInput: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  submitBtn: {
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  submitText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
