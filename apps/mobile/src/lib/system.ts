import {
  petWidgetProps,
  petWidgetTimeline,
  sleepActivityProps,
  type WidgetContext,
  type WidgetTranslate,
} from '@pet-agent/core';
import type { MessageKey } from '@pet-agent/i18n';
import type { Capability, DeviceView, PetView } from '@pet-agent/protocol';
import { requireOptionalNativeModule } from 'expo';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { PetSystem } from '../../modules/pet-system';
import type * as WidgetModuleNs from '../widgets/PetWidget';
import { t } from './i18n';

type WidgetModule = typeof WidgetModuleNs;
// expo-widgets needs its native module as soon as it is imported; Expo Go and old
// builds lack it, so the widget code is loaded only when the module exists.
const widgets: WidgetModule | null = requireOptionalNativeModule('ExpoWidgets')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('../widgets/PetWidget') as WidgetModule)
  : null;
const petWidget = widgets?.petWidget ?? null;
const sleepActivity = widgets?.sleepActivity ?? null;

/**
 * System integration (phase 6, docs/MOBILE_CAPABILITIES.md): widgets, the
 * sleeping-pet Live Activity, a local wake-up reminder, the Android overlay and
 * the Android notification counter. Every feature needs both the system's
 * permission and the pet permission of this device (devices screen / system
 * screen); without either it is off. Nothing here sends data to the server.
 */

const translate: WidgetTranslate = (key, params) => t(key as MessageKey, params);
const WAKE_NOTIFICATION_ID = 'pet-wake';
const REFRESH_MS = 15 * 60_000;

/** What this build of the app can do (reported with every heartbeat). */
export function nativeCapabilities(): Capability[] {
  const caps: Capability[] = ['render.pet', 'input.touch', 'action.show_notification'];
  if (petWidget) caps.push('render.widget');
  if (sleepActivity) caps.push('render.live_activity');
  if (PetSystem) caps.push('render.overlay', 'sensor.notifications');
  return caps;
}

export interface SystemContext {
  pet: PetView | null;
  /** This device as the server sees it (permissions), null before the first heartbeat. */
  self: DeviceView | null;
  primaryId: string | null;
  otherName: string | null;
  /** This device is primary and its presence lease is still valid. */
  holdsPet: boolean;
}

const allowed = (self: DeviceView | null, cap: Capability) => self?.permissions[cap] === true;

let last: SystemContext | null = null;
let lastKey = '';
let lastAt = 0;
let appStateHooked = false;
/** Bumped by every reminder update and by sign-out; older updates stop. */
let reminderGeneration = 0;
let reminderQueue: Promise<void> = Promise.resolve();

function hookAppState() {
  if (appStateHooked) return;
  appStateHooked = true;
  // The overlay shows while the app is in the background and hides while it is open.
  // Back in the app, system permissions may have changed in the settings: sync everything.
  AppState.addEventListener('change', (state) => {
    if (state === 'active') refreshSystem();
    else if (last) syncOverlay(last);
  });
}

/** Sync again now, e.g. after a system permission was granted. */
export function refreshSystem() {
  if (!last) return;
  lastKey = '';
  syncSystem(last);
}

/** Apply the current pet and permissions to everything outside the app. */
export function syncSystem(ctx: SystemContext, now = new Date()) {
  last = ctx;
  hookAppState();
  const key = JSON.stringify([
    ctx.pet?.id,
    ctx.pet?.stateVersion,
    ctx.self?.permissions,
    ctx.primaryId,
    ctx.otherName,
    ctx.holdsPet,
  ]);
  syncOverlay(ctx);
  syncNotificationCounting(ctx);
  if (key === lastKey && now.getTime() - lastAt < REFRESH_MS) return;
  lastKey = key;
  lastAt = now.getTime();
  const wctx: WidgetContext = {
    t: translate,
    elsewhereOn: ctx.primaryId && ctx.primaryId !== ctx.self?.id ? ctx.otherName : null,
    away: !!ctx.primaryId && !!ctx.self && ctx.primaryId !== ctx.self.id,
  };
  syncWidget(ctx, now, wctx);
  syncSleepActivity(ctx, now, wctx);
  const gen = ++reminderGeneration;
  reminderQueue = reminderQueue.then(() => syncWakeReminder(ctx, now, wctx, gen));
}

function syncWidget(ctx: SystemContext, now: Date, wctx: WidgetContext) {
  if (!petWidget) return;
  // Without the pet permission the widget shows a neutral placeholder, no pet data.
  const pet = allowed(ctx.self, 'render.widget') ? ctx.pet : null;
  try {
    if (Platform.OS === 'ios') {
      petWidget.updateTimeline(petWidgetTimeline(pet, now, wctx));
    } else {
      petWidget.updateSnapshot(petWidgetProps(pet, now, wctx));
    }
  } catch {
    /* widget extension missing (Expo Go, old build): nothing to update */
  }
}

function syncSleepActivity(ctx: SystemContext, now: Date, wctx: WidgetContext) {
  if (!sleepActivity) return;
  try {
    const props = allowed(ctx.self, 'render.live_activity')
      ? sleepActivityProps(ctx.pet, now, wctx)
      : null;
    const running = sleepActivity.getInstances();
    if (!props) {
      for (const a of running) void a.end('immediate');
      return;
    }
    // From the predicted wake-up on, the activity shows that the pet may be awake.
    const stale = new Date(props.wakeAt ? Date.parse(props.wakeAt) : now.getTime() + REFRESH_MS);
    const [first, ...rest] = running;
    for (const a of rest) void a.end('immediate');
    if (first) void first.update(props, stale);
    else sleepActivity.start(props, props.url, stale);
  } catch {
    /* Live Activities disabled by the user in iOS settings */
  }
}

async function syncWakeReminder(
  ctx: SystemContext,
  now: Date,
  wctx: WidgetContext,
  gen: number,
): Promise<void> {
  // Updates run one after another; a newer update or sign-out makes this one stale.
  if (gen !== reminderGeneration) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(WAKE_NOTIFICATION_ID);
    if (!allowed(ctx.self, 'action.show_notification')) return;
    const { granted } = await Notifications.getPermissionsAsync();
    if (!granted || gen !== reminderGeneration) return;
    const sleep = sleepActivityProps(ctx.pet, now, wctx);
    if (!sleep?.wakeAt) return;
    await Notifications.scheduleNotificationAsync({
      identifier: WAKE_NOTIFICATION_ID,
      content: {
        title: t('system.localNotifications.wakeTitle', { name: sleep.name }),
        body: t('system.localNotifications.wakeBody', { name: sleep.name }),
        data: { url: sleep.url },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(sleep.wakeAt),
      },
    });
  } catch {
    /* notifications unavailable */
  }
}

function syncOverlay(ctx: SystemContext) {
  if (!PetSystem) return;
  try {
    const pet = ctx.pet;
    const want =
      !!pet &&
      pet.state.mode !== 'egg' &&
      allowed(ctx.self, 'render.overlay') &&
      !!ctx.self &&
      ctx.primaryId === ctx.self.id &&
      ctx.holdsPet &&
      PetSystem.canDrawOverlays();
    if (!want || !pet) {
      if (PetSystem.isOverlayRunning()) PetSystem.stopOverlay();
      return;
    }
    const line = petWidgetProps(pet, new Date(), { t: translate }).line;
    const asleep = pet.state.mode === 'asleep';
    const foreground = AppState.currentState === 'active';
    if (!PetSystem.updateOverlay(pet.name, line, asleep, !foreground) && foreground) {
      // Android allows starting the service only while the app is open.
      PetSystem.startOverlay(pet.name, line, asleep, false);
    }
  } catch {
    /* permission revoked in system settings meanwhile */
  }
}

function syncNotificationCounting(ctx: SystemContext) {
  // Before the first heartbeat the permission is unknown: keep today's counts as they are.
  if (!PetSystem || !ctx.self) return;
  try {
    PetSystem.setNotificationCounting(
      allowed(ctx.self, 'sensor.notifications') && PetSystem.hasNotificationAccess(),
    );
  } catch {
    /* ignore */
  }
}

/** Sign-out: nothing about the pet may stay outside the app. */
export function clearSystem() {
  last = null;
  reminderGeneration++;
  lastKey = '';
  try {
    petWidget?.updateSnapshot(petWidgetProps(null, new Date(), { t: translate }));
    for (const a of sleepActivity?.getInstances() ?? []) void a.end('immediate');
    if (PetSystem?.isOverlayRunning()) PetSystem.stopOverlay();
    PetSystem?.setNotificationCounting(false);
  } catch {
    /* ignore */
  }
  // Queued after any running reminder update, so nothing can schedule it again.
  reminderQueue = reminderQueue.then(() =>
    Notifications.cancelScheduledNotificationAsync(WAKE_NOTIFICATION_ID).catch(() => undefined),
  );
}
