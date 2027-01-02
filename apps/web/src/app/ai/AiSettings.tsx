'use client';
import { AiSettingsPanel } from '@pet-agent/settings-ui';
import type { ComponentProps } from 'react';
import { browserApi } from '@/lib/api/browser';

export function AiSettings(props: Omit<ComponentProps<typeof AiSettingsPanel>, 'api'>) {
  return <AiSettingsPanel api={browserApi} {...props} />;
}
