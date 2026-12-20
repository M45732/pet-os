import { ApiClientError } from '@pet-agent/api-client';
import type { MessageKey } from '@pet-agent/i18n';
import { MINIMUM_AGE, type BillingOverview, type Locale } from '@pet-agent/protocol';
import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { Redirect, router } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView } from 'react-native';
import { Body, Button, Card, Field, Title } from '../src/components';
import { api } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { t } from '../src/lib/i18n';
import { supabase } from '../src/lib/supabase';
import { useTheme } from '../src/lib/theme';

function errorText(e: unknown) {
  if (e instanceof ApiClientError) {
    if (e.code === 'unauthorized') return t('errors.unauthorized');
    if (e.code === 'forbidden') return t('errors.tooYoung', { age: MINIMUM_AGE });
    if (e.code === 'rate_limited') return t('errors.rateLimited');
  }
  return t('errors.generic');
}

export default function Account() {
  const theme = useTheme();
  const { session, loading } = useAuth();
  const [email, setEmail] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [profileLocale, setProfileLocale] = useState<Locale>('en');
  const [confirm, setConfirm] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingKey = useRef<string | null>(null);
  // Saving is only allowed after the profile was read successfully, so the
  // empty defaults can never overwrite stored values (Codex review on PR #2).
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Phase 9: plan, read-only. Purchases in the app need the store SDK (not built yet).
  const [billing, setBilling] = useState<BillingOverview | null>(null);

  // Keyed on the user id, not the session object: a background token refresh
  // replaces the session and must not reload (and reset) a form being edited.
  const userId = session?.user.id ?? null;

  useEffect(() => {
    if (!userId || !api) return;
    let active = true;
    api
      .getMe()
      .then((me) => {
        if (!active) return;
        setEmail(me.user.email);
        setDisplayName(me.profile.displayName ?? '');
        setBirthYear(me.profile.birthYear?.toString() ?? '');
        setProfileLocale(me.profile.locale);
        setProfileLoaded(true);
        setLoadError(false);
        setStatus(null);
      })
      .catch((e: unknown) => {
        if (!active) return;
        setLoadError(true);
        setStatus(errorText(e));
      });
    api
      .getBilling()
      .then((b) => {
        if (active) setBilling(b);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [userId, loadAttempt]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!session || !api) return <Redirect href="/" />;
  const client = api;

  async function save() {
    setBusy(true);
    setStatus(null);
    pendingKey.current ??= randomUUID();
    try {
      await client.updateProfile(
        {
          displayName: displayName.trim() || null,
          locale: profileLocale,
          birthYear: birthYear ? Number(birthYear) : null,
        },
        pendingKey.current,
      );
      pendingKey.current = null;
      setStatus(t('account.saved'));
    } catch (e) {
      if (!(e instanceof ApiClientError && e.code === 'network')) pendingKey.current = null;
      setStatus(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function exportData() {
    setBusy(true);
    try {
      const data = await client.exportData();
      const file = new File(Paths.cache, `pet-agent-export-${data.exportedAt.slice(0, 10)}.json`);
      await file.write(JSON.stringify(data, null, 2));
      if (await Sharing.isAvailableAsync())
        await Sharing.shareAsync(file.uri, { mimeType: 'application/json' });
    } catch (e) {
      setStatus(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    setBusy(true);
    try {
      await client.deleteAccount();
      await supabase?.auth.signOut({ scope: 'local' });
      router.replace('/');
    } catch (e) {
      setStatus(errorText(e));
      setBusy(false);
    }
  }

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      <Body muted>{email ?? ''}</Body>
      <Card>
        <Title>{t('account.profile')}</Title>
        <Field
          label={t('account.displayName')}
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={50}
        />
        <Field
          label={t('account.birthYear')}
          value={birthYear}
          onChangeText={setBirthYear}
          keyboardType="number-pad"
          maxLength={4}
        />
        <Body muted>{t('account.birthYearHint', { age: MINIMUM_AGE })}</Body>
        <Button
          label={`${t('account.locale')}: ${profileLocale === 'de' ? 'Deutsch' : 'English'}`}
          variant="secondary"
          onPress={() => setProfileLocale(profileLocale === 'de' ? 'en' : 'de')}
        />
        <Button label={t('account.save')} onPress={save} disabled={busy || !profileLoaded} />
        {loadError && !profileLoaded && (
          <Button
            label={t('account.retry')}
            variant="secondary"
            onPress={() => setLoadAttempt((n) => n + 1)}
          />
        )}
        {status && <Body>{status}</Body>}
      </Card>
      {billing && (
        <Card>
          <Title>{t('billing.title')}</Title>
          <Body>
            {t('billing.current', { plan: t(`billing.plans.${billing.plan}` as MessageKey) })}
          </Body>
          {!billing.enforced && <Body muted>{t('billing.notEnforced')}</Body>}
          <Body muted>{t('billing.storeHint')}</Body>
        </Card>
      )}
      <Card>
        <Title>{t('account.exportTitle')}</Title>
        <Body muted>{t('account.exportBody')}</Body>
        <Button
          label={t('account.exportButton')}
          onPress={exportData}
          variant="secondary"
          disabled={busy}
        />
      </Card>
      <Card>
        <Title>{t('account.deleteTitle')}</Title>
        <Body muted>{t('account.deleteBody', { word: 'DELETE' })}</Body>
        <Body muted>{t('billing.deleteHint')}</Body>
        <Field
          label="DELETE"
          value={confirm}
          onChangeText={setConfirm}
          autoCapitalize="characters"
        />
        <Button
          label={t('account.deleteButton')}
          variant="danger"
          onPress={deleteAccount}
          disabled={busy || confirm !== 'DELETE'}
        />
      </Card>
      <Button
        label={t('nav.signOut')}
        variant="secondary"
        onPress={() => supabase?.auth.signOut()}
      />
    </ScrollView>
  );
}
