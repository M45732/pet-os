'use client';
import type { IntegrationProvider } from '@pet-agent/protocol';
import { SkillsManager } from '@pet-agent/settings-ui';
import type { ComponentProps } from 'react';
import { browserApi } from '@/lib/api/browser';

const connect = async (provider: IntegrationProvider) =>
  window.location.assign(await browserApi.startIntegration(provider));

export function Skills(
  props: Omit<ComponentProps<typeof SkillsManager>, 'api' | 'connect' | 'inBrowser'>,
) {
  return <SkillsManager api={browserApi} connect={connect} {...props} />;
}
