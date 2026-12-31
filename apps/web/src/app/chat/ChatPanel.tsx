'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import type { ChatMessageView, CrisisResource } from '@pet-agent/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card } from '@/components/ui';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

interface Props {
  locale: AppLocale;
  petId: string;
  petName: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

const REQUIRED_CONSENTS = ['ai_processing', 'third_country_transfer'] as const;
const POLL_MS = 2500;

/** Chat with the pet (criterion 9). Every pet message carries an AI marker (plan 25). */
export function ChatPanel({ locale, petId, petName, supabaseUrl, supabaseAnonKey }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [pending, setPending] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [crisis, setCrisis] = useState<CrisisResource[] | null>(null);
  const [consented, setConsented] = useState<boolean | null>(null);
  const [viaDesktop, setViaDesktop] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  // Bumped by every send: history responses requested before it are stale.
  const generation = useRef(0);

  const load = useCallback(async () => {
    try {
      const g = generation.current;
      const res = await api.getChat(locale);
      if (g !== generation.current) return;
      setMessages(res.messages);
      setPending(res.pending);
      if (res.crisisResources) setCrisis(res.crisisResources);
    } catch {
      setError(t('errors.generic'));
    }
  }, [api, t, locale]);

  useEffect(() => {
    let cancelled = false;
    const g = generation.current;
    Promise.all([api.getChat(locale), api.getAiSettings()])
      .then(([chat, settings]) => {
        if (cancelled) return;
        if (g === generation.current) {
          setMessages(chat.messages);
          setPending(chat.pending);
          if (chat.crisisResources) setCrisis(chat.crisisResources);
        }
        setViaDesktop(settings.providerMode === 'desktop');
        setConsented(REQUIRED_CONSENTS.every((c) => settings.aiConsents.includes(c)));
      })
      .catch(() => !cancelled && setError(t('errors.generic')));
    return () => {
      cancelled = true;
    };
  }, [api, t, locale]);

  // Realtime hint for new pet messages; polling as a fallback while a reply is pending.
  useEffect(() => {
    const supabase = createSupabaseBrowserClient(supabaseUrl, supabaseAnonKey);
    let cancelled = false;
    const channel = supabase.channel(`pet:${petId}`, { config: { private: true } });
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        // The hint carries no content; any chat event means: refetch.
        .on('broadcast', { event: 'chat.message.created' }, () => void load())
        // (Re)connected: fetch what other devices wrote while the channel was down.
        .subscribe((s) => {
          if (s === 'SUBSCRIBED') void load();
        });
    });
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [petId, supabaseUrl, supabaseAnonKey, load]);

  useEffect(() => {
    if (!pending) return;
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [pending, load]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, pending]);

  async function accept() {
    setBusy(true);
    try {
      await api.updateAiSettings({ aiConsents: [...REQUIRED_CONSENTS] });
      setConsented(true);
    } catch {
      setError(t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      generation.current++;
      const res = await api.sendChat({ petId, text: value, locale });
      generation.current++;
      setText('');
      // A realtime hint may have fetched the new message before this answer arrived.
      setMessages((m) => {
        const known = new Set(m.map((x) => x.id));
        const added = [res.message, ...(res.reply ? [res.reply] : [])];
        return [...m, ...added.filter((x) => !known.has(x.id))];
      });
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

  const last = messages.at(-1);
  const unanswered = !pending && last?.role === 'user';

  return (
    <div className="flex flex-col gap-4">
      <p
        className="rounded-xl bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-muted)]"
        role="note"
      >
        {t('chat.aiDisclosure', { name: petName })}
      </p>

      {crisis && (
        <Card className="border-[var(--color-danger)]">
          <h2 className="mb-2 font-semibold">{t('chat.crisisTitle')}</h2>
          <ul className="flex flex-col gap-1">
            {crisis.map((r) => (
              <li key={r.name}>
                <strong>{r.name}</strong>: {r.contact}
                {r.note ? ` (${r.note})` : ''}
                {r.url && (
                  <>
                    {' '}
                    <a className="underline" href={r.url} target="_blank" rel="noreferrer">
                      {r.url.replace(/^https:\/\//, '')}
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="flex max-h-[60vh] min-h-64 flex-col gap-3 overflow-y-auto">
        {messages.length === 0 && <p className="text-[var(--color-muted)]">{t('chat.empty')}</p>}
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[80%] rounded-2xl px-3 py-2 ${
                m.role === 'user'
                  ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]'
                  : 'border border-[var(--color-border)] bg-[var(--color-bg)]'
              }`}
            >
              {m.role === 'pet' && (
                <span
                  className="mr-2 rounded bg-[var(--color-border)] px-1 text-xs font-semibold"
                  title={t('chat.aiDisclosure', { name: petName })}
                >
                  {t('chat.aiMarker')}
                  {m.kind !== 'chat' ? ` · ${t(`chat.kinds.${m.kind}` as const)}` : ''}
                </span>
              )}
              <span className="whitespace-pre-wrap">{m.content}</span>
            </div>
          </div>
        ))}
        {pending && (
          <p className="text-sm text-[var(--color-muted)]">
            {t('chat.thinking', { name: petName })} {viaDesktop && t('chat.viaDesktop')}
          </p>
        )}
        {unanswered && messages.length > 0 && (
          <p className="text-sm text-[var(--color-muted)]">
            {t('chat.noReply', { name: petName })}
          </p>
        )}
        <div ref={endRef} />
      </Card>

      {consented === false ? (
        <Card>
          <h2 className="mb-2 font-semibold">{t('chat.consentTitle')}</h2>
          <p className="mb-4 text-sm">{t('chat.consentText', { name: petName })}</p>
          <Button onClick={() => void accept()} disabled={busy}>
            {t('chat.consentAccept')}
          </Button>
        </Card>
      ) : (
        <form className="flex gap-2" onSubmit={(e) => void send(e)}>
          <label className="sr-only" htmlFor="chat-input">
            {t('chat.placeholder', { name: petName })}
          </label>
          <input
            id="chat-input"
            className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
            value={text}
            maxLength={2000}
            placeholder={t('chat.placeholder', { name: petName })}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" disabled={busy || text.trim() === ''}>
            {t('chat.send')}
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}
