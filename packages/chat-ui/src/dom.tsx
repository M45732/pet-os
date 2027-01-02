'use client';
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
} from '@assistant-ui/react';
import type { MessageKey, Translator } from '@pet-agent/i18n';
import { CHAT_MAX_CHARS } from '@pet-agent/protocol';
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { kindOf, usePetChat, type PetChatHost } from './index';
import { chatView, type ChatView } from './view';

export interface PetChatProps {
  host: PetChatHost & { stopReply(): Promise<void>; consent(): Promise<void> };
  t: Translator;
  petName: string;
  /** The input also takes tasks for a PC (ADR 0036). */
  pc: boolean;
  /** Said next to "thinks …": who writes the reply. */
  pendingHint?: string | null;
  /** PC tasks, oldest first; each stands after a message (null = before the first one). */
  inline?: readonly { key: string; after: string | null; node: ReactNode }[];
  /** At the end of the conversation. */
  footer?: ReactNode;
  /** A problem outside the chat; the chat's own ones are shown anyway. */
  error?: string | null;
  /** Reading replies out (ADR 0040); missing where nothing can speak. */
  speech?: {
    /** The message that is being read. */
    reading: string | null;
    read(messageId: string): void;
    stop(): void;
    auto: boolean;
    setAuto(on: boolean): void;
  };
  /** Addresses in crisis help can be opened here. */
  links?: boolean;
}

interface Shared extends Pick<PetChatProps, 't' | 'petName' | 'inline' | 'speech'> {
  view: ChatView;
  busy: boolean;
}
const SharedContext = createContext<Shared | null>(null);
function useShared(): Shared {
  const shared = useContext(SharedContext);
  if (!shared) throw new Error('outside of PetChat');
  return shared;
}

// ------------------------------------------------------------------ icons

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" className="chat-icon">
    <path d={d} />
  </svg>
);
const COPY = 'M9 9h11v11H9zM5 15H4V4h11v1';
const DONE = 'M5 13l4 4L19 7';
const EDIT = 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4';
const AGAIN = 'M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7';
const SOUND = 'M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12';
const STOP = 'M7 7h10v10H7z';
const TRASH = 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3';

// ------------------------------------------------------------------ messages

/** Plain text on purpose: a picture or link in a reply could carry data away (ADR 0038). */
const PARTS = { Text: ({ text }: { text: string }) => <span>{text}</span> };

function CopyButton() {
  const { t } = useShared();
  const copied = useAuiState((s) => s.message.isCopied);
  const label = t(copied ? 'chat.copied' : 'chat.copy');
  return (
    <ActionBarPrimitive.Copy className="chat-action" title={label} aria-label={label}>
      <Icon d={copied ? DONE : COPY} />
    </ActionBarPrimitive.Copy>
  );
}

function ReadButton() {
  const { t, speech } = useShared();
  const id = useAuiState((s) => s.message.id);
  if (!speech) return null;
  const reading = speech.reading === id;
  const label = t(reading ? 'chat.readStop' : 'chat.read');
  return (
    <button
      type="button"
      className="chat-action"
      title={label}
      aria-label={label}
      onClick={() => (reading ? speech.stop() : speech.read(id))}
    >
      <Icon d={reading ? STOP : SOUND} />
    </button>
  );
}

/** The input with a suggestion in place of the hint: Tab, space or a tap takes it over. */
function Composer({ placeholder, suggestion }: { placeholder: string; suggestion: string | null }) {
  const { t } = useShared();
  const composer = useAui().composer();
  const empty = useAuiState((s) => s.composer.text === '');
  const input = useRef<HTMLTextAreaElement>(null);
  const offer = empty ? suggestion : null;
  /** Only into the input: sending stays the user's own step. */
  const take = () => {
    if (!offer) return;
    composer.setText(offer);
    input.current?.focus();
  };
  return (
    <ComposerPrimitive.Root className="chat-form">
      <div className="chat-field">
        <ComposerPrimitive.Input
          ref={input}
          className="chat-input"
          aria-label={placeholder}
          aria-description={offer ? t('chat.suggestion', { text: offer }) : undefined}
          placeholder={offer ?? placeholder}
          maxLength={CHAT_MAX_CHARS}
          maxRows={8}
          onKeyDown={(e) => {
            const plain = !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
            if (!offer || !plain || e.nativeEvent.isComposing) return;
            if (e.key !== 'Tab' && e.key !== ' ') return;
            e.preventDefault();
            take();
          }}
        />
        {offer && (
          <button
            type="button"
            className="chat-take"
            tabIndex={-1}
            aria-label={t('chat.takeSuggestion', { text: offer })}
            onClick={take}
          >
            <kbd>Tab</kbd>
            <span>{t('chat.take')}</span>
          </button>
        )}
      </div>
      <ComposerPrimitive.Send className="chat-btn">{t('chat.send')}</ComposerPrimitive.Send>
    </ComposerPrimitive.Root>
  );
}

function Inline() {
  return <InlineAfter id={useAuiState((s) => s.message.id)} />;
}

function InlineAfter({ id }: { id: string | null }) {
  const { inline = [] } = useShared();
  return inline
    .filter((i) => i.after === id)
    .map(({ key, node }) => <Fragment key={key}>{node}</Fragment>);
}

function UserMessage() {
  const { t, view, busy } = useShared();
  return (
    <>
      <MessagePrimitive.Root className="chat-row chat-row-user">
        <div className="chat-message chat-user">
          <MessagePrimitive.Parts components={PARTS} />
        </div>
        <ActionBarPrimitive.Root className="chat-actions">
          <CopyButton />
          {view.editable && (
            <ActionBarPrimitive.Edit
              className="chat-action"
              disabled={busy}
              title={t('chat.edit')}
              aria-label={t('chat.edit')}
            >
              <Icon d={EDIT} />
            </ActionBarPrimitive.Edit>
          )}
        </ActionBarPrimitive.Root>
      </MessagePrimitive.Root>
      <Inline />
    </>
  );
}

function UserEditComposer() {
  const { t, busy } = useShared();
  return (
    <>
      <ComposerPrimitive.Root className="chat-edit">
        <ComposerPrimitive.Input
          className="chat-input"
          autoFocus
          aria-label={t('chat.edit')}
          maxLength={CHAT_MAX_CHARS}
          maxRows={8}
        />
        <p className="chat-note">{t('chat.editHint')}</p>
        <div className="chat-buttons">
          <ComposerPrimitive.Cancel className="chat-btn chat-btn-plain">
            {t('chat.cancel')}
          </ComposerPrimitive.Cancel>
          <ComposerPrimitive.Send className="chat-btn" disabled={busy}>
            {t('chat.editSend')}
          </ComposerPrimitive.Send>
        </div>
      </ComposerPrimitive.Root>
      <Inline />
    </>
  );
}

function PetMessage() {
  const { t, petName, view, busy } = useShared();
  const id = useAuiState((s) => s.message.id);
  const kind = kindOf(useAuiState((s) => s.message.metadata.custom));
  return (
    <>
      <MessagePrimitive.Root className="chat-row chat-row-pet">
        <div className="chat-message chat-pet">
          <span className="chat-marker" title={t('chat.aiDisclosure', { name: petName })}>
            {t('chat.aiMarker')}
            {kind !== 'chat' && ` · ${t(`chat.kinds.${kind}`)}`}
          </span>
          <MessagePrimitive.Parts components={PARTS} />
        </div>
        <ActionBarPrimitive.Root className="chat-actions">
          <CopyButton />
          <ReadButton />
          {view.regenerable && view.lastReply === id && (
            <ActionBarPrimitive.Reload
              className="chat-action"
              disabled={busy}
              title={t('chat.regenerate')}
              aria-label={t('chat.regenerate')}
            >
              <Icon d={AGAIN} />
            </ActionBarPrimitive.Reload>
          )}
        </ActionBarPrimitive.Root>
      </MessagePrimitive.Root>
      <Inline />
    </>
  );
}

const MESSAGES = { UserMessage, UserEditComposer, AssistantMessage: PetMessage };

// ------------------------------------------------------------------ conversations

function Conversation() {
  const { t, busy } = useShared();
  const [asking, setAsking] = useState(false);
  const title = useAuiState((s) => s.threadListItem.title) ?? t('chat.untitled');
  return (
    <ThreadListItemPrimitive.Root className="chat-thread">
      <ThreadListItemPrimitive.Trigger className="chat-thread-open" disabled={busy}>
        {title}
      </ThreadListItemPrimitive.Trigger>
      {asking ? (
        <span className="chat-buttons" role="group" aria-label={t('chat.deleteConfirm')}>
          <span className="chat-note">{t('chat.deleteConfirm')}</span>
          <ThreadListItemPrimitive.Delete className="chat-btn chat-btn-danger" disabled={busy}>
            {t('chat.deleteYes')}
          </ThreadListItemPrimitive.Delete>
          <button
            type="button"
            autoFocus
            className="chat-btn chat-btn-plain"
            onClick={() => setAsking(false)}
          >
            {t('chat.cancel')}
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="chat-action"
          title={t('chat.delete')}
          aria-label={t('chat.deleteNamed', { title })}
          onClick={() => setAsking(true)}
        >
          <Icon d={TRASH} />
        </button>
      )}
    </ThreadListItemPrimitive.Root>
  );
}
const THREADS = { ThreadListItem: Conversation };

function Conversations({ empty }: { empty: boolean }) {
  const { t, busy } = useShared();
  const [open, setOpen] = useState(false);
  const active = useAuiState((s) => s.threads.mainThreadId);
  // Choosing one closes the list.
  const [shownFor, setShownFor] = useState(active);
  if (shownFor !== active) {
    setShownFor(active);
    setOpen(false);
  }
  return (
    <ThreadListPrimitive.Root className="chat-threads">
      <div className="chat-buttons">
        <button
          type="button"
          className="chat-btn chat-btn-plain"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {t('chat.history')}
        </button>
        <ThreadListPrimitive.New className="chat-btn chat-btn-plain" disabled={busy || empty}>
          {t('chat.newChat')}
        </ThreadListPrimitive.New>
      </div>
      {open && (
        <div className="chat-thread-list">
          <ThreadListPrimitive.Items components={THREADS} />
        </div>
      )}
    </ThreadListPrimitive.Root>
  );
}

// ------------------------------------------------------------------ the chat

/**
 * The conversation with the pet on the web and in the desktop panel: the same
 * messages on every device, and one input for messages and PC tasks (ADR 0036, 0038).
 */
export function PetChat({
  host,
  t,
  petName,
  pc,
  pendingHint,
  inline,
  footer,
  error,
  speech,
  links = false,
}: PetChatProps) {
  const { chat } = host;
  const { runtime, sending } = usePetChat(host, () => crypto.randomUUID());
  const viewport = useRef<HTMLDivElement>(null);
  const view = chatView(chat);
  const busy = (chat?.busy ?? false) || sending !== null;
  const name = { name: petName };

  // assistant-ui follows the end while the user is there; an own message always leads there.
  const last = chat?.messages.at(-1);
  const mine = last?.role === 'user' ? last.id : null;
  useEffect(() => {
    if (sending || mine) viewport.current?.scrollTo({ top: viewport.current.scrollHeight });
  }, [sending, mine]);

  const canChat = chat !== null && chat.consented !== false;
  const placeholder = !canChat
    ? t('desktop.pc.inputLabel')
    : t(pc ? 'chat.placeholderPc' : 'chat.placeholder', name);
  const label = t(chat ? 'chat.title' : 'desktop.pc.inputLabel', name);
  const problem = error ?? (chat?.error ? t(chat.error as MessageKey) : null);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SharedContext.Provider value={{ t, petName, inline, speech, view, busy }}>
        <ThreadPrimitive.Root className="chat">
          {chat && (
            <>
              <Conversations empty={chat.loaded && !last} />
              <p className="chat-note" role="note">
                {t('chat.aiDisclosure', name)}
              </p>
              {speech && (
                <label className="chat-note chat-auto">
                  <input
                    type="checkbox"
                    checked={speech.auto}
                    onChange={(e) => speech.setAuto(e.target.checked)}
                  />
                  {t('chat.readAuto')}
                </label>
              )}
            </>
          )}
          {chat?.crisis && (
            <div className="chat-box chat-crisis">
              <strong>{t('chat.crisisTitle')}</strong>
              <ul>
                {chat.crisis.map((r) => (
                  <li key={r.name}>
                    <strong>{r.name}</strong>: {r.contact}
                    {r.note && ` (${r.note})`}{' '}
                    {r.url &&
                      (links ? (
                        <a href={r.url} target="_blank" rel="noreferrer">
                          {r.url.replace(/^https:\/\//, '')}
                        </a>
                      ) : (
                        <code>{r.url}</code>
                      ))}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <ThreadPrimitive.Viewport
            ref={viewport}
            className="chat-list"
            role="log"
            aria-label={label}
            tabIndex={0}
          >
            {chat && !chat.loaded && !chat.error && (
              <p className="chat-note">{t('desktop.loading')}</p>
            )}
            {chat?.loaded && !last && !inline?.length && !sending && (
              <p className="chat-note">{t('chat.empty')}</p>
            )}
            <InlineAfter id={null} />
            <ThreadPrimitive.Messages components={MESSAGES} />
            {sending && (
              <div className="chat-row chat-row-user chat-sending">
                <div className="chat-message chat-user">{sending}</div>
              </div>
            )}
            {chat?.pending && (
              <div className="chat-pending">
                <p className="chat-note">
                  {t('chat.thinking', name)} {pendingHint}
                </p>
                {chat.pendingTasks.length > 0 && (
                  <button
                    type="button"
                    className="chat-btn chat-btn-plain"
                    disabled={busy}
                    onClick={() => void host.stopReply()}
                  >
                    {t('chat.stop')}
                  </button>
                )}
              </div>
            )}
            {view.unanswered && !sending && (
              <div className="chat-pending">
                <p className="chat-note">{t('chat.noReply', name)}</p>
                {view.regenerable && (
                  <button
                    type="button"
                    className="chat-btn chat-btn-plain"
                    disabled={busy}
                    onClick={() => void host.regenerate(view.regenerable!)}
                  >
                    {t('chat.tryAgain')}
                  </button>
                )}
              </div>
            )}
            {footer}
          </ThreadPrimitive.Viewport>

          {chat?.consented === false && (
            <div className="chat-box">
              <strong>{t('chat.consentTitle')}</strong>
              <p>{t('chat.consentText', name)}</p>
              <button
                type="button"
                className="chat-btn"
                disabled={busy}
                onClick={() => void host.consent()}
              >
                {t('chat.consentAccept')}
              </button>
            </div>
          )}
          {(canChat || pc) && (
            <Composer
              placeholder={placeholder}
              // A PC task after the reply: the suggestion is about something older.
              suggestion={
                sending || inline?.some((i) => i.after === last?.id) ? null : view.suggestion
              }
            />
          )}
          {problem && (
            <p role="alert" className="chat-alert">
              {problem}
            </p>
          )}
        </ThreadPrimitive.Root>
      </SharedContext.Provider>
    </AssistantRuntimeProvider>
  );
}
