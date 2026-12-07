import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { ChevronLeft, CloudOff, ExternalLink, FileText, Reply, Send } from 'lucide-react-native';

import {
  buildTemplatePayload,
  canSendTemplate,
  collectVariableSlots,
  renderTemplateBody,
  type MessageTemplate,
  type TemplateSendPayload,
  type TemplateValues,
} from '@/lib/template-logic';
import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './ui/AppText';
import { Pill } from './ui/Badge';
import { BottomSheet } from './ui/BottomSheet';
import { Button } from './ui/Button';
import { TextField } from './ui/TextField';

interface Props {
  visible: boolean;
  onClose: () => void;
  /** Sheet title, e.g. "Send a template" or "Start conversation". */
  title: string;
  /** Optional explanation shown above the list (e.g. window closed). */
  notice?: string;
  templates: MessageTemplate[];
  state: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  onRetry: () => void;
  /** Resolves true when the sheet should close (sent or queued). */
  onSend: (template: MessageTemplate, payload: TemplateSendPayload) => Promise<boolean>;
}

const EMPTY: TemplateValues = { body: [] };

export function TemplateSheet({ visible, onClose, title, notice, templates, state, error, onRetry, onSend }: Props) {
  const { colors, radii } = useTheme();
  const [selected, setSelected] = useState<MessageTemplate | null>(null);
  const [values, setValues] = useState<TemplateValues>(EMPTY);
  const [sending, setSending] = useState(false);

  const slots = useMemo(() => (selected ? collectVariableSlots(selected) : null), [selected]);
  const ready = !!selected && !!slots && canSendTemplate(slots, values);

  const reset = () => {
    setSelected(null);
    setValues(EMPTY);
    setSending(false);
  };
  const close = () => {
    reset();
    onClose();
  };
  const pick = (t: MessageTemplate) => {
    setSelected(t);
    setValues({ body: new Array(collectVariableSlots(t).bodyVars.length).fill('') });
  };
  const send = async () => {
    if (!selected || !ready || sending) return;
    setSending(true);
    const done = await onSend(selected, buildTemplatePayload(selected, values));
    setSending(false);
    if (done) close();
  };

  // ---- Step 2: preview + variables -----------------------------------------
  if (selected && slots) {
    const header =
      selected.header_type === 'text' && selected.header_content
        ? renderTemplateBody(selected.header_content, values.headerText ? [values.headerText] : [])
        : null;
    return (
      <BottomSheet visible={visible} title={title} onClose={close}>
        <Pressable
          onPress={reset}
          accessibilityRole="button"
          accessibilityLabel="Back to templates"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingBottom: 8 }}
        >
          <ChevronLeft size={18} color={colors.primary} />
          <AppText variant="label" tone="primary">
            All templates
          </AppText>
        </Pressable>

        <View style={{ paddingHorizontal: 8, gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <AppText variant="bodyStrong">{selected.name}</AppText>
            {selected.category ? <Pill label={selected.category} tone="primary" /> : null}
            <Pill label={selected.language || 'en_US'} />
          </View>

          {/* Preview, as the customer will see it */}
          <View
            accessibilityLabel="Template preview"
            style={{ alignSelf: 'flex-end', maxWidth: '92%', padding: 12, gap: 6, borderRadius: radii.xl, borderBottomRightRadius: 6, backgroundColor: colors.bubbleOut }}
          >
            {header ? (
              <AppText variant="bodyStrong" color={colors.bubbleOutText}>
                {header}
              </AppText>
            ) : selected.header_type && selected.header_type !== 'text' ? (
              <AppText variant="caption" color="rgba(255,255,255,0.8)">
                [{selected.header_type} header from the approved template]
              </AppText>
            ) : null}
            <AppText color={colors.bubbleOutText}>{renderTemplateBody(selected.body_text, values.body)}</AppText>
            {selected.footer_text ? (
              <AppText variant="caption" color="rgba(255,255,255,0.75)">
                {selected.footer_text}
              </AppText>
            ) : null}
            {(selected.buttons ?? []).length ? (
              <View style={{ gap: 4, marginTop: 4 }}>
                {(selected.buttons ?? []).map((b, i) => (
                  <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center', paddingVertical: 6, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.25)' }}>
                    {b.type === 'URL' ? <ExternalLink size={13} color={colors.bubbleOutText} /> : <Reply size={13} color={colors.bubbleOutText} />}
                    <AppText variant="label" color={colors.bubbleOutText}>
                      {b.text ?? 'Button'}
                    </AppText>
                  </View>
                ))}
              </View>
            ) : null}
          </View>

          {/* Required values */}
          {slots.headerVar ? (
            <TextField
              label={`Header {{${slots.headerVar}}}`}
              value={values.headerText ?? ''}
              onChangeText={(v) => setValues((s) => ({ ...s, headerText: v }))}
              placeholder="Header value"
            />
          ) : null}
          {slots.bodyVars.map((key, i) => (
            <TextField
              key={key}
              label={`Variable {{${key}}}`}
              value={values.body[i] ?? ''}
              onChangeText={(v) => setValues((s) => ({ ...s, body: s.body.map((old, j) => (j === i ? v : old)) }))}
              placeholder={`Value for {{${key}}}`}
            />
          ))}
          {slots.urlButtonSlots.map((slot) => (
            <TextField
              key={slot.index}
              label={`Link for "${slot.text}"`}
              value={values.buttonParams?.[slot.index] ?? ''}
              onChangeText={(v) => setValues((s) => ({ ...s, buttonParams: { ...s.buttonParams, [slot.index]: v } }))}
              placeholder={slot.url}
              autoCapitalize="none"
            />
          ))}
          {!ready ? (
            <AppText variant="caption" tone="muted">
              Fill in every value to send.
            </AppText>
          ) : null}

          <Button
            title="Send template"
            icon={<Send size={18} color={colors.onPrimary} />}
            onPress={send}
            disabled={!ready}
            loading={sending}
            style={{ marginBottom: 8 }}
          />
        </View>
      </BottomSheet>
    );
  }

  // ---- Step 1: approved template list ----------------------------------------
  let body: React.ReactNode;
  if (state === 'loading' || state === 'idle') {
    body = (
      <View style={{ paddingVertical: 36 }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  } else if (state === 'error') {
    body = (
      <View style={{ alignItems: 'center', paddingVertical: 28, gap: 8 }}>
        <CloudOff size={28} color={colors.primary} />
        <AppText variant="bodyStrong">Could not load templates</AppText>
        <AppText variant="label" tone="muted" style={{ textAlign: 'center' }}>
          {error ?? 'Check your connection and try again.'}
        </AppText>
        <Button title="Try again" variant="secondary" onPress={onRetry} style={{ marginTop: 6, paddingHorizontal: 24 }} />
      </View>
    );
  } else if (templates.length === 0) {
    body = (
      <View style={{ alignItems: 'center', paddingVertical: 28, paddingHorizontal: 12, gap: 8 }}>
        <FileText size={28} color={colors.primary} />
        <AppText variant="bodyStrong">No approved templates</AppText>
        <AppText variant="label" tone="muted" style={{ textAlign: 'center' }}>
          Create a template in the URPIO web app and wait for WhatsApp to approve it. Only approved templates can be sent.
        </AppText>
      </View>
    );
  } else {
    body = templates.map((t) => (
      <Pressable
        key={t.id}
        onPress={() => pick(t)}
        accessibilityRole="button"
        accessibilityLabel={`Template ${t.name}`}
        style={({ pressed }) => ({
          gap: 4,
          paddingHorizontal: 12,
          paddingVertical: 12,
          borderRadius: radii.md,
          backgroundColor: pressed ? colors.surfaceMuted : 'transparent',
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <FileText size={16} color={colors.primary} />
          <AppText variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {t.name}
          </AppText>
          {t.category ? <Pill label={t.category} /> : null}
        </View>
        <AppText variant="label" tone="muted" numberOfLines={2}>
          {t.body_text}
        </AppText>
      </Pressable>
    ));
  }

  return (
    <BottomSheet visible={visible} title={title} onClose={close}>
      {notice ? (
        <View style={{ marginHorizontal: 8, marginBottom: 8, padding: 12, borderRadius: radii.md, backgroundColor: colors.warningSoft }}>
          <AppText variant="label" color={colors.warning}>
            {notice}
          </AppText>
        </View>
      ) : null}
      {body}
    </BottomSheet>
  );
}
