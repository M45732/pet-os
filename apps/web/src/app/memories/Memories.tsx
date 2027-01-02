'use client';
import { MemoriesManager } from '@pet-agent/settings-ui';
import type { ComponentProps } from 'react';
import { browserApi } from '@/lib/api/browser';

export function Memories(props: Omit<ComponentProps<typeof MemoriesManager>, 'api'>) {
  return <MemoriesManager api={browserApi} {...props} />;
}
