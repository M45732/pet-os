import { requireOptionalNativeModule } from 'expo';

/**
 * JS side of the local Android module `PetSystem` (modules/pet-system/android).
 * Null on iOS, in Expo Go and on the web: callers show "not available".
 */
export type NotificationCategory = 'message' | 'email' | 'calendar' | 'call' | 'other';

export interface PetSystemModule {
  canDrawOverlays(): boolean;
  openOverlaySettings(): void;
  /** Starts the floating pet; false without the system permission. Call in the foreground. */
  startOverlay(title: string, line: string, asleep: boolean, visible: boolean): boolean;
  /** Updates the running overlay; false when it is not running. */
  updateOverlay(title: string, line: string, asleep: boolean, visible: boolean): boolean;
  stopOverlay(): void;
  isOverlayRunning(): boolean;
  hasNotificationAccess(): boolean;
  openNotificationAccessSettings(): void;
  setNotificationCounting(enabled: boolean): void;
  notificationCounts(): Record<NotificationCategory, number>;
  clearNotificationCounts(): void;
}

export const PetSystem = requireOptionalNativeModule<PetSystemModule>('PetSystem');
