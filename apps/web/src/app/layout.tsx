import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ThemeToggle, themeInitScript } from '@/components/ThemeToggle';
import { getTranslator } from '@/lib/i18n/server';
import './globals.css';

export const metadata: Metadata = {
  title: 'pet-agent',
  description: "Don't just use AI. Live with it.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { locale, t } = await getTranslator();
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen">
        <header className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-6 py-4">
          <Link href="/" className="text-lg font-semibold">
            {t('app.name')}
          </Link>
          <nav className="flex items-center gap-4 text-sm">
            <Link href="/pet">{t('nav.pet')}</Link>
            <Link href="/chat">{t('nav.chat')}</Link>
            <Link href="/collection">{t('nav.collection')}</Link>
            <Link href="/friends">{t('nav.friends')}</Link>
            <Link href="/memories">{t('nav.memories')}</Link>
            <Link href="/skills">{t('nav.skills')}</Link>
            <Link href="/pc">{t('nav.pc')}</Link>
            <Link href="/devices">{t('nav.devices')}</Link>
            <Link href="/ai">{t('nav.ai')}</Link>
            <Link href="/runners">{t('nav.runners')}</Link>
            <Link href="/billing">{t('nav.billing')}</Link>
            <Link href="/account">{t('nav.account')}</Link>
            <form action="/locale" method="post" className="flex items-center gap-1">
              <span className="sr-only">{t('nav.language')}</span>
              <button
                name="locale"
                value="de"
                aria-pressed={locale === 'de'}
                className="aria-pressed:font-bold"
              >
                DE
              </button>
              <span aria-hidden>/</span>
              <button
                name="locale"
                value="en"
                aria-pressed={locale === 'en'}
                className="aria-pressed:font-bold"
              >
                EN
              </button>
            </form>
            <ThemeToggle
              labels={{
                title: t('nav.theme'),
                light: t('theme.light'),
                dark: t('theme.dark'),
                system: t('theme.system'),
              }}
            />
          </nav>
        </header>
        <main className="mx-auto max-w-4xl px-6 pb-16">{children}</main>
      </body>
    </html>
  );
}
