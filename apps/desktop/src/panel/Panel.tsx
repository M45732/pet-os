import type { MessageKey } from '@pet-agent/i18n';
import { NEED_KEYS, type PetAction } from '@pet-agent/protocol';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  onAutostartChanged,
  readAutostart,
  setAutostart as setAutostartEnabled,
} from '../lib/autostart';
import {
  HUB_REQUEST_EVENT,
  HUB_STATE_EVENT,
  HubStateSchema,
  INITIAL_HUB_STATE,
  SETTINGS_CHANGED_EVENT,
  type HubRequest,
  type HubState,
} from '../lib/bridge';
import { statusText, t } from '../lib/i18n';
import {
  PERFORMANCE_MODES,
  loadSettings,
  saveSettings,
  type DesktopSettings,
  type PetSize,
} from '../lib/settings';
import { Sprite } from '../lib/Sprite';
import { Chat } from './Chat';
import { ChatGpt, useChatGpt } from './ChatGpt';
import { PcControl } from './PcControl';
import { usePcRunner } from './usePcRunner';

const send = (req: HubRequest) => void emitTo('pet', HUB_REQUEST_EVENT, req);

/** The panel renders hub state and sends requests to the pet window (ADR 0015). */
export function Panel() {
  const [hub, setHub] = useState<HubState>(INITIAL_HUB_STATE);
  const [settings, setSettings] = useState<DesktopSettings>(() => loadSettings(localStorage));

  const chatgpt = useChatGpt(true);
  const runner = usePcRunner(chatgpt, hub);

  useEffect(() => {
    const unState = listen<unknown>(HUB_STATE_EVENT, ({ payload }) => {
      const parsed = HubStateSchema.safeParse(payload);
      if (parsed.success) setHub(parsed.data);
    });
    const unSettings = listen(SETTINGS_CHANGED_EVENT, () =>
      setSettings(loadSettings(localStorage)),
    );
    send({ type: 'sync' });
    return () => {
      void unState.then((f) => f());
      void unSettings.then((f) => f());
    };
  }, []);

  const update = useCallback((patch: Partial<DesktopSettings>) => {
    setSettings(saveSettings(localStorage, patch));
    void emitTo('pet', SETTINGS_CHANGED_EVENT);
  }, []);

  return (
    <main className="panel">
      <header className="panel-header">
        <h1>{hub.pet?.name ?? 'pet-agent'}</h1>
        {hub.auth === 'signedIn' && (
          <span className={`pill ${hub.live ? 'pill-live' : ''}`}>
            {hub.live ? t('pet.live') : t('pet.offline')}
          </span>
        )}
      </header>
      <PetSection hub={hub} />
      {((hub.pet && hub.chat) || settings.pcControl) && (
        <Chat
          key={hub.pet?.id ?? 'pc'}
          hub={hub}
          pcControl={settings.pcControl}
          runner={runner}
          send={send}
        />
      )}
      <ChatGpt
        chatgpt={chatgpt}
        settings={settings}
        update={update}
        // While a task runs, the ChatGPT account and model stay as they are.
        running={runner.run?.busy ?? false}
        replies={
          hub.chat && {
            on: settings.chatReplies && hub.chat.viaDesktop,
            busy: hub.chat.busy || !hub.chat.loaded,
          }
        }
        setReplies={(on) => {
          update({ chatReplies: on });
          send({ type: 'chatReplies', on });
        }}
      />
      <PcControl hub={hub} settings={settings} update={update} chatgpt={chatgpt} runner={runner} />
      <SettingsSection settings={settings} update={update} />
      {hub.auth === 'signedIn' && (
        <section className="card">
          <h2>{t('nav.account')}</h2>
          {hub.email && <p className="muted">{hub.email}</p>}
          <button className="btn btn-secondary" onClick={() => send({ type: 'signOut' })}>
            {t('nav.signOut')}
          </button>
        </section>
      )}
    </main>
  );
}

function PetSection({ hub }: { hub: HubState }) {
  const status = statusText(hub.status);
  const statusLine = (
    <p role="status" aria-live="polite" className="status">
      {status}
    </p>
  );

  if (hub.demo) return <Card>{t('desktop.demo')}</Card>;
  if (!hub.configured) return <Card>{t('auth.notConfigured')}</Card>;
  if (hub.auth === 'loading') return <Card>{t('desktop.loading')}</Card>;
  if (hub.auth === 'signedOut' || hub.auth === 'codeSent') {
    return (
      <Card>
        <SignIn hub={hub} />
        {statusLine}
      </Card>
    );
  }
  if (!hub.loaded) return <Card>{t('desktop.loading')}</Card>;
  if (!hub.pet) {
    return (
      <Card>
        <CreatePet busy={hub.busy} />
        {statusLine}
      </Card>
    );
  }

  const pet = hub.pet;
  const isEgg = pet.state.mode === 'egg';
  const asleep = pet.state.mode === 'asleep';
  const mood = t(`pet.moods.${pet.mood}` as MessageKey);
  const line = isEgg
    ? t('pet.eggHint', { name: pet.name })
    : t('pet.moodLine', { name: pet.name, mood });
  const act = (action: PetAction) => send({ type: 'action', action });
  const presence = hub.presence;
  const presenceLine =
    presence.role === 'primary'
      ? t('presence.here', { name: pet.name })
      : presence.elsewhere
        ? t('presence.elsewhere', { name: pet.name, device: presence.elsewhere })
        : presence.session === 'online'
          ? t('presence.home', { name: pet.name })
          : null;

  return (
    <Card>
      {presenceLine && (
        <div className="presence">
          <p>{presenceLine}</p>
          {presence.role !== 'primary' && presence.session === 'online' && (
            <button className="btn btn-secondary" onClick={() => send({ type: 'callHere' })}>
              {t('devices.callHere')}
            </button>
          )}
          {presence.mode === 'manual' && (
            <button className="btn btn-secondary" onClick={() => send({ type: 'presenceAuto' })}>
              {t('devices.automatic')}
            </button>
          )}
        </div>
      )}
      <div className="pet-preview">
        <Sprite
          speciesId={pet.speciesId}
          state={isEgg ? 'egg' : pet.animation}
          look={pet}
          label={line}
          size={120}
        />
        <p>{line}</p>
      </div>
      <div className="actions">
        {isEgg ? (
          <button className="btn" disabled={hub.busy} onClick={() => act('hatch')}>
            {t('pet.hatch')}
          </button>
        ) : (
          <>
            <button className="btn" disabled={hub.busy || asleep} onClick={() => act('feed')}>
              {t('pet.feed')}
            </button>
            <button className="btn" disabled={hub.busy || asleep} onClick={() => act('play')}>
              {t('pet.play')}
            </button>
            <button
              className="btn btn-secondary"
              disabled={hub.busy}
              onClick={() => act(asleep ? 'wake' : 'sleep')}
            >
              {asleep ? t('pet.wake') : t('pet.sleep')}
            </button>
          </>
        )}
      </div>
      {statusLine}
      {!isEgg && (
        <div className="meters">
          <div className="meters-head">
            <strong>{t('pet.level', { level: pet.level })}</strong>
            <span className="muted">{t('pet.xp', { xp: pet.xp, next: pet.xpForNextLevel })}</span>
          </div>
          <Meter label={t('pet.wellbeing')} value={pet.wellbeing} />
          {NEED_KEYS.map((k) => (
            <Meter
              key={k}
              label={t(`pet.needs.${k}` as MessageKey)}
              value={Math.round(pet.state.needs[k])}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

function SignIn({ hub }: { hub: HubState }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  if (hub.auth === 'codeSent') {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      if (/^\d{6}$/.test(code.trim())) send({ type: 'verify', code: code.trim() });
    };
    return (
      <form onSubmit={submit} className="form">
        <h2>{t('auth.title')}</h2>
        <p>{t(hub.codeMailed ? 'auth.codeSent' : 'auth.enterCode', { email: hub.email ?? '' })}</p>
        <label>
          {t('auth.codeLabel')}
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
          />
        </label>
        <button className="btn" disabled={hub.busy}>
          {t('auth.verify')}
        </button>
        <button type="button" className="link" onClick={() => send({ type: 'changeEmail' })}>
          {t('auth.changeEmail')}
        </button>
      </form>
    );
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // Two submit buttons, so the address is checked in both cases.
    const { submitter } = e.nativeEvent as SubmitEvent;
    const have = submitter?.getAttribute('value') === 'haveCode';
    send({ type: have ? 'haveCode' : 'sendCode', email: email.trim() });
  };
  return (
    <form onSubmit={submit} className="form">
      <h2>{t('auth.title')}</h2>
      <label>
        {t('auth.emailLabel')}
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t('auth.emailPlaceholder')}
          autoComplete="email"
          required
        />
      </label>
      <button className="btn" disabled={hub.busy}>
        {t('auth.sendCode')}
      </button>
      <button className="link" value="haveCode" disabled={hub.busy}>
        {t('auth.haveCode')}
      </button>
      <p className="muted small">{t('auth.haveCodeHint')}</p>
    </form>
  );
}

function CreatePet({ busy }: { busy: boolean }) {
  const [name, setName] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) send({ type: 'create', name: name.trim() });
  };
  return (
    <form onSubmit={submit} className="form">
      <h2>{t('pet.onboardingTitle')}</h2>
      <p className="muted">{t('pet.onboardingBody')}</p>
      <label>
        {t('pet.nameLabel')}
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('pet.namePlaceholder')}
          maxLength={30}
          required
        />
      </label>
      <button className="btn" disabled={busy || !name.trim()}>
        {t('pet.create')}
      </button>
    </form>
  );
}

const SIZE_LABEL: Record<PetSize, MessageKey> = {
  small: 'desktop.size.small',
  medium: 'desktop.size.medium',
  large: 'desktop.size.large',
};

function SettingsSection({
  settings,
  update,
}: {
  settings: DesktopSettings;
  update: (patch: Partial<DesktopSettings>) => void;
}) {
  const [autostart, setAutostart] = useState<boolean | null>(null);
  useEffect(() => {
    void readAutostart().then(setAutostart);
    const un = onAutostartChanged(setAutostart);
    return () => void un.then((f) => f());
  }, []);

  return (
    <section className="card">
      <h2>{t('desktop.settings')}</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.alwaysOnTop}
          onChange={(e) => update({ alwaysOnTop: e.target.checked })}
        />
        {t('desktop.alwaysOnTop')}
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.clickThrough}
          onChange={(e) => update({ clickThrough: e.target.checked })}
        />
        {t('desktop.clickThrough')}
      </label>
      <p className="muted small">{t('desktop.clickThroughHint')}</p>
      <label className="check">
        <input
          type="checkbox"
          checked={autostart ?? false}
          disabled={autostart === null}
          onChange={(e) => void setAutostartEnabled(e.target.checked)}
        />
        {t('desktop.autostart')}
      </label>
      <fieldset>
        <legend>{t('desktop.performance.title')}</legend>
        {PERFORMANCE_MODES.map((mode) => (
          <label key={mode} className="check">
            <input
              type="radio"
              name="performance"
              checked={settings.performance === mode}
              onChange={() => update({ performance: mode })}
            />
            {t(`desktop.performance.${mode}` as MessageKey)}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{t('desktop.size.title')}</legend>
        {(Object.keys(SIZE_LABEL) as PetSize[]).map((size) => (
          <label key={size} className="check">
            <input
              type="radio"
              name="size"
              checked={settings.size === size}
              onChange={() => update({ size })}
            />
            {t(SIZE_LABEL[size])}
          </label>
        ))}
      </fieldset>
    </section>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <section className="card">{children}</section>;
}

function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div className="meter">
      <span>{label}</span>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="meter-track"
      >
        <div className="meter-fill" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}
