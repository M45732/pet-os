'use client';
import { createApiClient } from '@pet-agent/api-client';
import { createTranslator, type AppLocale, type MessageKey } from '@pet-agent/i18n';
import {
  GREETINGS,
  REPORT_REASONS,
  type Greeting,
  type ItemId,
  type ProgressResponse,
  type ReportReason,
  type SocialCommand,
  type SocialOverview,
  type SocialPerson,
  type SocialPetCard,
  type SocialVisitView,
} from '@pet-agent/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PetSprite } from '@/components/pet/PetSprite';
import { Button, Card, Input } from '@/components/ui';
import { socialErrorText } from '@/lib/social-text';

interface Props {
  locale: AppLocale;
  petName: string | null;
}

/** Friends page (phase 10): opt-in, friend codes, visits, play dates, gifts, block, report. */
export function FriendsManager({ locale, petName }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [data, setData] = useState<SocialOverview | null>(null);
  const [bag, setBag] = useState<ProgressResponse['inventory']>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [reporting, setReporting] = useState<string | null>(null);
  const pending = useRef<{ action: string; key: string } | null>(null);
  const name = petName ?? t('social.noPet');

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getSocial(), petName ? api.getProgress() : Promise.resolve(null)])
      .then(([social, progress]) => {
        if (cancelled) return;
        setData(social);
        if (progress) setBag(progress.inventory);
      })
      .catch((err: unknown) => {
        if (!cancelled) setStatus(socialErrorText(t, err, name));
      });
    return () => {
      cancelled = true;
    };
  }, [api, t, name, petName]);

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

  /** One command with a stable idempotency key per action (retries reuse it). */
  async function run(
    action: string,
    command: SocialCommand,
    done?: (o: SocialOverview) => string | null,
  ) {
    setBusy(true);
    setStatus(null);
    if (pending.current?.action !== action) pending.current = { action, key: crypto.randomUUID() };
    try {
      const res = await api.socialCommand(command, pending.current.key);
      pending.current = null;
      setData(res.overview);
      setStatus(done?.(res.overview) ?? null);
      if (command.type === 'pet.visit' && command.giftItemId) {
        setBag((b) => b.filter((i) => i.itemId !== command.giftItemId));
      }
    } catch (err) {
      setStatus(socialErrorText(t, err, name));
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return status ? <p role="status">{status}</p> : <p>…</p>;
  }

  const statusLine = status && (
    <p role="status" className="text-sm">
      {status}
    </p>
  );

  if (!data.profile) {
    return (
      <Card className="flex flex-col gap-3">
        <p>{t('social.off')}</p>
        <div>
          <Button disabled={busy} onClick={() => run('enable', { type: 'social.enable' })}>
            {t('social.enable')}
          </Button>
        </div>
        {statusLine}
      </Card>
    );
  }

  const suspended = data.restrictions.suspendedUntil;
  const gifts = bag.filter((i) => i.slot === null);

  return (
    <div className="flex flex-col gap-6">
      {statusLine}
      {data.paused && <p role="status">{t('social.paused')}</p>}
      {suspended && <p role="status">{t('social.suspended', { date: fmtDate(suspended) })}</p>}
      {data.restrictions.nameHidden && <p>{t('social.nameHiddenNotice')}</p>}

      <Card className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t('social.yourCode')}</h2>
        <p className="font-mono text-2xl tracking-widest">{data.profile.friendCode}</p>
        <p className="text-sm text-[var(--color-muted)]">{t('social.codeHint')}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => run('rotate', { type: 'social.rotate_code' })}
          >
            {t('social.rotate')}
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              if (confirming !== 'leave') return setConfirming('leave');
              setConfirming(null);
              void run('disable', { type: 'social.disable' });
            }}
          >
            {confirming === 'leave' ? t('social.disableConfirm') : t('social.disable')}
          </Button>
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t('social.addTitle')}</h2>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(`request:${code}`, { type: 'friend.request', code }, () => {
              setCode('');
              return t('social.requestSent');
            });
          }}
        >
          <div className="min-w-48 flex-1">
            <Input
              aria-label={t('social.codePlaceholder')}
              placeholder={t('social.codePlaceholder')}
              value={code}
              maxLength={12}
              autoComplete="off"
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy || code.trim().length < 8}>
            {t('social.send')}
          </Button>
        </form>
      </Card>

      {(data.incoming.length > 0 || data.outgoing.length > 0) && (
        <Card className="flex flex-col gap-3">
          {data.incoming.length > 0 && (
            <h2 className="text-xl font-semibold">{t('social.incoming')}</h2>
          )}
          {data.incoming.map((p) => (
            <PersonRow key={p.userId} person={p} t={t}>
              <Button
                disabled={busy}
                onClick={() =>
                  run(`accept:${p.userId}`, { type: 'friend.accept', userId: p.userId })
                }
              >
                {t('social.accept')}
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  run(`decline:${p.userId}`, { type: 'friend.decline', userId: p.userId })
                }
              >
                {t('social.decline')}
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => run(`block:${p.userId}`, { type: 'user.block', userId: p.userId })}
              >
                {t('social.block')}
              </Button>
            </PersonRow>
          ))}
          {data.outgoing.length > 0 && (
            <h2 className="text-xl font-semibold">{t('social.outgoing')}</h2>
          )}
          {data.outgoing.map((p) => (
            <PersonRow key={p.userId} person={p} t={t}>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  run(`decline:${p.userId}`, { type: 'friend.decline', userId: p.userId })
                }
              >
                {t('social.withdraw')}
              </Button>
            </PersonRow>
          ))}
        </Card>
      )}

      <Card className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">{t('social.friends')}</h2>
        {data.friends.length === 0 && <p>{t('social.noFriends')}</p>}
        {data.friends.map((p) => (
          <FriendRow
            key={p.userId}
            person={p}
            t={t}
            busy={busy}
            playedToday={data.playedToday.includes(p.userId)}
            gifts={gifts.map((g) => g.itemId)}
            confirming={confirming}
            setConfirming={setConfirming}
            reporting={reporting === p.userId}
            setReporting={(on) => setReporting(on ? p.userId : null)}
            onVisit={(kind, greeting, giftItemId) =>
              run(
                `visit:${p.userId}:${kind}:${greeting}:${giftItemId}`,
                {
                  type: 'pet.visit',
                  userId: p.userId,
                  kind,
                  greeting,
                  giftItemId,
                },
                (o) => {
                  const xp = o.visits[0]?.xp ?? 0;
                  return kind === 'play'
                    ? t('social.played', { name, xp })
                    : t('social.visited', { name });
                },
              )
            }
            onCommand={(action, command, done) => run(action, command, done)}
          />
        ))}
      </Card>

      <Card className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">
          {t('social.visitsTitle')}
          {data.unseen > 0 && (
            <span className="ml-2 text-sm font-normal">
              {t('social.unseen', { count: data.unseen })}
            </span>
          )}
        </h2>
        {data.visits.length === 0 && <p>{t('social.noVisits')}</p>}
        <ul className="flex flex-col gap-1 text-sm">
          {data.visits.map((v) => (
            <li key={v.id}>
              <VisitLine visit={v} t={t} date={fmtDate(v.createdAt)} />
            </li>
          ))}
        </ul>
      </Card>

      {data.blocked.length > 0 && (
        <Card className="flex flex-col gap-2">
          <h2 className="text-xl font-semibold">{t('social.blockedTitle')}</h2>
          {data.blocked.map((b) => (
            <div key={b.userId} className="flex flex-wrap items-center gap-3">
              <span>{t('social.blockedSince', { date: fmtDate(b.since) })}</span>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  run(`unblock:${b.userId}`, { type: 'user.unblock', userId: b.userId })
                }
              >
                {t('social.unblock')}
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => setReporting(reporting === b.userId ? null : b.userId)}
              >
                {t('social.report')}
              </Button>
              {reporting === b.userId && (
                <div className="w-full">
                  <ReportForm
                    userId={b.userId}
                    t={t}
                    busy={busy}
                    onCommand={(action, command, done) => run(action, command, done)}
                    onDone={() => setReporting(null)}
                  />
                </div>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

type T = ReturnType<typeof createTranslator>;

function cardName(t: T, pet: SocialPetCard | null): string {
  if (!pet) return t('social.noPet');
  return pet.name ?? t(`pet.species.${pet.speciesId}` as MessageKey);
}

function PetCardView({ pet, t }: { pet: SocialPetCard | null; t: T }) {
  if (!pet) return <span className="text-[var(--color-muted)]">{t('social.noPet')}</span>;
  return (
    <div className="flex items-center gap-3">
      <PetSprite
        speciesId={pet.speciesId}
        state="idle"
        size={64}
        label={cardName(t, pet)}
        look={{ stage: pet.stage, form: pet.form, appearance: pet.appearance }}
      />
      <div>
        <p className="font-medium">{pet.name ?? t('social.hiddenName')}</p>
        <p className="text-sm text-[var(--color-muted)]">
          {t(`pet.species.${pet.speciesId}` as MessageKey)} ·{' '}
          {t(`pet.stages.${pet.stage}` as MessageKey)} · {t('social.level', { level: pet.level })}
        </p>
      </div>
    </div>
  );
}

function PersonRow({
  person,
  t,
  children,
}: {
  person: SocialPerson;
  t: T;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <PetCardView pet={person.pet} t={t} />
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function FriendRow(props: {
  person: SocialPerson;
  t: T;
  busy: boolean;
  playedToday: boolean;
  gifts: ItemId[];
  confirming: string | null;
  setConfirming: (k: string | null) => void;
  reporting: boolean;
  setReporting: (on: boolean) => void;
  onVisit: (kind: 'visit' | 'play', greeting: Greeting, gift: ItemId | null) => void;
  onCommand: (action: string, command: SocialCommand, done?: () => string | null) => void;
}) {
  const { person: p, t, busy } = props;
  const [greeting, setGreeting] = useState<Greeting>('wave');
  const [gift, setGift] = useState<ItemId | ''>('');
  // A gift that left the bag (given away, worn) is no longer selected.
  const giftOrNull = gift !== '' && props.gifts.includes(gift) ? gift : null;
  const confirmKey = (what: string) => `${what}:${p.userId}`;
  const twoStep = (what: string, command: SocialCommand) => () => {
    if (props.confirming !== confirmKey(what)) return props.setConfirming(confirmKey(what));
    props.setConfirming(null);
    props.onCommand(confirmKey(what), command);
  };
  return (
    <div className="flex flex-col gap-3 border-t border-[var(--color-border)] pt-3 first:border-t-0 first:pt-0">
      <PetCardView pet={p.pet} t={t} />
      {p.pet && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col text-sm">
            {t('social.greeting')}
            <select
              className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-2"
              value={greeting}
              onChange={(e) => setGreeting(e.target.value as Greeting)}
            >
              {GREETINGS.map((g) => (
                <option key={g} value={g}>
                  {t(`social.greetings.${g}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-sm">
            {t('social.gift')}
            <select
              className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-2"
              value={giftOrNull ?? ''}
              onChange={(e) => setGift(e.target.value as ItemId | '')}
            >
              <option value="">{t('social.noGift')}</option>
              {props.gifts.map((g) => (
                <option key={g} value={g}>
                  {t(`collection.items.${g}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <Button disabled={busy} onClick={() => props.onVisit('visit', greeting, giftOrNull)}>
            {t('social.visit')}
          </Button>
          <Button
            variant="secondary"
            disabled={busy || props.playedToday}
            onClick={() => props.onVisit('play', greeting, giftOrNull)}
          >
            {props.playedToday ? t('social.playedToday') : t('social.play')}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2 text-sm">
        <Button
          variant="secondary"
          disabled={busy}
          onClick={twoStep('remove', { type: 'friend.remove', userId: p.userId })}
        >
          {props.confirming === confirmKey('remove')
            ? t('social.removeConfirm')
            : t('social.remove')}
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={twoStep('block', { type: 'user.block', userId: p.userId })}
        >
          {props.confirming === confirmKey('block') ? t('social.blockConfirm') : t('social.block')}
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => props.setReporting(!props.reporting)}
        >
          {t('social.report')}
        </Button>
      </div>
      {props.reporting && (
        <ReportForm
          userId={p.userId}
          t={t}
          busy={busy}
          onCommand={props.onCommand}
          onDone={() => props.setReporting(false)}
        />
      )}
    </div>
  );
}

/** Report form: for friends and for people the user blocked (blocking first must not end reporting). */
function ReportForm(props: {
  userId: string;
  t: T;
  busy: boolean;
  onCommand: (action: string, command: SocialCommand, done?: () => string | null) => void;
  onDone: () => void;
}) {
  const { userId, t, busy } = props;
  const [reason, setReason] = useState<ReportReason>('inappropriate_name');
  const [note, setNote] = useState('');
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        props.onCommand(
          `report:${userId}:${reason}:${note}`,
          {
            type: 'user.report',
            userId,
            reason,
            ...(note.trim() ? { note: note.trim() } : {}),
          },
          () => {
            props.onDone();
            return t('social.reportSent');
          },
        );
      }}
    >
      <h3 className="font-medium">{t('social.reportTitle')}</h3>
      <select
        aria-label={t('social.reportTitle')}
        className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-2"
        value={reason}
        onChange={(e) => setReason(e.target.value as ReportReason)}
      >
        {REPORT_REASONS.map((r) => (
          <option key={r} value={r}>
            {t(`social.reasons.${r}` as MessageKey)}
          </option>
        ))}
      </select>
      <Input
        aria-label={t('social.reportNote')}
        placeholder={t('social.reportNote')}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div>
        <Button type="submit" disabled={busy}>
          {t('social.report')}
        </Button>
      </div>
    </form>
  );
}

function VisitLine({ visit: v, t, date }: { visit: SocialVisitView; t: T; date: string }) {
  const other = v.pet ? cardName(t, v.pet) : t('social.someone');
  const head =
    v.direction === 'sent'
      ? t('social.visitSent', { name: other })
      : t('social.visitReceived', { name: other });
  const gift = v.giftItemId
    ? ` ${t('social.giftLine', { item: t(`collection.items.${v.giftItemId}` as MessageKey) })}`
    : '';
  return (
    <span>
      {date} · {head}: {t(`social.greetings.${v.greeting}` as MessageKey)}
      {gift}
      {v.xp > 0 ? ` (+${v.xp} XP)` : ''}
    </span>
  );
}
