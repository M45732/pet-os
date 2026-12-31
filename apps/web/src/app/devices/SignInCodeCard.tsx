'use client';
import { ApiClientError, type ApiClient } from '@pet-agent/api-client';
import type { createTranslator, AppLocale, MessageKey } from '@pet-agent/i18n';
import type { SignInCodeResponse } from '@pet-agent/protocol';
import { useEffect, useState } from 'react';
import { Button, Card } from '@/components/ui';

/** Shows a one-time code to sign in the desktop or mobile app (ADR 0030). */
export function SignInCodeCard({
  api,
  t,
  locale,
}: {
  api: ApiClient;
  t: ReturnType<typeof createTranslator>;
  locale: AppLocale;
}) {
  const [issued, setIssued] = useState<SignInCodeResponse | null>(null);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  // Do not leave an expired secret on the screen.
  useEffect(() => {
    if (!issued) return;
    const left = new Date(issued.expiresAt).getTime() - Date.now();
    const id = setTimeout(() => setIssued(null), Math.max(0, left));
    return () => clearTimeout(id);
  }, [issued]);

  async function create() {
    setBusy(true);
    setFailed(null);
    setIssued(null);
    try {
      setIssued(await api.createSignInCode());
    } catch (err) {
      const code = err instanceof ApiClientError ? err.code : null;
      setFailed(
        code === 'forbidden'
          ? 'devices.signInNeedsLink'
          : code === 'rate_limited'
            ? 'errors.rateLimited'
            : 'errors.generic',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{t('devices.signInTitle')}</h2>
      <p className="text-sm text-[var(--color-muted)]">{t('devices.signInIntro')}</p>
      {issued && (
        <div role="status" className="flex flex-col gap-1">
          <p className="font-mono text-3xl tracking-widest">{issued.code}</p>
          <p className="text-sm">
            {t('devices.signInCode', {
              email: issued.email,
              time: new Date(issued.expiresAt).toLocaleTimeString(locale, {
                hour: '2-digit',
                minute: '2-digit',
              }),
            })}
          </p>
          <p className="text-sm font-medium">{t('devices.signInWarning')}</p>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-sm text-[var(--color-danger)]">
          {t(failed)}
        </p>
      )}
      <div>
        <Button variant="secondary" disabled={busy} onClick={() => void create()}>
          {t('devices.signInCreate')}
        </Button>
      </div>
    </Card>
  );
}
