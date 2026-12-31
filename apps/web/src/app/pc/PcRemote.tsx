'use client';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import { PC_TEXT_MAX } from '@pet-agent/protocol';
import Link from 'next/link';
import { useMemo, useState, type FormEvent } from 'react';
import { Button, Card, Input } from '@/components/ui';
import { usePetChannel } from '@/lib/pet/channel';
import { CommandHead, PcNow, Steps } from './PcCommand';
import { usePc } from './usePc';

interface Props {
  locale: AppLocale;
  petId: string | null;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

/**
 * The user's Windows PC (ADR 0031): which one, whether it is ready, and what it
 * did. New tasks are written in the chat (ADR 0036).
 */
export function PcRemote({ locale, petId, supabaseUrl, supabaseAnonKey }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const pc = usePc();
  usePetChannel(petId, supabaseUrl, supabaseAnonKey, (event) => {
    if (event === null || event === 'pc.command.changed') void pc.loadCommands();
  });

  const [text, setText] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const wish = text.trim();
    if (wish && !pc.busy && !pc.current && (await pc.run(wish))) setText('');
  }

  const { pc: selected, readiness } = pc;
  if (!pc.pcs) {
    return <p className="text-[var(--color-muted)]">{pc.error ? t(pc.error) : '…'}</p>;
  }
  if (!selected || !readiness) {
    return (
      <Card>
        <p>{t('pcRemote.none')}</p>
      </Card>
    );
  }
  const recent = pc.current ? pc.commands.slice(1) : pc.commands;

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-4">
        {pc.pcs.length > 1 && (
          <label className="flex flex-col gap-1 text-sm">
            {t('pcRemote.pc')}
            <select
              className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
              value={selected.id}
              onChange={(e) => pc.choose(e.target.value)}
            >
              {pc.pcs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p role="status">
          <span aria-hidden>{readiness === 'ready' ? '🟢 ' : '⚪ '}</span>
          {t(`pcRemote.${readiness}`, { name: selected.name })}
        </p>
        {petId ? (
          <>
            <p className="text-sm text-[var(--color-muted)]">{t('pcRemote.inChat')}</p>
            <Link
              href="/chat"
              className="self-start rounded-full bg-[var(--color-accent)] px-4 py-2 font-medium text-[var(--color-accent-contrast)]"
            >
              {t('pcRemote.openChat')}
            </Link>
          </>
        ) : (
          // Without a pet there is no chat, but the PC can still be used.
          readiness === 'ready' && (
            <form onSubmit={(e) => void submit(e)} className="flex gap-2">
              <Input
                value={text}
                maxLength={PC_TEXT_MAX}
                aria-label={t('desktop.pc.inputLabel')}
                placeholder={t('desktop.pc.inputLabel')}
                onChange={(e) => setText(e.target.value)}
              />
              <Button disabled={pc.busy || pc.current !== null || !text.trim()}>
                {t('chat.send')}
              </Button>
            </form>
          )
        )}
        <p className="text-sm text-[var(--color-muted)]">{t('pcRemote.hint')}</p>
        {pc.error && <p role="alert">{t(pc.error)}</p>}
      </Card>

      <PcNow pc={pc} t={t} />

      {recent.length > 0 && (
        <Card className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">{t('pcRemote.recent')}</h2>
          <ul className="flex flex-col gap-4">
            {recent.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-2 border-t border-[var(--color-border)] pt-3"
              >
                <CommandHead command={c} t={t} />
                <Steps steps={c.steps} t={t} />
                {pc.readiness === 'ready' && !pc.current && (
                  <button
                    type="button"
                    className="self-start text-sm underline"
                    disabled={pc.busy}
                    onClick={() => void pc.run(c.text)}
                  >
                    {t('pcRemote.again')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
