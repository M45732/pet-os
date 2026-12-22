import type { PetWidgetProps, SleepActivityProps } from '@pet-agent/core';
import type { LiveActivityFactory, Widget } from 'expo-widgets';

/**
 * Fallback for platforms without widgets (web, tests). Metro picks
 * PetWidget.ios.tsx / PetWidget.android.tsx on phones.
 */
export const petWidget: Widget<PetWidgetProps> | null = null;
export const sleepActivity: LiveActivityFactory<SleepActivityProps> | null = null;
