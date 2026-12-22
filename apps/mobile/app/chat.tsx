import { ApiClientError } from '@pet-agent/api-client';
import type { ChatMessageView, CrisisResource, PetView } from '@pet-agent/protocol';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { Body, Button, Card } from '../src/components';
import { api } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { locale, t } from '../src/lib/i18n';
import { useTheme } from '../src/lib/theme';

const REQUIRED_CONSENTS = ['ai_processing', 'third_country_transfer'] as const;
const PENDING_POLL_MS = 2500;
const IDLE_POLL_MS = 30_000;

/** Chat with the pet (criterion 9). Pet messages carry a visible AI marker (plan 25). */
export default function ChatScreen() {
  const theme = useTheme();
  const { session, loading } = useAuth();
  const [pet, setPet] = useState<PetView | null | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [pending, setPending] = useState(false);
  const [consented, setConsented] = useState<boolean | null>(null);
  const [crisis, setCrisis] = useState<CrisisResource[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  // Bumped by every send: history responses requested before it are stale.
  const generation = useRef(0);
  const signedIn = session !== null;

  const load = useCallback(async () => {
    if (!api) return;
    const g = generation.current;
    const res = await api.getChat(locale);
    if (g !== generation.current) return;
    setMessages(res.messages);
    setPending(res.pending);
    if (res.crisisResources) setCrisis(res.crisisResources);
  }, []);

  useEffect(() => {
    if (!signedIn || !api) return;
    let cancelled = false;
    (async () => {
      // Without a pet there is no chat (the API answers 404): show the no-pet state.
      const p = await api.getPet();
      if (cancelled) return;
      if (!p) {
        setPet(null);
        return;
      }
      const g = generation.current;
      const [chat, settings] = await Promise.all([api.getChat(locale), api.getAiSettings()]);
      if (cancelled) return;
      setPet(p);
      if (g === generation.current) {
        setMessages(chat.messages);
        setPending(chat.pending);
        if (chat.crisisResources) setCrisis(chat.crisisResources);
      }
      setConsented(REQUIRED_CONSENTS.every((c) => settings.aiConsents.includes(c)));
    })().catch(() => !cancelled && setError(t('errors.generic')));
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  // No realtime socket on mobile yet: poll fast while a reply is pending, slowly otherwise.
  useEffect(() => {
    if (!signedIn) return;
    const id = setInterval(
      () => void load().catch(() => undefined),
      pending ? PENDING_POLL_MS : IDLE_POLL_MS,
    );
    return () => clearInterval(id);
  }, [signedIn, pending, load]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!session || !api) return <Redirect href="/" />;
  const client = api;
  if (pet === undefined) {
    return error ? (
      <View style={{ flex: 1, padding: 20 }}>
        <Body>{error}</Body>
      </View>
    ) : (
      <ActivityIndicator style={{ flex: 1 }} />
    );
  }
  if (pet === null) {
    return (
      <View style={{ flex: 1, padding: 20 }}>
        <Body>{t('chat.noPet')}</Body>
      </View>
    );
  }
  const name = pet.name;

  async function accept() {
    setBusy(true);
    try {
      await client.updateAiSettings({ aiConsents: [...REQUIRED_CONSENTS] });
      setConsented(true);
    } catch {
      setError(t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    const value = text.trim();
    if (!value || busy || !pet) return;
    setBusy(true);
    setError(null);
    try {
      generation.current++;
      const res = await client.sendChat({ petId: pet.id, text: value, locale });
      generation.current++;
      setText('');
      setMessages((m) => [...m, res.message, ...(res.reply ? [res.reply] : [])]);
      // An earlier queued reply may still be open: only a history fetch clears pending.
      if (res.taskId !== null) setPending(true);
      if (res.crisisResources) setCrisis(res.crisisResources);
    } catch (err) {
      setError(
        err instanceof ApiClientError && err.code === 'rate_limited'
          ? t('errors.rateLimited')
          : t('errors.generic'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        ref={scroll}
        contentContainerStyle={{ padding: 16, gap: 10 }}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
      >
        <Text style={{ color: theme.muted }} accessibilityRole="text">
          {t('chat.aiDisclosure', { name })}
        </Text>
        {crisis && (
          <Card>
            <Body>{t('chat.crisisTitle')}</Body>
            {crisis.map((r) => (
              <Text
                key={r.name}
                style={{ color: theme.text }}
                onPress={r.url ? () => void Linking.openURL(r.url as string) : undefined}
              >
                {r.name}: {r.contact}
                {r.note ? ` (${r.note})` : ''}
              </Text>
            ))}
          </Card>
        )}
        {messages.length === 0 && <Body muted>{t('chat.empty')}</Body>}
        {messages.map((m) => (
          <View
            key={m.id}
            style={{
              alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '85%',
              borderRadius: 16,
              paddingHorizontal: 12,
              paddingVertical: 8,
              backgroundColor: m.role === 'user' ? theme.accent : theme.surface,
              borderWidth: m.role === 'user' ? 0 : 1,
              borderColor: theme.border,
            }}
          >
            {m.role === 'pet' && (
              <Text style={{ color: theme.muted, fontSize: 12, fontWeight: '600' }}>
                {t('chat.aiMarker')}
                {m.kind !== 'chat' ? ` · ${t(`chat.kinds.${m.kind}`)}` : ''}
              </Text>
            )}
            <Text style={{ color: m.role === 'user' ? theme.accentContrast : theme.text }}>
              {m.content}
            </Text>
          </View>
        ))}
        {pending && <Body muted>{t('chat.thinking', { name })}</Body>}
        {error && <Body>{error}</Body>}
      </ScrollView>
      {consented === false ? (
        <View style={{ padding: 16 }}>
          <Card>
            <Body>{t('chat.consentTitle')}</Body>
            <Body muted>{t('chat.consentText', { name })}</Body>
            <Button label={t('chat.consentAccept')} disabled={busy} onPress={() => void accept()} />
          </Card>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, padding: 12, alignItems: 'center' }}>
          <TextInput
            accessibilityLabel={t('chat.placeholder', { name })}
            placeholder={t('chat.placeholder', { name })}
            placeholderTextColor={theme.muted}
            value={text}
            maxLength={2000}
            onChangeText={setText}
            onSubmitEditing={() => void send()}
            style={{
              flex: 1,
              borderWidth: 1,
              borderRadius: 12,
              paddingHorizontal: 12,
              paddingVertical: 8,
              color: theme.text,
              borderColor: theme.border,
              backgroundColor: theme.surface,
            }}
          />
          <Button
            label={t('chat.send')}
            disabled={busy || text.trim() === ''}
            onPress={() => void send()}
          />
        </View>
      )}
    </KeyboardAvoidingView>
  );
}
