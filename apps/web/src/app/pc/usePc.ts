'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { pcReadiness } from '@pet-agent/core';
import type { MessageKey } from '@pet-agent/i18n';
import { PC_TEXT_MAX, type DeviceView, type PcCommandView } from '@pet-agent/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { refusalKey } from './text';

/** Fallback next to the realtime hints, and only while something runs. */
const ACTIVE_POLL_MS = 2_500;
const DEVICES_POLL_MS = 30_000;
/** The chosen PC, for the chat and the page "PC" of this browser. */
const CHOSEN_KEY = 'pet-agent.pc';
const isActive = (c: PcCommandView) => c.status === 'pending' || c.status === 'running';

function savedChoice(): string | null {
  try {
    return localStorage.getItem(CHOSEN_KEY);
  } catch {
    return null; // storage is blocked: the first ready PC is used
  }
}

/** The user's Windows PC and its commands (ADR 0031), for the chat and the page "PC" (ADR 0036). */
export function usePc() {
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [pcs, setPcs] = useState<DeviceView[] | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [chosen, setChosen] = useState<string | null>(null);
  const [commands, setCommands] = useState<PcCommandView[]>([]);
  const [browser, setBrowser] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  // Answers may overtake each other: an older one never replaces a newer one.
  // Every other answer counts, so a slow connection still gets updates.
  const asked = useRef(0);
  const shown = useRef(0);

  const loadCommands = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const res = await api.listPcCommands();
      if (mine < shown.current) return;
      shown.current = mine;
      setCommands(res.commands);
      setBrowser(res.browser);
    } catch {
      /* the next hint or poll retries */
    }
  }, [api]);
  const loadPcs = useCallback(async () => {
    try {
      const res = await api.listDevices();
      setPcs(res.devices.filter((d) => d.platform === 'windows'));
      setNow(new Date());
    } catch {
      setError('errors.generic');
    }
  }, [api]);

  useEffect(() => {
    const load = () => {
      void loadPcs();
      void loadCommands();
    };
    const first = setTimeout(() => {
      setChosen(savedChoice());
      load();
    }, 0);
    const id = setInterval(load, DEVICES_POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [loadPcs, loadCommands]);

  const working = commands.some(isActive);
  useEffect(() => {
    if (!working) return;
    const id = setInterval(() => void loadCommands(), ACTIVE_POLL_MS);
    return () => clearInterval(id);
  }, [working, loadCommands]);

  const attempt = useCallback(
    async (task: () => Promise<unknown>): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        await task();
        return true;
      } catch (e) {
        setError(refusalKey(e instanceof ApiClientError ? e.message : null));
        return false;
      } finally {
        await loadCommands();
        setBusy(false);
      }
    },
    [loadCommands],
  );

  const ready = (d: DeviceView) => pcReadiness(d, now);
  const pc =
    pcs?.find((d) => d.id === chosen) ?? pcs?.find((d) => ready(d) === 'ready') ?? pcs?.[0] ?? null;
  const readiness = pc ? ready(pc) : null;
  const mine = commands.filter((c) => c.deviceId === pc?.id);
  const current = mine[0] && isActive(mine[0]) ? mine[0] : null;

  const choose = (id: string) => {
    setChosen(id);
    try {
      localStorage.setItem(CHOSEN_KEY, id);
    } catch {
      /* counts until the page is closed */
    }
  };

  /** Sends the user's own words to the PC; true once the server took them. */
  const run = async (text: string, conversationId?: string): Promise<boolean> => {
    if (!pc || readiness !== 'ready' || text.length > PC_TEXT_MAX) {
      setError(
        !pc
          ? 'pcRemote.none'
          : readiness !== 'ready'
            ? `pcRemote.error.${readiness === 'off' ? 'pc_remote_off' : 'pc_offline'}`
            : 'pcRemote.error.too_long',
      );
      return false;
    }
    return attempt(() => api.createPcCommand({ deviceId: pc.id, text, conversationId }));
  };

  return {
    pcs,
    pc,
    readiness,
    choose,
    /** Newest first. */
    commands: mine,
    current,
    browser,
    busy,
    error,
    clearError: () => setError(null),
    loadCommands,
    run,
    answer: (command: PcCommandView, approve: boolean) =>
      attempt(async () => {
        if (!command.question) return;
        await api.answerPcCommand(command.id, { questionId: command.question.id, approve });
      }),
    cancel: (command: PcCommandView) => attempt(() => api.cancelPcCommand(command.id)),
  };
}
export type Pc = ReturnType<typeof usePc>;
