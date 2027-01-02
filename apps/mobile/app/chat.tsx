import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadListItemPrimitive,
  ThreadListPrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
} from '@assistant-ui/react-native';
import {
  chatView,
  createChatSync,
  INITIAL_CHAT,
  kindOf,
  usePetChat,
  type ChatState,
  type ChatSync,
  type ChatView,
} from '@pet-agent/chat-ui';
import type { MessageKey } from '@pet-agent/i18n';
import { CHAT_MAX_CHARS, type PetView } from '@pet-agent/protocol';
import { setStringAsync } from 'expo-clipboard';
import { randomUUID } from 'expo-crypto';
import { Redirect } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Body, Button, Card } from '../src/components';
import { api } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { locale, t } from '../src/lib/i18n';
import { useTheme, type Theme } from '../src/lib/theme';

/** Chat with the pet (criterion 9), the same conversations as on the web and the PC (ADR 0038). */
export default function ChatScreen() {
  const { session, loading } = useAuth();
  const [pet, setPet] = useState<PetView | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const signedIn = session !== null;

  useEffect(() => {
    if (!signedIn || !api) return;
    let cancelled = false;
    // Without a pet there is no chat (the API answers 404): show the no-pet state.
    api.getPet().then(
      (p) => !cancelled && setPet(p),
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!session || !api) return <Redirect href="/" />;
  if (pet) return <PetChatView key={pet.id} pet={pet} client={api} />;
  if (pet === undefined && !failed) return <ActivityIndicator style={{ flex: 1 }} />;
  return (
    <View style={{ flex: 1, padding: 20 }}>
      <Body>{t(failed ? 'errors.generic' : 'chat.noPet')}</Body>
    </View>
  );
}

interface Shared {
  name: string;
  theme: Theme;
  view: ChatView;
  busy: boolean;
}
const SharedContext = createContext<Shared | null>(null);
function useShared(): Shared {
  const shared = useContext(SharedContext);
  if (!shared) throw new Error('outside of the chat');
  return shared;
}

// ------------------------------------------------------------------ messages

const TOUCH = { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 } as const;
const actionText = (theme: Theme): TextStyle => ({
  color: theme.muted,
  fontSize: 13,
  fontWeight: '600',
});

/** Plain text on purpose: a picture or link in a reply could carry data away (ADR 0038). */
const UserText = ({ text }: { text: string }) => (
  <Text selectable style={{ color: useShared().theme.accentContrast }}>
    {text}
  </Text>
);
const PetText = ({ text }: { text: string }) => (
  <Text selectable style={{ color: useShared().theme.text }}>
    {text}
  </Text>
);

const bubble = (theme: Theme, mine: boolean): StyleProp<ViewStyle> => ({
  maxWidth: '85%',
  borderRadius: 16,
  paddingHorizontal: 12,
  paddingVertical: 8,
  backgroundColor: mine ? theme.accent : theme.surface,
  borderWidth: mine ? 0 : 1,
  borderColor: theme.border,
});

function CopyButton() {
  const { theme } = useShared();
  return (
    <ActionBarPrimitive.Copy
      style={TOUCH}
      copyToClipboard={async (text) => {
        await setStringAsync(text);
      }}
    >
      {({ isCopied }) => (
        <Text style={actionText(theme)}>{t(isCopied ? 'chat.copied' : 'chat.copy')}</Text>
      )}
    </ActionBarPrimitive.Copy>
  );
}

function UserMessage() {
  const { theme, view, busy } = useShared();
  return (
    <MessagePrimitive.Root style={{ alignItems: 'flex-end' }}>
      <View style={bubble(theme, true)}>
        <MessagePrimitive.Parts components={{ Text: UserText }} />
      </View>
      <View style={{ flexDirection: 'row' }}>
        <CopyButton />
        {view.editable && (
          <ActionBarPrimitive.Edit style={TOUCH} disabled={busy}>
            <Text style={actionText(theme)}>{t('chat.edit')}</Text>
          </ActionBarPrimitive.Edit>
        )}
      </View>
    </MessagePrimitive.Root>
  );
}

const inputStyle = (theme: Theme): TextStyle => ({
  borderWidth: 1,
  borderRadius: 12,
  paddingHorizontal: 12,
  paddingVertical: 8,
  maxHeight: 160,
  color: theme.text,
  borderColor: theme.border,
  backgroundColor: theme.surface,
});

const buttonStyle = (theme: Theme, plain: boolean, disabled = false): ViewStyle => ({
  minHeight: 44,
  justifyContent: 'center',
  paddingHorizontal: 16,
  borderRadius: 14,
  borderWidth: 1,
  borderColor: plain ? theme.border : 'transparent',
  backgroundColor: plain ? 'transparent' : theme.accent,
  opacity: disabled ? 0.5 : 1,
});
const buttonText = (theme: Theme, plain: boolean): TextStyle => ({
  color: plain ? theme.text : theme.accentContrast,
  fontWeight: '600',
});

function UserEditComposer() {
  const { theme, busy } = useShared();
  return (
    <ComposerPrimitive.Root style={{ gap: 8 }}>
      <ComposerPrimitive.Input
        autoFocus
        multiline
        submitMode="none"
        accessibilityLabel={t('chat.edit')}
        maxLength={CHAT_MAX_CHARS}
        style={inputStyle(theme)}
      />
      <Text style={{ color: theme.muted, fontSize: 13 }}>{t('chat.editHint')}</Text>
      <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
        <ComposerPrimitive.Cancel style={buttonStyle(theme, true)}>
          <Text style={buttonText(theme, true)}>{t('chat.cancel')}</Text>
        </ComposerPrimitive.Cancel>
        <ComposerPrimitive.Send disabled={busy} style={buttonStyle(theme, false, busy)}>
          <Text style={buttonText(theme, false)}>{t('chat.editSend')}</Text>
        </ComposerPrimitive.Send>
      </View>
    </ComposerPrimitive.Root>
  );
}

function PetMessage() {
  const { theme, view, busy } = useShared();
  const id = useAuiState((s) => s.message.id);
  const kind = kindOf(useAuiState((s) => s.message.metadata.custom));
  return (
    <MessagePrimitive.Root style={{ alignItems: 'flex-start' }}>
      <View style={bubble(theme, false)}>
        {/* Every pet message carries a visible AI marker (plan 25). */}
        <Text style={{ color: theme.muted, fontSize: 12, fontWeight: '600' }}>
          {t('chat.aiMarker')}
          {kind !== 'chat' ? ` · ${t(`chat.kinds.${kind}`)}` : ''}
        </Text>
        <MessagePrimitive.Parts components={{ Text: PetText }} />
      </View>
      <View style={{ flexDirection: 'row' }}>
        <CopyButton />
        {view.regenerable && view.lastReply === id && (
          <ActionBarPrimitive.Reload style={TOUCH} disabled={busy}>
            <Text style={actionText(theme)}>{t('chat.regenerate')}</Text>
          </ActionBarPrimitive.Reload>
        )}
      </View>
    </MessagePrimitive.Root>
  );
}
const MESSAGES = { UserMessage, UserEditComposer, AssistantMessage: PetMessage };

// ------------------------------------------------------------------ conversations

function Conversation() {
  const { theme, busy } = useShared();
  const [asking, setAsking] = useState(false);
  const title = useAuiState((s) => s.threadListItem.title) ?? t('chat.untitled');
  const active = useAuiState((s) => s.threadListItem.id === s.threads.mainThreadId);
  return (
    <ThreadListItemPrimitive.Root
      style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
    >
      <ThreadListItemPrimitive.Trigger style={[TOUCH, { flex: 1, minWidth: 120 }]} disabled={busy}>
        <Text
          numberOfLines={1}
          style={{ color: theme.text, fontSize: 16, fontWeight: active ? '700' : '400' }}
        >
          {title}
        </Text>
      </ThreadListItemPrimitive.Trigger>
      {asking ? (
        <>
          <ThreadListItemPrimitive.Delete
            style={TOUCH}
            disabled={busy}
            accessibilityLabel={`${t('chat.deleteConfirm')} ${t('chat.deleteYes')}`}
          >
            <Text style={{ color: theme.danger, fontWeight: '700' }}>{t('chat.deleteYes')}</Text>
          </ThreadListItemPrimitive.Delete>
          <Text
            accessibilityRole="button"
            style={[actionText(theme), { padding: 12 }]}
            onPress={() => setAsking(false)}
          >
            {t('chat.cancel')}
          </Text>
        </>
      ) : (
        <Text
          accessibilityRole="button"
          accessibilityLabel={t('chat.deleteNamed', { title })}
          style={[actionText(theme), { padding: 12 }]}
          onPress={() => setAsking(true)}
        >
          {t('chat.deleteYes')}
        </Text>
      )}
    </ThreadListItemPrimitive.Root>
  );
}
const renderConversation = () => <Conversation />;

function Conversations({ empty }: { empty: boolean }) {
  const { theme, busy } = useShared();
  const [open, setOpen] = useState(false);
  const active = useAuiState((s) => s.threads.mainThreadId);
  // Choosing one closes the list.
  const [shownFor, setShownFor] = useState(active);
  if (shownFor !== active) {
    setShownFor(active);
    setOpen(false);
  }
  const off = busy || empty;
  return (
    <ThreadListPrimitive.Root
      style={{ padding: 12, gap: 8, borderBottomWidth: 1, borderColor: theme.border }}
    >
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label={t('chat.history')} variant="secondary" onPress={() => setOpen(!open)} />
        <ThreadListPrimitive.New disabled={off} style={buttonStyle(theme, true, off)}>
          <Text style={buttonText(theme, true)}>{t('chat.newChat')}</Text>
        </ThreadListPrimitive.New>
      </View>
      {open && (
        <ThreadListPrimitive.Items renderItem={renderConversation} style={{ maxHeight: 280 }} />
      )}
    </ThreadListPrimitive.Root>
  );
}

// ------------------------------------------------------------------ the input

/** A suggestion stands above the input; a tap takes it over, sending stays the user's step. */
function Composer({ placeholder, suggestion }: { placeholder: string; suggestion: string | null }) {
  const { theme, busy } = useShared();
  const composer = useAui().composer();
  const empty = useAuiState((s) => s.composer.text === '');
  const insets = useSafeAreaInsets();
  const offer = empty ? suggestion : null;
  return (
    <View style={{ padding: 12, paddingBottom: 12 + insets.bottom, gap: 4 }}>
      {offer && (
        <Text
          accessibilityRole="button"
          accessibilityLabel={t('chat.takeSuggestion', { text: offer })}
          style={{ color: theme.accent, fontWeight: '600', paddingVertical: 12 }}
          onPress={() => composer.setText(offer)}
        >
          {offer}
        </Text>
      )}
      <ComposerPrimitive.Root style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <ComposerPrimitive.Input
          multiline
          accessibilityLabel={placeholder}
          placeholder={placeholder}
          placeholderTextColor={theme.muted}
          maxLength={CHAT_MAX_CHARS}
          style={[inputStyle(theme), { flex: 1, minHeight: 44 }]}
        />
        <ComposerPrimitive.Send style={buttonStyle(theme, false, busy)}>
          <Text style={buttonText(theme, false)}>{t('chat.send')}</Text>
        </ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </View>
  );
}

// ------------------------------------------------------------------ the chat

function PetChatView({ pet, client }: { pet: PetView; client: NonNullable<typeof api> }) {
  const theme = useTheme();
  const name = pet.name;
  const [chat, setChat] = useState<ChatState>(INITIAL_CHAT);
  const sync = useRef<ChatSync | null>(null);
  useEffect(() => {
    const running = createChatSync({
      api: client,
      petId: pet.id,
      locale,
      newId: randomUUID,
      realtime: false, // no realtime socket on mobile yet
      onChange: setChat,
      onPcTask: () => undefined, // the phone does not operate the PC
    });
    sync.current = running;
    void running.load();
    return () => {
      running.stop();
      sync.current = null;
    };
  }, [client, pet.id]);

  const { runtime, sending } = usePetChat(
    {
      chat,
      send: async (id, text, replaces) => (await sync.current?.send(id, text, replaces)) ?? false,
      regenerate: async (id) => sync.current?.regenerate(id),
      open: async (id) => sync.current?.open(id),
      remove: async (id) => sync.current?.remove(id),
    },
    randomUUID,
  );
  const headerHeight = useHeaderHeight();
  const view = chatView(chat);
  const busy = chat.busy || sending !== null;
  const empty = chat.messages.length === 0;
  const placeholder = t('chat.placeholder', { name });

  const header = (
    <View style={{ gap: 10 }}>
      <Text style={{ color: theme.muted }} accessibilityRole="text">
        {t('chat.aiDisclosure', { name })}
      </Text>
      {chat.crisis && (
        <Card>
          <Body>{t('chat.crisisTitle')}</Body>
          {chat.crisis.map((r) => (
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
      {!chat.loaded && !chat.error && <ActivityIndicator />}
      {chat.loaded && empty && !sending && <Body muted>{t('chat.empty')}</Body>}
    </View>
  );
  const footer = (
    <View style={{ gap: 10 }}>
      {sending && (
        <View style={[bubble(theme, true), { alignSelf: 'flex-end', opacity: 0.6 }]}>
          <Text style={{ color: theme.accentContrast }}>{sending}</Text>
        </View>
      )}
      {chat.pending && (
        <>
          <Body muted>
            {t('chat.thinking', { name })} {chat.viaDesktop ? t('chat.viaDesktop') : ''}
          </Body>
          {chat.pendingTasks.length > 0 && (
            <Button
              label={t('chat.stop')}
              variant="secondary"
              disabled={busy}
              onPress={() => void sync.current?.stopReply()}
            />
          )}
        </>
      )}
      {view.unanswered && !sending && (
        <>
          <Body muted>{t('chat.noReply', { name })}</Body>
          {view.regenerable && (
            <Button
              label={t('chat.tryAgain')}
              variant="secondary"
              disabled={busy}
              onPress={() => void sync.current?.regenerate(view.regenerable!)}
            />
          )}
        </>
      )}
      {chat.error && <Body>{t(chat.error as MessageKey)}</Body>}
    </View>
  );

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SharedContext.Provider value={{ name, theme, view, busy }}>
        <KeyboardAvoidingView
          style={{ flex: 1, backgroundColor: theme.bg }}
          // Android draws below the keyboard too (edge to edge). Without the height of the
          // title bar the input would stay that much below the keyboard.
          behavior="padding"
          keyboardVerticalOffset={headerHeight}
        >
          <Conversations empty={chat.loaded && empty} />
          <ThreadPrimitive.Root style={{ flex: 1 }}>
            <ThreadPrimitive.MessagesFlatList
              components={MESSAGES}
              contentContainerStyle={{ padding: 16, gap: 10 }}
              keyboardShouldPersistTaps="handled"
              ListHeaderComponent={header}
              ListFooterComponent={footer}
            />
          </ThreadPrimitive.Root>
          {chat.consented === false ? (
            <View style={{ padding: 16 }}>
              <Card>
                <Body>{t('chat.consentTitle')}</Body>
                <Body muted>{t('chat.consentText', { name })}</Body>
                <Button
                  label={t('chat.consentAccept')}
                  disabled={busy}
                  onPress={() => void sync.current?.consent()}
                />
              </Card>
            </View>
          ) : (
            <Composer placeholder={placeholder} suggestion={sending ? null : view.suggestion} />
          )}
        </KeyboardAvoidingView>
      </SharedContext.Provider>
    </AssistantRuntimeProvider>
  );
}
