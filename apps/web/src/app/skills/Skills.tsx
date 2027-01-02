'use client';
import { SkillsManager } from '@pet-agent/settings-ui';
import type { ComponentProps } from 'react';
import { browserApi } from '@/lib/api/browser';

const openConsent = (url: string) => window.location.assign(url);

export function Skills(props: Omit<ComponentProps<typeof SkillsManager>, 'api' | 'openConsent'>) {
  return <SkillsManager api={browserApi} openConsent={openConsent} {...props} />;
}
