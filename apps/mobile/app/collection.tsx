import { ApiClientError } from '@pet-agent/api-client';
import type { MessageKey } from '@pet-agent/i18n';
import {
  itemDefinition,
  PetBroadcastSchema,
  ProgressRefusalSchema,
  type InventoryItemView,
  type InventorySlot,
  type PetView,
  type ProgressCommandResponse,
  type ProgressResponse,
} from '@pet-agent/protocol';
import { randomUUID } from 'expo-crypto';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, ScrollView, Text, View } from 'react-native';
import { Body, Button, Card, Title } from '../src/components';
import { api } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { supabase } from '../src/lib/supabase';
import { locale, t } from '../src/lib/i18n';
import { useTheme } from '../src/lib/theme';

function errorText(e: unknown, petName: string) {
  if (e instanceof ApiClientError) {
    const refusal = ProgressRefusalSchema.safeParse(e.message);
    if (e.code === 'conflict' && refusal.success) {
      const section =
        refusal.data === 'not_owned' || refusal.data === 'wrong_slot' ? 'collection' : 'adventures';
      return t(`${section}.refusals.${refusal.data}` as MessageKey, { name: petName });
    }
    if (e.code === 'unauthorized') return t('errors.unauthorized');
  }
  return t('errors.generic');
}

/**
 * Phase 8 on mobile: growing up, adventures, wearing items and achievements.
 * Decorations are placed on the web (the home scene needs more room).
 */
export default function CollectionScreen() {
  const theme = useTheme();
  const { session, loading } = useAuth();
  const [pet, setPet] = useState<PetView | null | undefined>(undefined);
  const [data, setData] = useState<ProgressResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const pending = useRef<{ action: string; key: string } | null>(null);
  const signedIn = session !== null;

  // Reads and command results arrive in any order: show one only if it was built for a
  // pet state version at least as new as the one shown (never go back in time).
  const shownVersion = useRef(0);
  const apply = useCallback((p: PetView | null, progress: ProgressResponse) => {
    if (progress.stateVersion < shownVersion.current) return;
    shownVersion.current = progress.stateVersion;
    setPet(p);
    setData(progress);
  }, []);
  const load = useCallback(async () => {
    if (!api) return;
    const [p, progress] = await Promise.all([api.getPet(), api.getProgress()]);
    apply(p, progress);
  }, [apply]);

  const initialLoad = useCallback(() => {
    setLoadFailed(false);
    load().catch(() => setLoadFailed(true));
  }, [load]);

  useEffect(() => {
    if (!signedIn) return;
    initialLoad();
    // Changes made on another device (an adventure started or collected there) show
    // up when the app comes back to the foreground.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void load().catch(() => undefined);
    });
    return () => sub.remove();
  }, [signedIn, initialLoad, load]);

  // Changes from other devices (an adventure started or collected there, items worn):
  // every progress command sends a hint on the private topic pet:<id> (ADR 0004).
  // Reload on a hint and after (re)connecting.
  const livePetId = pet?.id ?? null;
  useEffect(() => {
    if (!livePetId || !supabase) return;
    const client = supabase;
    let cancelled = false;
    const channel = client.channel(`pet:${livePetId}`, { config: { private: true } });
    void client.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        .on('broadcast', { event: '*' }, ({ payload }) => {
          if (PetBroadcastSchema.safeParse(payload).success) void load().catch(() => undefined);
        })
        .subscribe((s) => {
          if (s === 'SUBSCRIBED') void load().catch(() => undefined);
        });
    });
    return () => {
      cancelled = true;
      void client.removeChannel(channel);
    };
  }, [livePetId, load]);

  // Re-render when the pet returns from its adventure (timer while open, and on
  // coming back to the foreground, where timers may not have run).
  const [now, setNow] = useState(() => Date.now());
  const endsAt = data?.adventures.active?.endsAt ?? null;
  useEffect(() => {
    if (!endsAt) return;
    const wait = Math.max(0, new Date(endsAt).getTime() - Date.now()) + 500;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(wait, 2_147_483_647));
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setNow(Date.now());
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [endsAt]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!session || !api) return <Redirect href="/" />;
  const client = api;
  if (loadFailed && (pet === undefined || (pet && !data))) {
    return (
      <View style={{ flex: 1, padding: 20, gap: 12 }}>
        <Body>{t('errors.generic')}</Body>
        <Button label={t('account.retry')} onPress={initialLoad} />
      </View>
    );
  }
  if (pet === undefined || (pet && !data)) return <ActivityIndicator style={{ flex: 1 }} />;
  if (pet === null || !data) {
    return (
      <View style={{ flex: 1, padding: 20 }}>
        <Body>{t('chat.noPet')}</Body>
      </View>
    );
  }
  const name = pet.name;
  const petId = pet.id;

  async function run(action: string, call: (key: string) => Promise<ProgressCommandResponse>) {
    setBusy(true);
    setStatus(null);
    if (pending.current?.action !== action) pending.current = { action, key: randomUUID() };
    try {
      const res = await call(pending.current.key);
      pending.current = null;
      apply(res.pet, res.progress);
      if (res.unlocked.length > 0) {
        setStatus(
          res.unlocked
            .map((id) =>
              t('collection.unlocked', {
                title: t(`collection.achievements.${id}` as MessageKey),
              }),
            )
            .join(' '),
        );
      }
    } catch (e) {
      if (!(e instanceof ApiClientError && e.code === 'network')) pending.current = null;
      setStatus(errorText(e, name));
      void load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function evolve() {
    setBusy(true);
    setStatus(null);
    if (pending.current?.action !== 'evolve') {
      pending.current = { action: 'evolve', key: randomUUID() };
    }
    try {
      await client.petAction(petId, 'evolve', pending.current.key);
      pending.current = null;
      await load();
    } catch (e) {
      // A lost response keeps its key: the retry replays instead of evolving twice.
      if (!(e instanceof ApiClientError && e.code === 'network')) pending.current = null;
      setStatus(errorText(e, name));
    } finally {
      setBusy(false);
    }
  }

  const itemName = (id: string) => t(`collection.items.${id}` as MessageKey);
  const stageName = (s: string) => t(`pet.stages.${s}` as MessageKey);
  const evolution = data.evolution;
  const active = data.adventures.active;
  const back = active ? new Date(active.endsAt).getTime() <= now : false;
  const wearable = data.inventory.filter((i) => i.kind === 'accessory' || i.kind === 'home');

  const equipTarget = (item: InventoryItemView): InventorySlot =>
    item.kind === 'home' ? 'home' : (itemDefinition(item.itemId)?.slot ?? 'head');

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      <Body muted>{t('collection.intro')}</Body>
      {status && <Body>{status}</Body>}

      {evolution && (
        <Card>
          <Title>{t('collection.evolutionTitle')}</Title>
          {evolution.nextStage === null ? (
            <Body>{t('collection.evolutionDone', { name })}</Body>
          ) : evolution.ready ? (
            <>
              <Body>
                {t('collection.evolutionReady', { name, stage: stageName(evolution.nextStage) })}
              </Body>
              <Button
                label={t('pet.evolve')}
                onPress={() => void evolve()}
                disabled={busy || active !== null}
              />
            </>
          ) : (
            <Body>
              {t('collection.evolutionWaiting', {
                stage: stageName(evolution.nextStage),
                level: evolution.needsLevel ?? 1,
                days: (evolution.needsAgeDays ?? 0) + 1,
              })}
            </Body>
          )}
          {evolution.formPreview && (
            <Body muted>
              {t('collection.evolutionForm', {
                name,
                form: t(`pet.forms.${evolution.formPreview}` as MessageKey),
              })}
            </Body>
          )}
        </Card>
      )}

      <Card>
        <Title>{t('adventures.title')}</Title>
        <Body muted>{t('adventures.intro', { name })}</Body>
        {active ? (
          <>
            <Body>
              {back
                ? t('adventures.back', {
                    name,
                    adventure: t(`adventures.names.${active.adventureId}` as MessageKey),
                  })
                : t('adventures.away', {
                    name,
                    adventure: t(`adventures.names.${active.adventureId}` as MessageKey),
                    time: new Date(active.endsAt).toLocaleTimeString(locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                    }),
                  })}
            </Body>
            {back && (
              <Button
                label={t('adventures.claim')}
                onPress={() => void run('claim', (key) => client.claimAdventure(petId, key))}
                disabled={busy}
              />
            )}
          </>
        ) : (
          data.adventures.available.map((a) => (
            <View key={a.id} style={{ gap: 4 }}>
              <Text style={{ color: theme.text, fontWeight: '600' }}>
                {t(`adventures.names.${a.id}` as MessageKey)} ·{' '}
                {a.durationMinutes < 60
                  ? t('adventures.minutes', { minutes: a.durationMinutes })
                  : t('adventures.hours', { hours: a.durationMinutes / 60 })}
              </Text>
              <Body muted>
                {t('adventures.needs', { level: a.minLevel, stage: stageName(a.minStage) })}
              </Body>
              <Button
                label={t('adventures.start')}
                variant="secondary"
                onPress={() =>
                  void run(`start:${a.id}`, (key) => client.startAdventure(petId, a.id, key))
                }
                disabled={busy}
              />
            </View>
          ))
        )}
      </Card>

      <Card>
        <Title>{t('collection.inventoryTitle')}</Title>
        {data.inventory.length === 0 && <Body muted>{t('collection.inventoryEmpty')}</Body>}
        {wearable.map((item) => (
          <View key={item.itemId} style={{ gap: 4 }}>
            <Text style={{ color: theme.text }}>
              {itemName(item.itemId)}
              {item.slot
                ? ` · ${item.kind === 'accessory' ? t('collection.worn') : t('collection.placed')}`
                : ''}
            </Text>
            {!(item.kind === 'home' && item.slot) && (
              <Button
                variant="secondary"
                label={
                  item.slot
                    ? t('collection.takeOff')
                    : item.kind === 'home'
                      ? t('collection.useHome')
                      : t('collection.wear')
                }
                onPress={() => {
                  const slot = item.slot ? null : equipTarget(item);
                  void run(`equip:${item.itemId}:${slot ?? 'none'}`, (key) =>
                    client.equipItem(petId, item.itemId, slot, key),
                  );
                }}
                disabled={busy}
              />
            )}
          </View>
        ))}
        {data.inventory
          .filter((i) => i.kind === 'decoration')
          .map((i) => (
            <Body key={i.itemId} muted>
              {itemName(i.itemId)}
              {i.slot ? ` · ${t('collection.placed')}` : ''}
            </Body>
          ))}
      </Card>

      <Card>
        <Title>{t('collection.achievementsTitle')}</Title>
        {data.achievements.map((a) => (
          <Body key={a.id} muted={!a.unlockedAt}>
            {a.unlockedAt ? '★ ' : '☆ '}
            {t(`collection.achievements.${a.id}` as MessageKey)}
            {a.unlockedAt
              ? ''
              : ` · ${t('collection.achievementProgress', {
                  progress: Math.min(a.progress, a.goal),
                  goal: a.goal,
                })}`}
          </Body>
        ))}
      </Card>
    </ScrollView>
  );
}
