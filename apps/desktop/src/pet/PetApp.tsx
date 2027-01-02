import type { MessageKey } from '@pet-agent/i18n';
import type { PetAnimationState } from '@pet-agent/protocol';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { onAutostartChanged, readAutostart, toggleAutostart } from '../lib/autostart';
import { applyAppearance } from '../lib/appearance';
import {
  isAway,
  isOverlayHidden,
  OPEN_SETTINGS_EVENT,
  SETTINGS_CHANGED_EVENT,
  type HubRequest,
} from '../lib/bridge';
import type { DesktopConfig } from '../lib/config';
import { t } from '../lib/i18n';
import { quitApp, showPanel, type LaunchOptions } from '../lib/native';
import { loadSettings, petWindowSize, saveSettings, type DesktopSettings } from '../lib/settings';
import { Sprite } from '../lib/Sprite';
import { popupPetMenu, syncTray } from '../lib/tray';
import { desktopActivity, useHub } from '../lib/use-hub';
import {
  applyWindowFlags,
  placePetWindow,
  rescalePetWindow,
  resizePetWindow,
  setTalkRoom,
  settleAfterMove,
} from '../lib/window-control';
import { canTalk, Talk, usePcNewer } from './Talk';

/** Pixels the pointer must travel before a press becomes a drag (not a click). */
const DRAG_THRESHOLD = 4;
/** How long a local reaction (greeting, poke) is shown; display only, never state. */
const REACTION_MS = 2400;
const BUBBLE_MS = 4000;
/** A second click within this time is a double click (panel), not the text field. */
const DOUBLE_CLICK_MS = 250;

/** The panel exists from the start, so it always hears the event. */
const openSettings = () => {
  void emitTo('panel', OPEN_SETTINGS_EVENT);
  void showPanel();
};

interface Props {
  config: DesktopConfig | null;
  launch: LaunchOptions;
}

export function PetApp({ config, launch }: Props) {
  const [settings, setSettings] = useState<DesktopSettings>(() => {
    const s = loadSettings(localStorage);
    return launch.performance ? { ...s, performance: launch.performance } : s;
  });
  const { state, handle } = useHub(config, launch.demo, settings.performance !== 'hidden');
  // The pet lives on another device right now: hide the overlay (phase 4).
  const away = isAway(state.presence);
  // Also hidden when the user withdrew the overlay permission for this desktop.
  const hidden = isOverlayHidden(state.presence);
  const [autostart, setAutostart] = useState(false);
  const [reaction, setReaction] = useState<PetAnimationState | null>('greeting');
  const [bubble, setBubble] = useState(false);
  const [hatching, setHatching] = useState(false);
  const [talking, setTalking] = useState(false);

  const update = useCallback((patch: Partial<DesktopSettings>) => {
    setSettings(applyAppearance(saveSettings(localStorage, patch)));
    void emitTo('panel', SETTINGS_CHANGED_EVENT);
  }, []);

  // Window flags and placement follow the settings.
  useEffect(() => {
    void applyWindowFlags(settings, hidden);
  }, [settings, hidden]);
  // First run: saved or default position. Later size changes keep the feet in place.
  const size = settings.size;
  const placed = useRef(false);
  useEffect(() => {
    const s = { ...loadSettings(localStorage), size };
    const done = placed.current ? resizePetWindow(s) : placePetWindow(s);
    placed.current = true;
    void done.then((pos) => {
      if (pos) saveSettings(localStorage, { position: pos });
    });
  }, [size]);

  // The panel changes settings in localStorage and tells us.
  useEffect(() => {
    const un = listen(SETTINGS_CHANGED_EVENT, () =>
      setSettings(applyAppearance(loadSettings(localStorage))),
    );
    return () => void un.then((f) => f());
  }, []);

  // Remember where the user dropped the pet; keep it on screen.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const un = getCurrentWindow().onMoved(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void settleAfterMove(loadSettings(localStorage)).then((pos) => {
          if (pos) saveSettings(localStorage, { position: pos });
        });
      }, 400);
    });
    // Monitor scale changed (moved to another screen): re-apply the logical size.
    const unScale = getCurrentWindow().onScaleChanged(() => {
      void rescalePetWindow(loadSettings(localStorage));
    });
    return () => {
      clearTimeout(timer);
      void un.then((f) => f());
      void unScale.then((f) => f());
    };
  }, []);

  // Tray: rebuilt whenever a checked state changes.
  useEffect(() => {
    void readAutostart().then((v) => setAutostart(v ?? false));
    const un = onAutostartChanged((v) => setAutostart(v ?? false));
    return () => void un.then((f) => f());
  }, []);
  useEffect(() => {
    void syncTray(settings, autostart, {
      openPanel: () => void showPanel(),
      openSettings,
      update,
      toggleAutostart: () => void toggleAutostart(),
      quit: () => void quitApp(),
      callHere: away ? () => void handle({ type: 'callHere' }) : null,
    });
  }, [settings, autostart, update, away, handle]);

  // Local, display-only reactions.
  useEffect(() => {
    if (!reaction) return;
    const id = setTimeout(() => setReaction(null), REACTION_MS);
    return () => clearTimeout(id);
  }, [reaction]);
  useEffect(() => {
    if (!bubble) return;
    const id = setTimeout(() => setBubble(false), BUBBLE_MS);
    return () => clearTimeout(id);
  }, [bubble]);
  const welcomeBack = state.pet?.welcomeBack ?? false;
  useEffect(() => {
    if (welcomeBack) setBubble(true);
  }, [welcomeBack]);

  const pet = state.pet;
  const isEgg = pet?.state.mode === 'egg';
  const asleep = pet?.state.mode === 'asleep';

  // The text field at the pet (ADR 0036).
  const pcNewer = usePcNewer(state);
  const talkable = canTalk(state, settings.pcControl);
  const open = talking && talkable && !hidden && settings.performance !== 'hidden';
  useEffect(() => {
    void setTalkRoom(loadSettings(localStorage), open);
  }, [open]);
  const closeTalk = useCallback(() => setTalking(false), []);
  const send = useCallback((req: HubRequest) => void handle(req), [handle]);
  const click = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(click.current), []);

  // Pointer: press + move = drag the window, click = poke and text field, double click = panel.
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  function onPointerDown(e: PointerEvent) {
    desktopActivity.touch();
    if (e.button !== 0) return;
    // Typing and scrolling an answer are not dragging.
    if (e.target instanceof Element && e.target.closest('.talk-form, .bubble-talk')) return;
    press.current = { x: e.screenX, y: e.screenY, dragging: false };
  }
  function onPointerMove(e: PointerEvent) {
    const p = press.current;
    if (!p || p.dragging) return;
    if (Math.hypot(e.screenX - p.x, e.screenY - p.y) >= DRAG_THRESHOLD) {
      p.dragging = true;
      void getCurrentWindow().startDragging();
    }
  }
  function onPointerUp() {
    const p = press.current;
    press.current = null;
    if (!p || p.dragging) return;
    setBubble(true);
    if (pet && pet.state.mode === 'awake') setReaction('happy');
    clearTimeout(click.current);
    click.current = setTimeout(() => setTalking(!open), DOUBLE_CLICK_MS);
  }

  // Hatching plays once after the hatch command.
  const prevMode = useRef(pet?.state.mode);
  useEffect(() => {
    if (prevMode.current === 'egg' && pet?.state.mode === 'awake') setHatching(true);
    prevMode.current = pet?.state.mode;
  }, [pet?.state.mode]);

  function onContextMenu(e: MouseEvent) {
    e.preventDefault();
    const items: { text: string; action: () => void }[] = [];
    // No pet actions while a command runs (the hub also refuses them).
    const canAct = pet !== null && !state.busy;
    if (canAct && isEgg)
      items.push({
        text: t('pet.hatch'),
        action: () => void handle({ type: 'action', action: 'hatch' }),
      });
    if (canAct && !isEgg && !asleep) {
      items.push({
        text: t('pet.feed'),
        action: () => void handle({ type: 'action', action: 'feed' }),
      });
      items.push({
        text: t('pet.play'),
        action: () => void handle({ type: 'action', action: 'play' }),
      });
    }
    if (canAct && !isEgg) {
      items.push({
        text: asleep ? t('pet.wake') : t('pet.sleep'),
        action: () => void handle({ type: 'action', action: asleep ? 'wake' : 'sleep' }),
      });
    }
    if (state.reading) {
      items.push({ text: t('chat.readStop'), action: () => void handle({ type: 'readStop' }) });
    }
    if (items.length) items.push({ text: '-', action: () => undefined });
    items.push({ text: t('desktop.openPanel'), action: () => void showPanel() });
    items.push({ text: t('nav.settings'), action: openSettings });
    items.push({ text: t('desktop.hidePet'), action: () => update({ performance: 'hidden' }) });
    void popupPetMenu(items);
  }

  // What to show.
  let animation: PetAnimationState = 'egg';
  let label = t('desktop.signInHint');
  let line = label;
  if (launch.demo) {
    animation = 'idle';
    label = line = t('desktop.demo');
  } else if (pet && state.presence.travel === 'arrive') {
    animation = 'greeting';
    label = line = t('presence.arrive', { name: pet.name });
  } else if (pet && state.presence.travel === 'depart') {
    animation = 'greeting';
    label = line = state.presence.elsewhere
      ? t('presence.depart', { name: pet.name, device: state.presence.elsewhere })
      : t('presence.away', { name: pet.name });
  } else if (pet) {
    const mood = t(`pet.moods.${pet.mood}` as MessageKey);
    animation = isEgg
      ? 'egg'
      : hatching
        ? 'hatching'
        : asleep
          ? pet.animation
          : (reaction ?? pet.animation);
    label = isEgg
      ? t('pet.eggHint', { name: pet.name })
      : t('pet.moodLine', { name: pet.name, mood });
    line = !isEgg && pet.welcomeBack ? t('pet.welcomeBack', { name: pet.name }) : label;
  } else if (state.auth === 'signedIn') {
    line = label = t('pet.onboardingTitle');
  }
  if (!config && !launch.demo) line = label = t('auth.notConfigured');

  const { width } = petWindowSize(settings.size);
  const spriteSize = Math.round(width * 0.9);
  const task = state.remote.running;
  const status = task
    ? t('desktop.pc.remote.running', { text: task })
    : state.status
      ? t(state.status.key as MessageKey, state.status.params)
      : null;

  return (
    <main
      className={`pet-stage ${state.presence.travel ? `travel-${state.presence.travel}` : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      // Pressing the pet must not take the focus out of the text field.
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
      onDoubleClick={(e) => {
        // Double click in the field selects a word.
        if (e.target instanceof Element && e.target.closest('.talk-form')) return;
        clearTimeout(click.current);
        void showPanel();
      }}
      onContextMenu={onContextMenu}
      onMouseEnter={() => setBubble(true)}
    >
      {open ? (
        <Talk
          hub={state}
          pcNewer={pcNewer}
          name={pet?.name ?? 'pet-agent'}
          line={status ?? line}
          send={send}
          close={closeTalk}
        />
      ) : (
        <p
          className={`bubble ${bubble || status || state.presence.travel ? 'bubble-on' : ''}`}
          role="status"
          aria-live="polite"
        >
          {status ?? line}
        </p>
      )}
      <Sprite
        speciesId={pet?.speciesId ?? 'sprout'}
        state={animation}
        label={label}
        size={spriteSize}
        still={settings.performance === 'reduced'}
        {...(pet ? { look: pet } : {})}
        onDone={() => setHatching(false)}
      />
    </main>
  );
}
