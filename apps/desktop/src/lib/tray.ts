import { defaultWindowIcon } from '@tauri-apps/api/app';
import { CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu } from '@tauri-apps/api/menu';
import { TrayIcon } from '@tauri-apps/api/tray';
import { t } from './i18n';
import { PERFORMANCE_MODES, type DesktopSettings, type PerformanceMode } from './settings';

const TRAY_ID = 'pet-agent-tray';

export interface TrayHandlers {
  openPanel: () => void;
  openSettings: () => void;
  update: (patch: Partial<DesktopSettings>) => void;
  toggleAutostart: () => void;
  quit: () => void;
  /** Shown while the pet is on another device. */
  callHere: (() => void) | null;
}

const PERFORMANCE_LABEL: Record<PerformanceMode, Parameters<typeof t>[0]> = {
  off: 'desktop.performance.off',
  reduced: 'desktop.performance.reduced',
  hidden: 'desktop.performance.hidden',
};

async function buildMenu(s: DesktopSettings, autostart: boolean, h: TrayHandlers): Promise<Menu> {
  const performance = await Submenu.new({
    text: t('desktop.performance.title'),
    items: await Promise.all(
      PERFORMANCE_MODES.map((mode) =>
        CheckMenuItem.new({
          text: t(PERFORMANCE_LABEL[mode]),
          checked: s.performance === mode,
          action: () => h.update({ performance: mode }),
        }),
      ),
    ),
  });
  return Menu.new({
    items: [
      ...(h.callHere
        ? [await MenuItem.new({ text: t('devices.callHere'), action: h.callHere })]
        : []),
      await MenuItem.new({ text: t('desktop.openPanel'), action: h.openPanel }),
      await MenuItem.new({ text: t('nav.settings'), action: h.openSettings }),
      await PredefinedMenuItem.new({ item: 'Separator' }),
      await CheckMenuItem.new({
        text: t('desktop.alwaysOnTop'),
        checked: s.alwaysOnTop,
        action: () => h.update({ alwaysOnTop: !s.alwaysOnTop }),
      }),
      await CheckMenuItem.new({
        text: t('desktop.clickThrough'),
        checked: s.clickThrough,
        action: () => h.update({ clickThrough: !s.clickThrough }),
      }),
      performance,
      await CheckMenuItem.new({
        text: t('desktop.autostart'),
        checked: autostart,
        action: h.toggleAutostart,
      }),
      await PredefinedMenuItem.new({ item: 'Separator' }),
      await MenuItem.new({ text: t('desktop.quit'), action: h.quit }),
    ],
  });
}

// Calls are serialised so two quick updates never create two tray icons.
let queue: Promise<void> = Promise.resolve();

/** Creates the tray icon once and replaces its menu whenever settings change. */
export function syncTray(s: DesktopSettings, autostart: boolean, h: TrayHandlers): Promise<void> {
  queue = queue.then(() => applyTray(s, autostart, h)).catch(() => undefined);
  return queue;
}

async function applyTray(s: DesktopSettings, autostart: boolean, h: TrayHandlers) {
  const menu = await buildMenu(s, autostart, h);
  const existing = await TrayIcon.getById(TRAY_ID);
  if (existing) {
    await existing.setMenu(menu);
    return;
  }
  await TrayIcon.new({
    id: TRAY_ID,
    tooltip: 'pet-agent',
    icon: (await defaultWindowIcon()) ?? undefined,
    menu,
    showMenuOnLeftClick: false,
    action: (event) => {
      if (event.type === 'Click' && event.button === 'Left' && event.buttonState === 'Up') {
        h.openPanel();
      }
    },
  });
}

/** Native context menu on the pet (right click). */
export async function popupPetMenu(items: { text: string; action: () => void }[]) {
  const menu = await Menu.new({
    items: await Promise.all(
      items.map((i) =>
        i.text === '-'
          ? PredefinedMenuItem.new({ item: 'Separator' })
          : MenuItem.new({ text: i.text, action: i.action }),
      ),
    ),
  });
  await menu.popup();
}
