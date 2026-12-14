'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Button, Card, Input } from '@/components/ui';

interface Props {
  locale: AppLocale;
  minimumAge: number;
  initial: { displayName: string; birthYear: number | null; locale: AppLocale };
}

export function AccountForms({ locale, minimumAge, initial }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  // Same-origin requests carry the session cookie; no bearer token needed.
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const router = useRouter();
  const [displayName, setDisplayName] = useState(initial.displayName);
  const [birthYear, setBirthYear] = useState(initial.birthYear?.toString() ?? '');
  const [profileLocale, setProfileLocale] = useState<AppLocale>(initial.locale);
  const [status, setStatus] = useState<string | null>(null);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  // Reuse the key while the same edit is retried; a new edit gets a new key.
  const pendingKey = useRef<string | null>(null);

  function errorText(e: unknown) {
    if (e instanceof ApiClientError) {
      if (e.code === 'unauthorized') return t('errors.unauthorized');
      if (e.code === 'forbidden') return t('errors.tooYoung', { age: minimumAge });
      if (e.code === 'rate_limited') return t('errors.rateLimited');
    }
    return t('errors.generic');
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    pendingKey.current ??= crypto.randomUUID();
    try {
      await api.updateProfile(
        {
          displayName: displayName.trim() || undefined,
          locale: profileLocale,
          birthYear: birthYear ? Number(birthYear) : undefined,
        },
        pendingKey.current,
      );
      pendingKey.current = null;
      setStatus(t('account.saved'));
      router.refresh();
    } catch (err) {
      if (!(err instanceof ApiClientError && err.code === 'network')) pendingKey.current = null;
      setStatus(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function exportData() {
    setBusy(true);
    try {
      const data = await api.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `pet-agent-export-${data.exportedAt.slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      setStatus(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    setBusy(true);
    try {
      await api.deleteAccount();
      router.replace('/');
      router.refresh();
    } catch (err) {
      setStatus(errorText(err));
      setBusy(false);
    }
  }

  return (
    <>
      <Card>
        <h2 className="mb-4 text-xl font-semibold">{t('account.profile')}</h2>
        <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-sm">{t('account.displayName')}</span>
            <Input
              value={displayName}
              maxLength={50}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm">{t('account.locale')}</span>
            <select
              className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
              value={profileLocale}
              onChange={(e) => setProfileLocale(e.target.value as AppLocale)}
            >
              <option value="de">Deutsch</option>
              <option value="en">English</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm">{t('account.birthYear')}</span>
            <Input
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              value={birthYear}
              onChange={(e) => setBirthYear(e.target.value)}
            />
            <span className="text-xs text-[var(--color-muted)]">
              {t('account.birthYearHint', { age: minimumAge })}
            </span>
          </label>
          <div className="flex items-end">
            <Button type="submit" disabled={busy}>
              {t('account.save')}
            </Button>
          </div>
        </form>
        {status && (
          <p role="status" className="mt-3 text-sm">
            {status}
          </p>
        )}
      </Card>

      <Card>
        <h2 className="mb-2 text-xl font-semibold">{t('account.exportTitle')}</h2>
        <p className="mb-4 text-[var(--color-muted)]">{t('account.exportBody')}</p>
        <Button variant="secondary" onClick={exportData} disabled={busy}>
          {t('account.exportButton')}
        </Button>
      </Card>

      <Card className="border-[var(--color-danger)]">
        <h2 className="mb-2 text-xl font-semibold">{t('account.deleteTitle')}</h2>
        <p className="mb-4 text-[var(--color-muted)]">
          {t('account.deleteBody', { word: 'DELETE' })}
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="DELETE" />
          <Button variant="danger" disabled={busy || confirm !== 'DELETE'} onClick={deleteAccount}>
            {t('account.deleteButton')}
          </Button>
        </div>
      </Card>
    </>
  );
}
