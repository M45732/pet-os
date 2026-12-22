import { ApiClientError } from '@pet-agent/api-client';
import { evaluatePet, recordFromView, travelOf } from '@pet-agent/core';
import type { MessageKey } from '@pet-agent/i18n';
import {
  NEED_KEYS,
  PetBroadcastSchema,
  PetRefusalSchema,
  PresenceBroadcastSchema,
  SPECIES_IDS,
  type PetAction,
  type PetView,
  type PresenceView,
} from '@pet-agent/protocol';
import { randomUUID } from 'expo-crypto';
import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, ScrollView, Text, View } from 'react-native';
import { Body, Button, Card, Field, Title } from '../src/components';
import { PetSprite } from '../src/PetSprite';
import { api } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { touchActivity, useDeviceSession } from '../src/lib/device-session';
import { locale, t } from '../src/lib/i18n';
import { supabase } from '../src/lib/supabase';
import { syncSystem } from '../src/lib/system';
import { useTheme } from '../src/lib/theme';

const PREDICT_EVERY_MS = 60_000;

function errorText(e: unknown, petName: string) {
  if (e instanceof ApiClientError) {
    const refusal = PetRefusalSchema.safeParse(e.message);
    if (e.code === 'conflict' && refusal.success) {
      return t(`pet.refusals.${refusal.data}` as MessageKey, { name: petName });
    }
    if (e.code === 'unauthorized') return t('errors.unauthorized');
    if (e.code === 'rate_limited') return t('errors.rateLimited');
  }
  return t('errors.generic');
}

export default function PetScreen() {
  const theme = useTheme();
  const { session, loading } = useAuth();
  const userId = session?.user.id ?? null;
  const [pet, setPet] = useState<PetView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(false);
  const [hatching, setHatching] = useState(false);
  const [name, setName] = useState('');
  const [species, setSpecies] = useState<(typeof SPECIES_IDS)[number]>('sprout');
  const pendingKey = useRef<{ action: string; key: string } | null>(null);
  const versionRef = useRef(0);

  // ------------------------------------------------ presence (phase 4)
  const device = useDeviceSession(userId);
  const { beatNow } = device;
  const presence = device.state.presence;
  const selfId = device.state.deviceId;
  const primaryId = presence?.primaryDeviceId ?? null;
  const [otherName, setOtherName] = useState<string | null>(null);
  const [travel, setTravel] = useState<'arrive' | 'depart' | null>(null);
  const travelAnim = useRef(new Animated.Value(1)).current;
  const previousPresence = useRef<PresenceView | null>(null);
  useEffect(() => {
    if (!presence) return;
    const move = travelOf(previousPresence.current, presence, selfId);
    previousPresence.current = presence;
    if (!move) return;
    setTravel(move);
    travelAnim.setValue(move === 'arrive' ? 0 : 1);
    Animated.timing(travelAnim, {
      toValue: move === 'arrive' ? 1 : 0.6,
      duration: 1600,
      useNativeDriver: true,
    }).start(() => setTravel(null));
  }, [presence, selfId, travelAnim]);
  useEffect(() => {
    if (!api || !primaryId || primaryId === selfId) return;
    let cancelled = false;
    api
      .listDevices()
      .then((res) => {
        if (!cancelled) setOtherName(res.devices.find((d) => d.id === primaryId)?.name ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [primaryId, selfId]);

  // Widgets, Live Activity, overlay and reminders follow the pet (phase 6).
  const selfDevice = device.state.device;
  const holdsPet = device.state.role === 'primary' && !device.state.leaseExpired;
  useEffect(() => {
    if (loaded) syncSystem({ pet, self: selfDevice, primaryId, otherName, holdsPet });
  }, [loaded, pet, selfDevice, primaryId, otherName, holdsPet]);

  const accept = useCallback((next: PetView | null) => {
    // Never go back in time. A pet cannot be removed while signed in (account
    // deletion signs out), so a "no pet" answer after one was seen is stale.
    if (next ? next.stateVersion < versionRef.current : versionRef.current > 0) return;
    versionRef.current = next?.stateVersion ?? 0;
    setPet(next);
  }, []);

  const refresh = useCallback(async () => {
    if (!api) return;
    try {
      accept(await api.getPet());
    } catch {
      /* keep the last known state */
    }
  }, [accept]);

  // Keyed on the user id: a token refresh must not reload the screen.
  useEffect(() => {
    if (!userId || !api) return;
    let active = true;
    api
      .getPet()
      .then((p) => {
        if (!active) return;
        accept(p);
        setLoaded(true);
        setLoadError(false);
      })
      .catch((e: unknown) => {
        if (!active) return;
        setLoadError(true);
        setStatus(errorText(e, ''));
      });
    return () => {
      active = false;
    };
  }, [userId, loadAttempt, accept]);

  const petId = pet?.id ?? null;
  useEffect(() => {
    if (!petId || !supabase) return;
    const client = supabase;
    let cancelled = false;
    const channel = client.channel(`pet:${petId}`, { config: { private: true } });
    void client.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        .on('broadcast', { event: '*' }, ({ payload }) => {
          if (PresenceBroadcastSchema.safeParse(payload).success) {
            void beatNow();
            return;
          }
          const hint = PetBroadcastSchema.safeParse(payload);
          if (hint.success && hint.data.stateVersion > versionRef.current) void refresh();
        })
        .subscribe((s) => {
          const subscribed = s === 'SUBSCRIBED';
          setLive(subscribed);
          // (Re)connected: fetch whatever changed while the channel was down.
          if (subscribed) void refresh();
        });
    });
    return () => {
      cancelled = true;
      void client.removeChannel(channel);
    };
  }, [petId, refresh, beatNow]);

  useEffect(() => {
    const id = setInterval(() => {
      setPet((p) => (p ? evaluatePet(recordFromView(p), new Date()) : p));
    }, PREDICT_EVERY_MS);
    return () => clearInterval(id);
  }, []);

  // Without a pet there is no realtime channel yet: poll so a pet created on
  // another device shows up here too.
  const hasPet = petId !== null;
  useEffect(() => {
    if (hasPet) return;
    const id = setInterval(() => void refresh(), PREDICT_EVERY_MS);
    return () => clearInterval(id);
  }, [hasPet, refresh]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!session || !api) return <Redirect href="/" />;
  const client = api;

  function keyFor(action: string) {
    if (pendingKey.current?.action !== action) pendingKey.current = { action, key: randomUUID() };
    return pendingKey.current.key;
  }

  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await client.createPet(
        { name: name.trim(), speciesId: species },
        keyFor('create'),
      );
      pendingKey.current = null;
      accept(res.pet);
    } catch (e) {
      if (!(e instanceof ApiClientError && e.code === 'network')) pendingKey.current = null;
      setStatus(errorText(e, name));
      // pet_exists: another device created the pet meanwhile; load it.
      if (e instanceof ApiClientError && e.code === 'conflict') void refresh();
    } finally {
      setBusy(false);
    }
  }

  async function act(action: PetAction) {
    if (!pet) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await client.petAction(pet.id, action, keyFor(action));
      pendingKey.current = null;
      if (action === 'hatch') setHatching(true);
      accept(res.pet);
    } catch (e) {
      if (!(e instanceof ApiClientError && e.code === 'network')) pendingKey.current = null;
      setStatus(errorText(e, pet.name));
      if (e instanceof ApiClientError && e.code === 'conflict') void refresh();
    } finally {
      setBusy(false);
    }
  }

  const accountLink = (
    <View style={{ gap: 8 }}>
      {pet && pet.stage !== 'egg' && (
        <Button label={t('nav.chat')} onPress={() => router.push('/chat')} />
      )}
      {pet && pet.stage !== 'egg' && (
        <Button
          label={t('nav.collection')}
          variant="secondary"
          onPress={() => router.push('/collection')}
        />
      )}
      {pet && pet.stage !== 'egg' && (
        <Button
          label={t('nav.friends')}
          variant="secondary"
          onPress={() => router.push('/friends')}
        />
      )}
      {pet && (
        <Button
          label={t('nav.memories')}
          variant="secondary"
          onPress={() => router.push('/memories')}
        />
      )}
      <Button
        label={t('nav.devices')}
        variant="secondary"
        onPress={() => router.push('/devices')}
      />
      <Button label={t('nav.system')} variant="secondary" onPress={() => router.push('/system')} />
      <Button
        label={t('nav.account')}
        variant="secondary"
        onPress={() => router.push('/account')}
      />
    </View>
  );

  if (!loaded) {
    return (
      <View style={{ flex: 1, padding: 20, gap: 16, justifyContent: 'center' }}>
        {loadError ? (
          <>
            <Body>{status}</Body>
            <Button label={t('account.retry')} onPress={() => setLoadAttempt((n) => n + 1)} />
          </>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }

  if (!pet) {
    return (
      <ScrollView
        style={{ backgroundColor: theme.bg }}
        contentContainerStyle={{ padding: 20, gap: 16, alignItems: 'stretch' }}
      >
        <Title>{t('pet.chooseEgg')}</Title>
        <View
          accessibilityRole="radiogroup"
          style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}
        >
          {SPECIES_IDS.map((id) => (
            <Pressable
              key={id}
              accessibilityRole="radio"
              accessibilityState={{ checked: species === id }}
              accessibilityLabel={t(`pet.species.${id}` as MessageKey)}
              onPress={() => setSpecies(id)}
              style={{
                flex: 1,
                alignItems: 'center',
                padding: 6,
                borderRadius: 12,
                borderWidth: species === id ? 2 : 1,
                borderColor: species === id ? theme.accent : theme.border,
              }}
            >
              <PetSprite
                speciesId={id}
                state="egg"
                size={72}
                label={t(`pet.species.${id}` as MessageKey)}
              />
              <Text style={{ color: theme.text, fontWeight: '600' }}>
                {t(`pet.species.${id}` as MessageKey)}
              </Text>
              <Text style={{ color: theme.muted, fontSize: 12, textAlign: 'center' }}>
                {t(`pet.speciesHint.${id}` as MessageKey)}
              </Text>
            </Pressable>
          ))}
        </View>
        <Card>
          <Title>{t('pet.onboardingTitle')}</Title>
          <Body muted>{t('pet.onboardingBody')}</Body>
          <Field
            label={t('pet.nameLabel')}
            value={name}
            onChangeText={setName}
            placeholder={t('pet.namePlaceholder')}
            maxLength={30}
          />
          <Button label={t('pet.create')} onPress={create} disabled={busy || !name.trim()} />
          {status && <Body>{status}</Body>}
        </Card>
        {accountLink}
      </ScrollView>
    );
  }

  const mood = t(`pet.moods.${pet.mood}` as MessageKey);
  const moodLine = t('pet.moodLine', { name: pet.name, mood });
  const isEgg = pet.state.mode === 'egg';
  const asleep = pet.state.mode === 'asleep';
  const role = device.state.role;
  const away = role === 'secondary' || role === 'offline' || device.state.leaseExpired;
  const presenceLine =
    device.state.status === 'revoked'
      ? t('devices.removed')
      : device.state.status === 'unsupported'
        ? t('devices.unsupported')
        : travel === 'arrive'
          ? t('presence.arrive', { name: pet.name })
          : travel === 'depart' && otherName
            ? t('presence.depart', { name: pet.name, device: otherName })
            : role === 'primary'
              ? t('presence.here', { name: pet.name })
              : primaryId
                ? t('presence.elsewhere', { name: pet.name, device: otherName ?? '…' })
                : presence
                  ? t('presence.home', { name: pet.name })
                  : null;
  const callHere = async () => {
    if (!selfId) return;
    try {
      await client.selectPresence(selfId);
      await beatNow();
    } catch (err) {
      setStatus(
        err instanceof ApiClientError && err.message === 'device_unavailable'
          ? t('devices.unavailable')
          : t('errors.generic'),
      );
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 16 }}
      onTouchStart={touchActivity}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Title>{pet.name}</Title>
        <Text style={{ color: live ? theme.accent : theme.muted }}>
          {live ? t('pet.live') : t('pet.offline')}
        </Text>
      </View>
      {presenceLine && (
        <Card>
          <Body>{presenceLine}</Body>
          {away && device.state.status === 'online' && (
            <Button
              label={t('devices.callHere')}
              variant="secondary"
              onPress={() => void callHere()}
            />
          )}
        </Card>
      )}
      <Card>
        <Animated.View
          style={{
            alignItems: 'center',
            opacity: travel ? travelAnim : away ? 0.6 : 1,
            transform: [
              {
                translateX: travel
                  ? travelAnim.interpolate({ inputRange: [0, 1], outputRange: [-40, 0] })
                  : 0,
              },
            ],
          }}
        >
          {isEgg ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('pet.hatch')}
              onPress={() => act('hatch')}
              disabled={busy}
            >
              <PetSprite
                speciesId={pet.speciesId}
                state="egg"
                label={t('pet.eggHint', { name: pet.name })}
              />
            </Pressable>
          ) : (
            <PetSprite
              speciesId={pet.speciesId}
              state={hatching ? 'hatching' : pet.animation}
              look={pet}
              label={moodLine}
              onDone={() => setHatching(false)}
            />
          )}
        </Animated.View>
        <Body>
          {isEgg
            ? t('pet.eggHint', { name: pet.name })
            : pet.welcomeBack
              ? t('pet.welcomeBack', { name: pet.name })
              : moodLine}
        </Body>
        {isEgg ? (
          <Button label={t('pet.hatch')} onPress={() => act('hatch')} disabled={busy} />
        ) : (
          <View style={{ gap: 8 }}>
            <Button label={t('pet.feed')} onPress={() => act('feed')} disabled={busy || asleep} />
            <Button label={t('pet.play')} onPress={() => act('play')} disabled={busy || asleep} />
            <Button
              label={asleep ? t('pet.wake') : t('pet.sleep')}
              variant="secondary"
              onPress={() => act(asleep ? 'wake' : 'sleep')}
              disabled={busy}
            />
          </View>
        )}
        {status && <Body muted>{status}</Body>}
      </Card>
      {!isEgg && (
        <Card>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Body>{t('pet.level', { level: pet.level })}</Body>
            <Body muted>{t('pet.xp', { xp: pet.xp, next: pet.xpForNextLevel })}</Body>
          </View>
          <Meter label={t('pet.wellbeing')} value={pet.wellbeing} />
          {NEED_KEYS.map((k) => (
            <Meter
              key={k}
              label={t(`pet.needs.${k}` as MessageKey)}
              value={Math.round(pet.state.needs[k])}
            />
          ))}
        </Card>
      )}
      {!isEgg && (
        <Card>
          <Body>{t('pet.activitiesTitle', { name: pet.name })}</Body>
          {pet.recentActivities.length === 0 ? (
            <Body muted>{t('pet.activitiesEmpty')}</Body>
          ) : (
            pet.recentActivities.slice(0, 8).map((a) => (
              <View
                key={`${a.kind}@${a.startedAt}`}
                style={{ flexDirection: 'row', justifyContent: 'space-between' }}
              >
                <Body>
                  {t(`pet.activities.${a.kind}` as MessageKey)}
                  {a.source === 'simulated' ? ' ✦' : ''}
                </Body>
                <Body muted>
                  {new Date(a.startedAt).toLocaleString(locale, {
                    weekday: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Body>
              </View>
            ))
          )}
          <Text style={{ color: theme.muted, fontSize: 12 }}>
            ✦ {t('pet.simulatedNote', { name: pet.name })}
          </Text>
        </Card>
      )}
      {accountLink}
    </ScrollView>
  );
}

function Meter({ label, value }: { label: string; value: number }) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: value }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      <Text style={{ color: theme.text, width: 100 }}>{label}</Text>
      <View
        style={{
          flex: 1,
          height: 8,
          borderRadius: 4,
          backgroundColor: theme.border,
          overflow: 'hidden',
        }}
      >
        <View style={{ width: `${value}%`, height: '100%', backgroundColor: theme.accent }} />
      </View>
    </View>
  );
}
