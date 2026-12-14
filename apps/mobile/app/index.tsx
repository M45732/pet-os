import { Redirect, router } from 'expo-router';
import { ActivityIndicator } from 'react-native';
import { Body, Button, Card, Screen, Title } from '../src/components';
import { useAuth } from '../src/lib/auth';
import { config } from '../src/lib/config';
import { t } from '../src/lib/i18n';

export default function Home() {
  const { session, loading } = useAuth();
  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (session) return <Redirect href="/account" />;
  return (
    <Screen>
      <Body muted>{t('app.tagline')}</Body>
      <Title>{t('landing.title')}</Title>
      <Body>{t('landing.body')}</Body>
      {config ? (
        <Button label={t('landing.cta')} onPress={() => router.push('/login')} />
      ) : (
        <Card>
          <Body>{t('auth.notConfigured')}</Body>
        </Card>
      )}
      <Card>
        <Body muted>{t('landing.comingSoon')}</Body>
      </Card>
    </Screen>
  );
}
