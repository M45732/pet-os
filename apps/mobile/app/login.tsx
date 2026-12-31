import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { z } from 'zod';
import { Body, Button, Card, Field, Screen } from '../src/components';
import { locale, t } from '../src/lib/i18n';
import { supabase } from '../src/lib/supabase';
import { useTheme } from '../src/lib/theme';

const EmailSchema = z.email();

export default function Login() {
  const theme = useTheme();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  /** False when the user brings a code from the web app (ADR 0030). */
  const [mailSent, setMailSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendCode() {
    setError(null);
    if (!supabase) return setError(t('auth.notConfigured'));
    if (!EmailSchema.safeParse(email.trim()).success) return setError(t('auth.invalidEmail'));
    setBusy(true);
    const { error: err } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true, data: { locale } },
    });
    setBusy(false);
    if (err) return setError(err.status === 429 ? t('errors.rateLimited') : t('errors.generic'));
    setMailSent(true);
    setStep('code');
  }

  function enterOwnCode() {
    setError(null);
    if (!supabase) return setError(t('auth.notConfigured'));
    if (!EmailSchema.safeParse(email.trim()).success) return setError(t('auth.invalidEmail'));
    setMailSent(false);
    setStep('code');
  }

  async function verify() {
    if (!supabase) return;
    setError(null);
    setBusy(true);
    const { error: err } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: code.trim(),
      type: 'email',
    });
    setBusy(false);
    if (err) return setError(t('auth.invalidCode'));
    router.replace('/pet');
  }

  return (
    <Screen>
      <Card>
        {step === 'email' ? (
          <>
            <Field
              label={t('auth.emailLabel')}
              value={email}
              onChangeText={setEmail}
              placeholder={t('auth.emailPlaceholder')}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
            />
            <Button label={t('auth.sendCode')} onPress={sendCode} disabled={busy} />
            <Button
              label={t('auth.haveCode')}
              onPress={enterOwnCode}
              disabled={busy}
              variant="secondary"
            />
            <Body muted>{t('auth.haveCodeHint')}</Body>
          </>
        ) : (
          <>
            <Body muted>
              {t(mailSent ? 'auth.codeSent' : 'auth.enterCode', { email: email.trim() })}
            </Body>
            <Field
              label={t('auth.codeLabel')}
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              maxLength={6}
            />
            <Button label={t('auth.verify')} onPress={verify} disabled={busy} />
            <Button
              label={t('auth.changeEmail')}
              onPress={() => setStep('email')}
              variant="secondary"
            />
          </>
        )}
        {error && (
          <Text accessibilityRole="alert" style={{ color: theme.danger }}>
            {error}
          </Text>
        )}
      </Card>
    </Screen>
  );
}
