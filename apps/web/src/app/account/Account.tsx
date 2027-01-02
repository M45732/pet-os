'use client';
import { AccountForms } from '@pet-agent/settings-ui';
import { useRouter } from 'next/navigation';
import type { ComponentProps } from 'react';
import { browserApi } from '@/lib/api/browser';

export function Account(
  props: Omit<ComponentProps<typeof AccountForms>, 'api' | 'onSaved' | 'onDeleted'>,
) {
  const router = useRouter();
  return (
    <AccountForms
      api={browserApi}
      onSaved={() => router.refresh()}
      onDeleted={() => {
        router.replace('/');
        router.refresh();
      }}
      {...props}
    />
  );
}
