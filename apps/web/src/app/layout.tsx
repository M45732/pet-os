import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AppNav } from '@/components/AppNav';
import { PwaSetup } from '@/components/PwaSetup';
import { themeInitScript } from '@/components/ThemeToggle';
import { getTranslator } from '@/lib/i18n/server';
import './globals.css';

export const metadata: Metadata = {
  title: 'pet-agent',
  description: "Don't just use AI. Live with it.",
  // Opened from the home screen of an iPhone: no browser bars, short name below the icon.
  appleWebApp: { capable: true, title: 'Pet', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f7fb' },
    { media: '(prefers-color-scheme: dark)', color: '#0d0d17' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { locale, t } = await getTranslator();
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen">
        <header className="mx-auto flex max-w-4xl items-center justify-between gap-4 pt-[calc(1rem+env(safe-area-inset-top))] pr-[max(1.5rem,env(safe-area-inset-right))] pb-4 pl-[max(1.5rem,env(safe-area-inset-left))]">
          <Link href="/" className="text-lg font-semibold whitespace-nowrap">
            {t('app.name')}
          </Link>
          <AppNav locale={locale} />
        </header>
        {/* Room for the bottom bar on phones. */}
        <main className="mx-auto max-w-4xl pr-[max(1.5rem,env(safe-area-inset-right))] pb-[calc(6rem+env(safe-area-inset-bottom))] pl-[max(1.5rem,env(safe-area-inset-left))] lg:pb-16">
          {children}
        </main>
        <PwaSetup />
      </body>
    </html>
  );
}
