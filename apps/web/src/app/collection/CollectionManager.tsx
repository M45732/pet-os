'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { createTranslator, type AppLocale, type MessageKey } from '@pet-agent/i18n';
import { homeScene, itemPreview, svgDataUrl } from '@pet-agent/pet-assets';
import {
  DECORATION_SLOTS,
  itemDefinition,
  PetBroadcastSchema,
  type AchievementId,
  type AdventureId,
  type AdventureView,
  type InventoryItemView,
  type InventorySlot,
  type ProgressCommandResponse,
  type ProgressResponse,
} from '@pet-agent/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card } from '@/components/ui';
import { progressErrorText } from '@/lib/pet/progress-text';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

interface Props {
  locale: AppLocale;
  petId: string;
  petName: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

type DecoSlot = (typeof DECORATION_SLOTS)[number];

/** Evolution, adventures, inventory, home and achievements (phase 8). */
export function CollectionManager({ locale, petId, petName, supabaseUrl, supabaseAnonKey }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [data, setData] = useState<ProgressResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [spot, setSpot] = useState<DecoSlot>(DECORATION_SLOTS[0]);
  const [now, setNow] = useState(() => Date.now());
  const pending = useRef<{ action: string; key: string } | null>(null);
  // Reads and command results arrive in any order: show one only if it was built for a
  // pet state version at least as new as the one shown (§5.3, never go back in time).
  const shownVersion = useRef(0);
  const apply = useCallback((progress: ProgressResponse) => {
    if (progress.stateVersion < shownVersion.current) return;
    shownVersion.current = progress.stateVersion;
    setData(progress);
  }, []);

  const read = useCallback(async () => {
    apply(await api.getProgress());
  }, [api, apply]);

  const load = useCallback(async () => {
    try {
      await read();
    } catch (err) {
      setStatus(progressErrorText(t, err, petName));
    }
  }, [read, t, petName]);

  useEffect(() => {
    read().catch((err: unknown) => setStatus(progressErrorText(t, err, petName)));
  }, [read, t, petName]);

  // Changes from other tabs and devices (adventures started or collected there, items
  // worn): every progress command bumps the state version and sends a hint on the
  // private topic pet:<id> (ADR 0004). Reload on a hint and after (re)connecting.
  const refresh = useCallback(async () => {
    try {
      await read();
    } catch {
      /* keep what is shown; the next hint or action retries */
    }
  }, [read]);
  useEffect(() => {
    const supabase = createSupabaseBrowserClient(supabaseUrl, supabaseAnonKey);
    let cancelled = false;
    const channel = supabase.channel(`pet:${petId}`, { config: { private: true } });
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        .on('broadcast', { event: '*' }, ({ payload }) => {
          if (PetBroadcastSchema.safeParse(payload).success) void refresh();
        })
        .subscribe((state) => {
          if (state === 'SUBSCRIBED') void refresh();
        });
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void supabase.removeChannel(channel);
    };
  }, [petId, supabaseUrl, supabaseAnonKey, refresh]);

  // A running adventure turns into "back" by itself; tick once a minute.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const itemName = (id: string) => t(`collection.items.${id}` as MessageKey);
  const adventureName = (id: AdventureId) => t(`adventures.names.${id}` as MessageKey);
  const stageName = (s: string) => t(`pet.stages.${s}` as MessageKey);

  /** Runs one command with a stable idempotency key per action (retries reuse it). */
  async function run(action: string, call: (key: string) => Promise<ProgressCommandResponse>) {
    setBusy(true);
    setStatus(null);
    if (pending.current?.action !== action) {
      pending.current = { action, key: crypto.randomUUID() };
    }
    try {
      const res = await call(pending.current.key);
      pending.current = null;
      apply(res.progress);
      announce(res.unlocked);
    } catch (err) {
      // A lost response keeps its key: the retry replays the stored result.
      if (!(err instanceof ApiClientError && err.code === 'network')) pending.current = null;
      setStatus(progressErrorText(t, err, petName));
      void load();
    } finally {
      setBusy(false);
    }
  }

  function announce(unlocked: AchievementId[]) {
    if (unlocked.length === 0) return;
    setStatus(
      unlocked
        .map((id) =>
          t('collection.unlocked', { title: t(`collection.achievements.${id}` as MessageKey) }),
        )
        .join(' '),
    );
  }

  async function evolve() {
    setBusy(true);
    setStatus(null);
    try {
      if (pending.current?.action !== 'evolve') {
        pending.current = { action: 'evolve', key: crypto.randomUUID() };
      }
      const res = await api.petAction(petId, 'evolve', pending.current.key);
      pending.current = null;
      announce(res.unlocked as AchievementId[]);
      await load();
    } catch (err) {
      // A lost response keeps its key: the retry replays instead of evolving twice.
      if (!(err instanceof ApiClientError && err.code === 'network')) pending.current = null;
      setStatus(progressErrorText(t, err, petName));
    } finally {
      setBusy(false);
    }
  }

  const equip = (item: InventoryItemView, slot: InventorySlot | null) =>
    run(`equip:${item.itemId}:${slot ?? 'none'}`, (key) =>
      api.equipItem(petId, item.itemId, slot, key),
    );

  if (!data) {
    return (
      <p role="status" className="text-sm text-[var(--color-muted)]">
        {status ?? '…'}
      </p>
    );
  }

  const evolution = data.evolution;
  const active = data.adventures.active;
  const back = active ? new Date(active.endsAt).getTime() <= now : false;
  const home = data.inventory.find((i) => i.slot === 'home')?.itemId ?? null;
  const placed = Object.fromEntries(
    data.inventory
      .filter((i) => i.slot?.startsWith('deco_'))
      .map((i) => [i.slot as string, i.itemId]),
  );
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const duration = (m: number) =>
    m < 60 ? t('adventures.minutes', { minutes: m }) : t('adventures.hours', { hours: m / 60 });

  return (
    <div className="flex flex-col gap-6">
      <p role="status" aria-live="polite" className="min-h-5 text-sm">
        {status}
      </p>

      {evolution && (
        <Card>
          <h2 className="mb-2 font-semibold">{t('collection.evolutionTitle')}</h2>
          {evolution.nextStage === null ? (
            <p>{t('collection.evolutionDone', { name: petName })}</p>
          ) : evolution.ready ? (
            <div className="flex flex-wrap items-center gap-3">
              <p>
                {t('collection.evolutionReady', {
                  name: petName,
                  stage: stageName(evolution.nextStage),
                })}
              </p>
              <Button onClick={() => void evolve()} disabled={busy || active !== null}>
                {t('pet.evolve')}
              </Button>
            </div>
          ) : (
            <p>
              {t('collection.evolutionWaiting', {
                stage: stageName(evolution.nextStage),
                level: evolution.needsLevel ?? 1,
                days: (evolution.needsAgeDays ?? 0) + 1,
              })}
            </p>
          )}
          {evolution.formPreview && (
            <p className="mt-2 text-sm text-[var(--color-muted)]">
              {t('collection.evolutionForm', {
                name: petName,
                form: t(`pet.forms.${evolution.formPreview}` as MessageKey),
              })}
            </p>
          )}
        </Card>
      )}

      <Card>
        <h2 className="mb-1 font-semibold">{t('adventures.title')}</h2>
        <p className="mb-3 text-sm text-[var(--color-muted)]">
          {t('adventures.intro', { name: petName })}
        </p>
        {active ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--color-border)] px-4 py-3">
            <span>
              {back
                ? t('adventures.back', {
                    name: petName,
                    adventure: adventureName(active.adventureId),
                  })
                : t('adventures.away', {
                    name: petName,
                    adventure: adventureName(active.adventureId),
                    time: time(active.endsAt),
                  })}
            </span>
            {back && (
              <Button
                onClick={() => void run('claim', (key) => api.claimAdventure(petId, key))}
                disabled={busy}
              >
                {t('adventures.claim')}
              </Button>
            )}
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.adventures.available.map((a) => (
              <li
                key={a.id}
                className="flex flex-col gap-1 rounded-xl border border-[var(--color-border)] p-3 text-sm"
              >
                <span className="font-medium">
                  {adventureName(a.id)} · {duration(a.durationMinutes)}
                </span>
                <span className="text-[var(--color-muted)]">
                  {t('adventures.needs', { level: a.minLevel, stage: stageName(a.minStage) })}
                </span>
                <span className="text-[var(--color-muted)]">
                  {t('adventures.finds', { items: a.finds.map(itemName).join(', ') })}
                </span>
                <Button
                  className="mt-1 self-start"
                  onClick={() =>
                    void run(`start:${a.id}`, (key) => api.startAdventure(petId, a.id, key))
                  }
                  disabled={busy}
                >
                  {t('adventures.start')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {data.adventures.recent.length > 0 && (
          <>
            <h3 className="mt-4 mb-2 text-sm font-semibold">{t('adventures.recentTitle')}</h3>
            <ul className="flex flex-col gap-2 text-sm">
              {data.adventures.recent.map((r) => (
                <AdventureResult key={r.id} adventure={r} petName={petName} t={t} />
              ))}
            </ul>
          </>
        )}
      </Card>

      <Card>
        <h2 className="mb-1 font-semibold">{t('collection.homeTitle')}</h2>
        <p className="mb-3 text-sm text-[var(--color-muted)]">{t('collection.homeHint')}</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- generated inline SVG */}
        <img
          src={svgDataUrl(homeScene(home, placed))}
          alt={home ? itemName(home) : itemName('home_nest')}
          className="w-full max-w-md rounded-xl"
        />
        <div
          role="radiogroup"
          aria-label={t('collection.homeTitle')}
          className="mt-3 flex flex-wrap gap-2"
        >
          {DECORATION_SLOTS.map((s, i) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={spot === s}
              onClick={() => setSpot(s)}
              className={`rounded-lg border px-2 py-1 text-xs ${
                spot === s
                  ? 'border-[var(--color-accent)] ring-2 ring-[var(--color-accent)]'
                  : 'border-[var(--color-border)]'
              }`}
            >
              {t('collection.spot', { n: i + 1 })}
              {placed[s] ? ` · ${itemName(placed[s])}` : ''}
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold">{t('collection.inventoryTitle')}</h2>
        {data.inventory.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">{t('collection.inventoryEmpty')}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.inventory.map((item) => (
              <li
                key={item.itemId}
                className="flex items-center gap-3 rounded-xl border border-[var(--color-border)] p-3 text-sm"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- generated inline SVG */}
                <img src={svgDataUrl(itemPreview(item.itemId))} alt="" className="h-12 w-12" />
                <div className="flex flex-1 flex-col gap-1">
                  <span className="font-medium">
                    {itemName(item.itemId)}
                    {item.slot && (
                      <span className="ml-2 text-xs text-[var(--color-muted)]">
                        {item.kind === 'accessory' ? t('collection.worn') : t('collection.placed')}
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-[var(--color-muted)]">
                    {t(`collection.kinds.${item.kind}` as MessageKey)} ·{' '}
                    {t(`collection.rarity.${item.rarity}` as MessageKey)}
                  </span>
                  <ItemActions
                    item={item}
                    spot={spot}
                    busy={busy}
                    t={t}
                    onEquip={(slot) => void equip(item, slot)}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold">{t('collection.achievementsTitle')}</h2>
        <ul className="flex flex-col gap-2 text-sm">
          {data.achievements.map((a) => (
            <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-2">
              <span className={a.unlockedAt ? 'font-medium' : 'text-[var(--color-muted)]'}>
                {a.unlockedAt ? '★ ' : '☆ '}
                {t(`collection.achievements.${a.id}` as MessageKey)}
              </span>
              <span className="text-xs text-[var(--color-muted)]">
                {a.unlockedAt
                  ? a.reward && t('collection.reward', { item: itemName(a.reward) })
                  : t('collection.achievementProgress', {
                      progress: Math.min(a.progress, a.goal),
                      goal: a.goal,
                    })}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function ItemActions({
  item,
  spot,
  busy,
  t,
  onEquip,
}: {
  item: InventoryItemView;
  spot: DecoSlot;
  busy: boolean;
  t: ReturnType<typeof createTranslator>;
  onEquip: (slot: InventorySlot | null) => void;
}) {
  if (item.slot) {
    // The home theme cannot be emptied, only replaced by another home.
    if (item.kind === 'home') return null;
    return (
      <Button
        variant="secondary"
        className="self-start"
        onClick={() => onEquip(null)}
        disabled={busy}
      >
        {item.kind === 'accessory' ? t('collection.takeOff') : t('collection.putAway')}
      </Button>
    );
  }
  const target: InventorySlot =
    item.kind === 'home' ? 'home' : item.kind === 'decoration' ? spot : slotOf(item);
  const label =
    item.kind === 'home'
      ? t('collection.useHome')
      : item.kind === 'decoration'
        ? t('collection.place')
        : t('collection.wear');
  return (
    <Button
      variant="secondary"
      className="self-start"
      onClick={() => onEquip(target)}
      disabled={busy}
    >
      {label}
    </Button>
  );
}

const slotOf = (item: InventoryItemView): InventorySlot =>
  itemDefinition(item.itemId)?.slot ?? 'head';

function AdventureResult({
  adventure,
  petName,
  t,
}: {
  adventure: AdventureView;
  petName: string;
  t: ReturnType<typeof createTranslator>;
}) {
  const o = adventure.outcome;
  if (!o) return null;
  return (
    <li className="rounded-lg border border-[var(--color-border)] px-3 py-2">
      <span className="font-medium">
        {t(`adventures.names.${adventure.adventureId}` as MessageKey)}
      </span>
      {': '}
      {petName} {t(`adventures.stories.${o.story}` as MessageKey)}{' '}
      <span className="text-[var(--color-muted)]">
        {t('adventures.resultXp', { xp: o.xp })} ·{' '}
        {o.itemId && !o.duplicate
          ? t('adventures.resultItem', { item: t(`collection.items.${o.itemId}` as MessageKey) })
          : o.duplicate
            ? t('adventures.resultDuplicate')
            : t('adventures.resultNothing')}
      </span>
    </li>
  );
}
