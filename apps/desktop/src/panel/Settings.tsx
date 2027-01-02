import { ApiClientError } from '@pet-agent/api-client';
import { MINIMUM_AGE, type MeResponse } from '@pet-agent/protocol';
import {
  AccountForms,
  AiSettingsPanel,
  DevicesManager,
  MemoriesManager,
  SkillsManager,
  type SettingsApi,
} from '@pet-agent/settings-ui';
import { Button, Card } from '@pet-agent/settings-ui/ui';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { HubState } from '../lib/bridge';
import { locale, t } from '../lib/i18n';
import { openWebPage } from '../lib/native';
import {
  createPanelApi,
  PANEL_API_REQUEST_EVENT,
  PANEL_API_RESPONSE_EVENT,
} from '../lib/panel-api';
import type { DesktopSettings } from '../lib/settings';
import { AppSettings } from './AppSettings';

const PAGES = [
  { id: 'app', title: 'desktop.settings', hint: 'desktop.pages.app', needs: null },
  { id: 'voice', title: 'desktop.voice.title', hint: 'desktop.pages.voice', needs: null },
  { id: 'chatgpt', title: 'desktop.ai.title', hint: 'desktop.pages.chatgpt', needs: null },
  { id: 'pc', title: 'desktop.pc.title', hint: 'desktop.pages.pc', needs: null },
  { id: 'ai', title: 'ai.title', hint: 'desktop.pages.ai', needs: 'account' },
  { id: 'memories', title: 'memories.title', hint: 'desktop.pages.memories', needs: 'pet' },
  { id: 'skills', title: 'skills.title', hint: 'desktop.pages.skills', needs: 'pet' },
  { id: 'devices', title: 'devices.title', hint: 'desktop.pages.devices', needs: 'account' },
  { id: 'account', title: 'account.title', hint: 'desktop.pages.account', needs: 'account' },
] as const;
export type SettingsPage = (typeof PAGES)[number]['id'];

/** The API client of the panel: the pet window makes the calls (ADR 0039). */
function usePanelApi(): SettingsApi {
  const link = useMemo(
    () => createPanelApi((req) => void emitTo('pet', PANEL_API_REQUEST_EVENT, req)),
    [],
  );
  useEffect(() => {
    const un = listen<unknown>(PANEL_API_RESPONSE_EVENT, ({ payload }) => link.receive(payload));
    return () => void un.then((f) => f());
  }, [link]);
  return link.api;
}

export function Settings({
  hub,
  settings,
  update,
  page,
  setPage,
  signOut,
  chatgpt,
  voice,
  pc,
}: {
  hub: HubState;
  settings: DesktopSettings;
  update: (patch: Partial<DesktopSettings>) => void;
  page: SettingsPage | 'list' | null;
  setPage: (page: SettingsPage | 'list') => void;
  signOut: () => void;
  /** These stay mounted: they can wait for a browser, a download or a native question. */
  chatgpt: ReactNode;
  voice: ReactNode;
  pc: ReactNode;
}) {
  const api = usePanelApi();
  const { pet } = hub;
  const signedIn = hub.auth === 'signedIn';
  const pages = PAGES.filter(
    (p) => p.needs === null || (signedIn && (p.needs === 'account' || pet !== null)),
  );
  const open = pages.find((p) => p.id === page);
  // Signed out while a page of the account was open: back to the list.
  const list = page !== null && !open;

  return (
    <>
      {list && (
        <section className="card">
          <ul className="settings-list">
            {pages.map((p) => (
              <li key={p.id}>
                <button onClick={() => setPage(p.id)}>
                  <span>
                    <span>{t(p.title)}</span>
                    <span className="muted small">{t(p.hint)}</span>
                  </span>
                  <span aria-hidden>›</span>
                </button>
              </li>
            ))}
          </ul>
          {!signedIn && !hub.demo && <p className="muted small">{t('desktop.pages.signIn')}</p>}
        </section>
      )}
      {open && (
        <button className="link" onClick={() => setPage('list')}>
          ‹ {t('desktop.pages.back')}
        </button>
      )}
      <div hidden={open?.id !== 'chatgpt'}>{chatgpt}</div>
      <div hidden={open?.id !== 'voice'}>{voice}</div>
      <div hidden={open?.id !== 'pc'}>{pc}</div>
      {open?.id === 'app' && <AppSettings settings={settings} update={update} />}
      {open && open.needs !== null && (
        // Another account or language starts the page again.
        <div className="settings-ui panel-page" key={`${hub.email}:${locale}`}>
          <h2>{t(open.title)}</h2>
          {open.id === 'ai' && (
            <AiSettingsPanel api={api} locale={locale} petName={pet?.name ?? null} />
          )}
          {open.id === 'memories' && pet && (
            <>
              <p className="muted">{t('memories.intro', { name: pet.name })}</p>
              <MemoriesManager api={api} locale={locale} petId={pet.id} petName={pet.name} />
            </>
          )}
          {open.id === 'skills' && pet && (
            <>
              <p className="muted">{t('skills.intro', { name: pet.name })}</p>
              <SkillsManager
                api={api}
                locale={locale}
                petName={pet.name}
                connect={() => openWebPage('skills')}
                inBrowser
              />
            </>
          )}
          {open.id === 'devices' && (
            <>
              <p className="muted">{t('devices.intro')}</p>
              <DevicesManager
                api={api}
                locale={locale}
                selfId={hub.presence.deviceId}
                revoked={hub.presence.session === 'revoked'}
                presenceKey={JSON.stringify(hub.presence)}
              >
                <SignInCodeLink />
              </DevicesManager>
            </>
          )}
          {open.id === 'account' && <AccountPage api={api} email={hub.email} signOut={signOut} />}
        </div>
      )}
    </>
  );
}

/** Codes come only from the web app (ADR 0030), so this opens its page. */
function SignInCodeLink() {
  const [failed, setFailed] = useState(false);
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{t('devices.signInTitle')}</h2>
      <p className="text-sm text-[var(--color-muted)]">{t('devices.signInInBrowser')}</p>
      {failed && <p role="alert">{t('errors.generic')}</p>}
      <div>
        <Button
          variant="secondary"
          onClick={() => {
            setFailed(false);
            openWebPage('devices').catch(() => setFailed(true));
          }}
        >
          {t('devices.signInOpenBrowser')}
        </Button>
      </div>
    </Card>
  );
}

function AccountPage({
  api,
  email,
  signOut,
}: {
  api: SettingsApi;
  email: string | null;
  signOut: () => void;
}) {
  // The form appears only with the stored values: saving empty ones would overwrite them.
  const [me, setMe] = useState<MeResponse | null>(null);
  const [failed, setFailed] = useState<'errors.unauthorized' | 'errors.generic' | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    api.getMe().then(
      (res) => {
        if (!cancelled) setMe(res);
      },
      (e: unknown) => {
        if (cancelled) return;
        const unauthorized = e instanceof ApiClientError && e.code === 'unauthorized';
        setFailed(unauthorized ? 'errors.unauthorized' : 'errors.generic');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, attempt]);

  return (
    <>
      <div className="presence">
        <p className="muted">{email}</p>
        <button className="btn btn-secondary" onClick={signOut}>
          {t('nav.signOut')}
        </button>
      </div>
      {me ? (
        <AccountForms
          api={api}
          locale={locale}
          minimumAge={MINIMUM_AGE}
          initial={{
            displayName: me.profile.displayName ?? '',
            birthYear: me.profile.birthYear,
            locale: me.profile.locale,
          }}
        />
      ) : failed ? (
        <div role="alert">
          <p>{t(failed)}</p>
          <button
            className="btn btn-secondary"
            onClick={() => {
              setFailed(null);
              setAttempt((n) => n + 1);
            }}
          >
            {t('account.retry')}
          </button>
        </div>
      ) : (
        <p className="muted">{t('desktop.loading')}</p>
      )}
    </>
  );
}
