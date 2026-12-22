import { ApiClientError } from '@pet-agent/api-client';
import type { MessageKey } from '@pet-agent/i18n';
import {
  SocialRefusalSchema,
  type SocialCommand,
  type SocialOverview,
  type SocialPetCard,
} from '@pet-agent/protocol';
import { randomUUID } from 'expo-crypto';
import { Redirect } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { Body, Button, Card, Field, Title } from '../src/components';
import { api } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { t } from '../src/lib/i18n';
import { useTheme } from '../src/lib/theme';

function errorText(e: unknown) {
  if (e instanceof ApiClientError) {
    const refusal = SocialRefusalSchema.safeParse(e.message);
    if (e.code === 'conflict' && refusal.success) {
      return t(`social.refusals.${refusal.data}` as MessageKey, { name: t('nav.pet') });
    }
    if (e.code === 'unauthorized') return t('errors.unauthorized');
  }
  return t('errors.generic');
}

function petLine(pet: SocialPetCard | null) {
  if (!pet) return t('social.noPet');
  const name = pet.name ?? t('social.hiddenName');
  return `${name} · ${t(`pet.species.${pet.speciesId}` as MessageKey)} · ${t('social.level', { level: pet.level })}`;
}

/**
 * Phase 10 on mobile: turn friends on, share the code, add friends, accept requests,
 * visit and play. Gifts, reports and blocks live on the web page for now.
 */
export default function FriendsScreen() {
  const theme = useTheme();
  const { session, loading } = useAuth();
  const [data, setData] = useState<SocialOverview | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const pending = useRef<{ action: string; key: string } | null>(null);
  const signedIn = session !== null;

  useEffect(() => {
    if (!signedIn || !api) return;
    api
      .getSocial()
      .then(setData)
      .catch((e: unknown) => setStatus(errorText(e)));
  }, [signedIn]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!session || !api) return <Redirect href="/" />;
  const client = api;
  if (!data) {
    return status ? (
      <View style={{ flex: 1, padding: 20 }}>
        <Body>{status}</Body>
      </View>
    ) : (
      <ActivityIndicator style={{ flex: 1 }} />
    );
  }

  async function run(action: string, command: SocialCommand, done?: string) {
    setBusy(true);
    setStatus(null);
    if (pending.current?.action !== action) pending.current = { action, key: randomUUID() };
    try {
      const res = await client.socialCommand(command, pending.current.key);
      pending.current = null;
      setData(res.overview);
      if (done) setStatus(done);
    } catch (e) {
      if (!(e instanceof ApiClientError && e.code === 'network')) pending.current = null;
      setStatus(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
      <Body muted>{t('social.intro')}</Body>
      {status && <Body>{status}</Body>}
      {!data.profile ? (
        <Card>
          <Body>{t('social.off')}</Body>
          <Button
            label={t('social.enable')}
            disabled={busy}
            onPress={() => run('enable', { type: 'social.enable' })}
          />
        </Card>
      ) : (
        <>
          {data.paused && <Body>{t('social.paused')}</Body>}
          <Card>
            <Title>{t('social.yourCode')}</Title>
            <Text selectable style={{ color: theme.text, fontSize: 24, letterSpacing: 4 }}>
              {data.profile.friendCode}
            </Text>
            <Body muted>{t('social.codeHint')}</Body>
          </Card>
          <Card>
            <Field
              label={t('social.addTitle')}
              placeholder={t('social.codePlaceholder')}
              autoCapitalize="characters"
              autoCorrect={false}
              value={code}
              onChangeText={setCode}
            />
            <Button
              label={t('social.send')}
              disabled={busy || code.trim().length < 8}
              onPress={() =>
                run(`request:${code}`, { type: 'friend.request', code }, t('social.requestSent'))
              }
            />
          </Card>
          {data.incoming.map((p) => (
            <Card key={p.userId}>
              <Body>{petLine(p.pet)}</Body>
              <Button
                label={t('social.accept')}
                disabled={busy}
                onPress={() =>
                  run(`accept:${p.userId}`, { type: 'friend.accept', userId: p.userId })
                }
              />
              <Button
                label={t('social.decline')}
                variant="secondary"
                disabled={busy}
                onPress={() =>
                  run(`decline:${p.userId}`, { type: 'friend.decline', userId: p.userId })
                }
              />
            </Card>
          ))}
          <Card>
            <Title>{t('social.friends')}</Title>
            {data.friends.length === 0 && <Body>{t('social.noFriends')}</Body>}
            {data.friends.map((p) => (
              <View key={p.userId} style={{ gap: 8 }}>
                <Body>{petLine(p.pet)}</Body>
                {p.pet && (
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <Button
                      label={t('social.visit')}
                      disabled={busy}
                      onPress={() =>
                        run(
                          `visit:${p.userId}`,
                          {
                            type: 'pet.visit',
                            userId: p.userId,
                            kind: 'visit',
                            greeting: 'wave',
                            giftItemId: null,
                          },
                          t('social.visited', { name: t('nav.pet') }),
                        )
                      }
                    />
                    <Button
                      label={
                        data.playedToday.includes(p.userId)
                          ? t('social.playedToday')
                          : t('social.play')
                      }
                      variant="secondary"
                      disabled={busy || data.playedToday.includes(p.userId)}
                      onPress={() =>
                        run(`play:${p.userId}`, {
                          type: 'pet.visit',
                          userId: p.userId,
                          kind: 'play',
                          greeting: 'dance',
                          giftItemId: null,
                        })
                      }
                    />
                  </View>
                )}
              </View>
            ))}
          </Card>
          <Card>
            <Title>{t('social.visitsTitle')}</Title>
            {data.visits.length === 0 && <Body>{t('social.noVisits')}</Body>}
            {data.visits.slice(0, 10).map((v) => (
              <Body key={v.id}>
                {(v.direction === 'sent'
                  ? t('social.visitSent', { name: v.pet ? petLine(v.pet) : t('social.someone') })
                  : t('social.visitReceived', {
                      name: v.pet ? petLine(v.pet) : t('social.someone'),
                    })) +
                  ': ' +
                  t(`social.greetings.${v.greeting}` as MessageKey)}
              </Body>
            ))}
          </Card>
        </>
      )}
    </ScrollView>
  );
}
