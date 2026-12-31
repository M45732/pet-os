'use client';
import type { Translator } from '@pet-agent/i18n';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type FormEvent } from 'react';
import { z } from 'zod';
import { Button, Card, Input } from '@/components/ui';
import { useInstalled, usePhonePlatform } from '@/lib/pwa/install';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

const EmailSchema = z.email();

export function LoginForm({
  locale,
  url,
  anonKey,
}: {
  locale: AppLocale;
  url: string;
  anonKey: string;
}) {
  const t: Translator = useMemo(() => createTranslator(locale), [locale]);
  const supabase = useMemo(() => createSupabaseBrowserClient(url, anonKey), [url, anonKey]);
  const router = useRouter();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // False when the user already has a code, e.g. from the Devices page (ADR 0030).
  const [mailed, setMailed] = useState(false);
  // An iPhone opens the e-mail's link in Safari, whose session the installed app
  // does not share: there the code is the way in (ADR 0032).
  const platform = usePhonePlatform();
  const codeOnly = useInstalled() && platform === 'ios';

  function haveCode() {
    setError(null);
    if (!EmailSchema.safeParse(email).success) return setError(t('auth.invalidEmail'));
    // No request here: a new e-mail would make the code invalid.
    setMailed(false);
    setStep('code');
  }

  async function sendCode(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!EmailSchema.safeParse(email).success) return setError(t('auth.invalidEmail'));
    setBusy(true);
    const { error: err } = await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
        data: { locale },
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    setBusy(false);
    if (err) return setError(err.status === 429 ? t('errors.rateLimited') : t('errors.generic'));
    setMailed(true);
    setStep('code');
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { error: err } = await supabase.auth.verifyOtp({
      email,
      token: code.trim(),
      type: 'email',
    });
    setBusy(false);
    if (err) return setError(t('auth.invalidCode'));
    router.replace('/pet');
    router.refresh();
  }

  return (
    <Card className="mx-auto mt-12 max-w-md">
      <h1 className="mb-4 text-2xl font-semibold">{t('auth.title')}</h1>
      {step === 'email' ? (
        <form
          onSubmit={(e) => {
            if (!codeOnly) return void sendCode(e);
            e.preventDefault();
            haveCode();
          }}
          className="flex flex-col gap-3"
        >
          <label className="flex flex-col gap-1">
            <span className="text-sm">{t('auth.emailLabel')}</span>
            <Input
              type="email"
              autoComplete="email"
              required
              value={email}
              placeholder={t('auth.emailPlaceholder')}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {codeOnly ? (
            <>
              <p className="text-sm text-[var(--color-muted)]">{t('install.signIn')}</p>
              <Button type="submit">{t('auth.haveCode')}</Button>
            </>
          ) : (
            <>
              <Button type="submit" disabled={busy}>
                {t('auth.sendMail')}
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={haveCode}>
                {t('auth.haveCode')}
              </Button>
              <p className="text-sm text-[var(--color-muted)]">{t('auth.haveCodeHint')}</p>
            </>
          )}
        </form>
      ) : (
        <form onSubmit={verify} className="flex flex-col gap-3">
          <p className="text-sm text-[var(--color-muted)]">
            {mailed ? t('auth.mailSent', { email }) : t('auth.enterCode', { email })}
          </p>
          <label className="flex flex-col gap-1">
            <span className="text-sm">{t('auth.codeLabel')}</span>
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={busy}>
            {t('auth.verify')}
          </Button>
          <Button type="button" variant="secondary" onClick={() => setStep('email')}>
            {t('auth.changeEmail')}
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </Card>
  );
}
