'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { evaluatePet, recordFromView, travelOf } from '@pet-agent/core';
import { createTranslator, type AppLocale, type MessageKey } from '@pet-agent/i18n';
import {
  NEED_KEYS,
  PetBroadcastSchema,
  PetRefusalSchema,
  PresenceBroadcastSchema,
  SPECIES_IDS,
  type PetAction,
  type ProgressResponse,
  type PetView,
  type PresenceView,
} from '@pet-agent/protocol';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { PetSprite } from '@/components/pet/PetSprite';
import { Button, Card, Input } from '@/components/ui';
import { useDeviceSession } from '@/lib/devices/use-device-session';
import { progressErrorText } from '@/lib/pet/progress-text';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

interface Props {
  locale: AppLocale;
  userId: string;
  initial: PetView | null;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

/** Re-evaluate locally between server updates so needs keep moving (prediction only). */
const PREDICT_EVERY_MS = 60_000;
const PROGRESS_RETRY_MS = 15_000;

/** How long the arrive/depart animation plays (matches globals.css). */
const TRAVEL_MS = 1_600;

export function PetHome({ locale, userId, initial, supabaseUrl, supabaseAnonKey }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [pet, setPet] = useState<PetView | null>(initial);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(false);
  const [hatching, setHatching] = useState(false);
  const [name, setName] = useState('');
  const [species, setSpecies] = useState<(typeof SPECIES_IDS)[number]>('sprout');
  // Phase 8: evolution readiness and the current adventure (shown on the pet page).
  const [progress, setProgressState] = useState<ProgressResponse | null>(null);
  // Never show progress built for an older pet state than the one already shown.
  const progressVersion = useRef(0);
  const setProgress = useCallback((next: ProgressResponse) => {
    if (next.stateVersion < progressVersion.current) return;
    progressVersion.current = next.stateVersion;
    setProgressState(next);
  }, []);
  const [progressTick, setProgressTick] = useState(0);
  const pendingKey = useRef<{ action: string; key: string } | null>(null);
  const versionRef = useRef(initial?.stateVersion ?? 0);

  // ------------------------------------------------ presence (phase 4)
  const device = useDeviceSession(userId, api);
  const { beatNow } = device;
  const presence = device.state.presence;
  const selfId = device.state.deviceId;
  const [deviceNames, setDeviceNames] = useState<Record<string, string>>({});
  const [travel, setTravel] = useState<'arrive' | 'depart' | null>(null);
  const previousPresence = useRef<PresenceView | null>(null);
  useEffect(() => {
    if (!presence) return;
    const move = travelOf(previousPresence.current, presence, selfId);
    previousPresence.current = presence;
    if (move) setTravel(move);
  }, [presence, selfId]);
  // The reset timer depends only on the travel state, so a later heartbeat with an
  // unchanged presence cannot cancel it and leave the pet stuck mid-travel.
  useEffect(() => {
    if (!travel) return;
    const id = window.setTimeout(() => setTravel(null), TRAVEL_MS);
    return () => window.clearTimeout(id);
  }, [travel]);
  const primaryId = presence?.primaryDeviceId ?? null;
  useEffect(() => {
    if (!primaryId || primaryId === selfId) return;
    let cancelled = false;
    void api
      .listDevices()
      .then((res) => {
        if (!cancelled) setDeviceNames(Object.fromEntries(res.devices.map((d) => [d.id, d.name])));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, primaryId, selfId]);
  const callHere = async () => {
    if (!selfId) return;
    try {
      await api.selectPresence(selfId);
      await beatNow();
    } catch (err) {
      setStatus(
        err instanceof ApiClientError && err.message === 'device_unavailable'
          ? t('devices.unavailable')
          : t('errors.generic'),
      );
    }
  };

  const accept = useCallback((next: PetView | null) => {
    // Never go back in time. A pet cannot be removed while signed in (account
    // deletion signs out), so a "no pet" answer after one was seen is stale.
    if (next ? next.stateVersion < versionRef.current : versionRef.current > 0) return;
    versionRef.current = next?.stateVersion ?? 0;
    setPet(next);
  }, []);

  const refresh = useCallback(async () => {
    try {
      accept(await api.getPet());
    } catch {
      /* keep the last known state; the next hint or action retries */
    }
  }, [api, accept]);

  // Realtime hints on the private topic pet:<id> (ADR 0004).
  const petId = pet?.id ?? null;
  useEffect(() => {
    if (!petId) return;
    const supabase = createSupabaseBrowserClient(supabaseUrl, supabaseAnonKey);
    let cancelled = false;
    const channel = supabase.channel(`pet:${petId}`, { config: { private: true } });
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        .on('broadcast', { event: '*' }, ({ payload }) => {
          // Presence moved: a heartbeat brings the new presence and this device's role.
          if (PresenceBroadcastSchema.safeParse(payload).success) {
            void beatNow();
            return;
          }
          const hint = PetBroadcastSchema.safeParse(payload);
          if (hint.success && hint.data.stateVersion > versionRef.current) void refresh();
        })
        .subscribe((state) => {
          const subscribed = state === 'SUBSCRIBED';
          setLive(subscribed);
          // (Re)connected: fetch whatever changed while the channel was down.
          if (subscribed) {
            void refresh();
            setProgressTick((n) => n + 1);
          }
        });
    });
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [petId, supabaseUrl, supabaseAnonKey, refresh, beatNow]);

  // Progress follows the pet's state version (equip, adventures and growing up bump it),
  // is read again after (re)connecting, and a failed read is retried.
  const stateVersion = pet?.stateVersion ?? 0;
  useEffect(() => {
    if (!petId) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void api
      .getProgress()
      .then((p) => {
        if (!cancelled) setProgress(p);
      })
      .catch(() => {
        if (!cancelled) retry = setTimeout(() => setProgressTick((n) => n + 1), PROGRESS_RETRY_MS);
      });
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [api, petId, stateVersion, progressTick, setProgress]);

  // Local prediction with the same life engine; the server result always wins.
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

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setStatus(null);
    if (pendingKey.current?.action !== 'create') {
      pendingKey.current = { action: 'create', key: crypto.randomUUID() };
    }
    try {
      const res = await api.createPet(
        { name: name.trim(), speciesId: species },
        pendingKey.current.key,
      );
      pendingKey.current = null;
      accept(res.pet);
    } catch (err) {
      if (!(err instanceof ApiClientError && err.code === 'network')) pendingKey.current = null;
      setStatus(errorText(err, name));
      // pet_exists: another device created the pet meanwhile; load it.
      if (err instanceof ApiClientError && err.code === 'conflict') void refresh();
    } finally {
      setBusy(false);
    }
  }

  async function act(action: PetAction) {
    if (!pet) return;
    setBusy(true);
    setStatus(null);
    if (pendingKey.current?.action !== action) {
      pendingKey.current = { action, key: crypto.randomUUID() };
    }
    try {
      const res = await api.petAction(pet.id, action, pendingKey.current.key);
      pendingKey.current = null;
      if (action === 'hatch') setHatching(true);
      accept(res.pet);
      announce(res.unlocked);
    } catch (err) {
      if (!(err instanceof ApiClientError && err.code === 'network')) pendingKey.current = null;
      setStatus(errorText(err, pet.name));
      if (err instanceof ApiClientError && err.code === 'conflict') void refresh();
    } finally {
      setBusy(false);
    }
  }

  function announce(unlocked: string[]) {
    if (unlocked.length === 0) return;
    setStatus(
      unlocked
        .map((id) =>
          t('collection.unlocked', {
            title: t(`collection.achievements.${id}` as MessageKey),
          }),
        )
        .join(' '),
    );
  }

  async function claim() {
    if (!pet) return;
    setBusy(true);
    setStatus(null);
    if (pendingKey.current?.action !== 'claim') {
      pendingKey.current = { action: 'claim', key: crypto.randomUUID() };
    }
    try {
      const res = await api.claimAdventure(pet.id, pendingKey.current.key);
      pendingKey.current = null;
      accept(res.pet);
      setProgress(res.progress);
      announce(res.unlocked);
    } catch (err) {
      if (!(err instanceof ApiClientError && err.code === 'network')) pendingKey.current = null;
      setStatus(progressErrorText(t, err, pet.name));
      if (err instanceof ApiClientError && err.code === 'conflict') void refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!pet) {
    return (
      <div className="flex flex-col items-center gap-6 pt-10">
        <Card className="w-full max-w-md">
          <h2 className="mb-3 font-semibold">{t('pet.chooseEgg')}</h2>
          <div
            role="radiogroup"
            aria-label={t('pet.chooseEgg')}
            className="mb-4 grid grid-cols-3 gap-2"
          >
            {SPECIES_IDS.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={species === id}
                onClick={() => setSpecies(id)}
                className={`flex flex-col items-center rounded-lg border p-2 text-sm ${
                  species === id
                    ? 'border-[var(--color-accent)] ring-2 ring-[var(--color-accent)]'
                    : 'border-[var(--color-border)]'
                }`}
              >
                <PetSprite
                  speciesId={id}
                  state="egg"
                  size={72}
                  label={t(`pet.species.${id}` as MessageKey)}
                />
                <span className="font-medium">{t(`pet.species.${id}` as MessageKey)}</span>
                <span className="text-xs text-[var(--color-muted)]">
                  {t(`pet.speciesHint.${id}` as MessageKey)}
                </span>
              </button>
            ))}
          </div>
          <h1 className="mb-2 text-2xl font-semibold">{t('pet.onboardingTitle')}</h1>
          <p className="mb-4 text-[var(--color-muted)]">{t('pet.onboardingBody')}</p>
          <form onSubmit={create} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              {t('pet.nameLabel')}
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('pet.namePlaceholder')}
                maxLength={30}
                required
              />
            </label>
            <Button type="submit" disabled={busy || !name.trim()}>
              {t('pet.create')}
            </Button>
          </form>
          <p aria-live="polite" className="mt-3 text-sm">
            {status}
          </p>
        </Card>
      </div>
    );
  }

  const mood = t(`pet.moods.${pet.mood}` as MessageKey);
  const moodLine = t('pet.moodLine', { name: pet.name, mood });
  const animation = hatching ? 'hatching' : pet.animation;
  const isEgg = pet.state.mode === 'egg';
  const asleep = pet.state.mode === 'asleep';
  const role = device.state.role;
  const away = role === 'secondary' || role === 'offline' || device.state.leaseExpired;
  // Phase 8: an open adventure keeps the pet out (no feeding or playing meanwhile).
  const adventure = progress?.adventures.active ?? null;
  const adventureBack = adventure ? new Date(adventure.endsAt).getTime() <= Date.now() : false;
  const outside = adventure !== null;
  const evolution = progress?.evolution ?? null;
  const stageLine = !isEgg
    ? t('pet.stageLine', {
        stage: t(`pet.stages.${pet.stage}` as MessageKey),
        days: (evolution?.ageDays ?? 0) + 1,
      })
    : null;
  const otherName = primaryId ? (deviceNames[primaryId] ?? t('devices.title')) : null;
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
              : primaryId && otherName
                ? t('presence.elsewhere', { name: pet.name, device: otherName })
                : presence
                  ? t('presence.home', { name: pet.name })
                  : null;

  return (
    <div className="flex flex-col gap-6 pt-8">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">{pet.name}</h1>
        <span
          className={`rounded-full px-3 py-1 text-xs ${live ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)]' : 'border border-[var(--color-border)] text-[var(--color-muted)]'}`}
        >
          {live ? t('pet.live') : t('pet.offline')}
        </span>
      </div>

      {presenceLine && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] px-4 py-3 text-sm"
        >
          <span>{presenceLine}</span>
          <span className="flex gap-2">
            {away && device.state.status === 'online' && (
              <Button variant="secondary" onClick={() => void callHere()}>
                {t('devices.callHere')}
              </Button>
            )}
            <Link href="/devices" className="self-center underline">
              {t('nav.devices')}
            </Link>
          </span>
        </div>
      )}

      <Card
        className={`flex flex-col items-center gap-4 ${travel ? `pet-travel-${travel}` : ''} ${away && !travel ? 'opacity-60' : ''}`}
      >
        {isEgg ? (
          <button
            onClick={() => act('hatch')}
            disabled={busy}
            aria-label={t('pet.hatch')}
            className="rounded-full"
          >
            <PetSprite
              speciesId={pet.speciesId}
              state="egg"
              label={t('pet.eggHint', { name: pet.name })}
            />
          </button>
        ) : (
          <PetSprite
            speciesId={pet.speciesId}
            state={animation}
            look={pet}
            label={moodLine}
            onDone={() => setHatching(false)}
          />
        )}
        {stageLine && <p className="text-sm text-[var(--color-muted)]">{stageLine}</p>}
        {adventure && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-center gap-3 rounded-xl border border-[var(--color-border)] px-4 py-2 text-sm"
          >
            <span>
              {adventureBack
                ? t('adventures.back', {
                    name: pet.name,
                    adventure: t(`adventures.names.${adventure.adventureId}` as MessageKey),
                  })
                : t('adventures.away', {
                    name: pet.name,
                    adventure: t(`adventures.names.${adventure.adventureId}` as MessageKey),
                    time: new Date(adventure.endsAt).toLocaleTimeString(locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                    }),
                  })}
            </span>
            {adventureBack && (
              <Button onClick={() => void claim()} disabled={busy}>
                {t('adventures.claim')}
              </Button>
            )}
          </div>
        )}
        <p aria-live="polite" className="text-center">
          {isEgg
            ? t('pet.eggHint', { name: pet.name })
            : pet.welcomeBack
              ? t('pet.welcomeBack', { name: pet.name })
              : moodLine}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {isEgg ? (
            <Button onClick={() => act('hatch')} disabled={busy}>
              {t('pet.hatch')}
            </Button>
          ) : (
            <>
              <Button onClick={() => act('feed')} disabled={busy || asleep || outside}>
                {t('pet.feed')}
              </Button>
              <Button onClick={() => act('play')} disabled={busy || asleep || outside}>
                {t('pet.play')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => act(asleep ? 'wake' : 'sleep')}
                disabled={busy || outside}
              >
                {asleep ? t('pet.wake') : t('pet.sleep')}
              </Button>
              {evolution?.ready && !outside && (
                <Button onClick={() => act('evolve')} disabled={busy}>
                  {t('pet.evolve')}
                </Button>
              )}
              <Link href="/collection" className="self-center text-sm underline">
                {t('nav.collection')}
              </Link>
            </>
          )}
        </div>
        <p role="status" className="min-h-5 text-sm text-[var(--color-muted)]">
          {status}
        </p>
      </Card>

      {!isEgg && (
        <div className="grid gap-6 sm:grid-cols-2">
          <Card>
            <div className="mb-3 flex items-baseline justify-between">
              <h2 className="font-semibold">{t('pet.level', { level: pet.level })}</h2>
              <span className="text-sm text-[var(--color-muted)]">
                {t('pet.xp', { xp: pet.xp, next: pet.xpForNextLevel })}
              </span>
            </div>
            <Meter label={t('pet.wellbeing')} value={pet.wellbeing} />
            <div className="mt-3 flex flex-col gap-2">
              {NEED_KEYS.map((k) => (
                <Meter
                  key={k}
                  label={t(`pet.needs.${k}` as MessageKey)}
                  value={Math.round(pet.state.needs[k])}
                />
              ))}
            </div>
          </Card>
          <Card>
            <h2 className="mb-3 font-semibold">{t('pet.activitiesTitle', { name: pet.name })}</h2>
            {pet.recentActivities.length === 0 ? (
              <p className="text-sm text-[var(--color-muted)]">{t('pet.activitiesEmpty')}</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {pet.recentActivities.slice(0, 8).map((a) => (
                  <li key={`${a.kind}@${a.startedAt}`} className="flex justify-between gap-2">
                    <span>
                      {t(`pet.activities.${a.kind}` as MessageKey)}
                      {a.source === 'simulated' && (
                        <span aria-hidden className="ml-1 text-[var(--color-muted)]">
                          ✦
                        </span>
                      )}
                    </span>
                    <time dateTime={a.startedAt} className="text-[var(--color-muted)]">
                      {new Date(a.startedAt).toLocaleString(locale, {
                        weekday: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-[var(--color-muted)]">
              ✦ {t('pet.simulatedNote', { name: pet.name })}
            </p>
          </Card>
        </div>
      )}
    </div>
  );
}

function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="w-28 shrink-0">{label}</span>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--color-border)]"
      >
        <div
          className="h-full rounded-full bg-[var(--color-accent)]"
          style={{ width: `${value}%` }}
        />
      </div>
    </div>
  );
}
