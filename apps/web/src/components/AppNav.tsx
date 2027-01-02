'use client';
import { createTranslator, type AppLocale, type MessageKey } from '@pet-agent/i18n';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
import { ThemeToggle } from './ThemeToggle';

const LINKS = [
  { href: '/pet', label: 'nav.pet' },
  { href: '/chat', label: 'nav.chat' },
  { href: '/collection', label: 'nav.collection' },
  { href: '/friends', label: 'nav.friends' },
  { href: '/memories', label: 'nav.memories' },
  { href: '/skills', label: 'nav.skills' },
  { href: '/pc', label: 'nav.pc' },
  { href: '/devices', label: 'nav.devices' },
  { href: '/ai', label: 'nav.ai' },
  { href: '/runners', label: 'nav.runners' },
  { href: '/billing', label: 'nav.billing' },
  { href: '/account', label: 'nav.account' },
] as const satisfies readonly { href: string; label: MessageKey }[];

/** On small screens these sit in the bar at the bottom, the rest behind "More". */
const TABS: Record<string, ReactNode> = {
  '/pet': (
    <path d="M12 21c4.4 0 7-2.8 7-6.8C19 9.4 15.8 3 12 3S5 9.4 5 14.2C5 18.2 7.6 21 12 21Z M9.5 13.5v.01 M14.5 13.5v.01 M10 16.5q2 1.6 4 0" />
  ),
  '/chat': <path d="M4 5h16v11H10l-4.5 4V16H4Z" />,
  '/collection': <path d="M4 9h16v11H4Z M3 5.5h18V9H3Z M12 5.5V20" />,
  '/devices': <path d="M7 3h10v18H7Z M11 18h2" />,
};

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

function LocaleSwitch({ locale, title }: { locale: AppLocale; title: string }) {
  return (
    <form action="/locale" method="post" className="flex items-center gap-1">
      <span className="sr-only">{title}</span>
      {(['de', 'en'] as const).map((id) => (
        <button
          key={id}
          name="locale"
          value={id}
          aria-pressed={locale === id}
          className="px-1 uppercase aria-pressed:font-bold max-lg:min-h-11 max-lg:min-w-11"
        >
          {id}
        </button>
      ))}
    </form>
  );
}

/** Links in the header on computers, a bar at the bottom on phones. */
export function AppNav({ locale }: { locale: AppLocale }) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const pathname = usePathname();
  const current = (href: string) => (pathname === href ? ('page' as const) : undefined);
  const more = LINKS.filter((l) => !(l.href in TABS));
  const moreActive = more.some((l) => l.href === pathname);
  const settings = (
    <>
      <LocaleSwitch locale={locale} title={t('nav.language')} />
      <ThemeToggle
        labels={{
          title: t('nav.theme'),
          light: t('theme.light'),
          dark: t('theme.dark'),
          system: t('theme.system'),
        }}
      />
    </>
  );
  const tab =
    'flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs text-[var(--color-muted)]';

  return (
    <>
      <nav
        aria-label={t('nav.main')}
        className="hidden flex-wrap items-center justify-end gap-x-4 gap-y-2 text-sm lg:flex"
      >
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} aria-current={current(l.href)}>
            {t(l.label)}
          </Link>
        ))}
        {settings}
      </nav>
      <nav
        aria-label={t('nav.main')}
        className="app-tabs fixed inset-x-0 bottom-0 z-20 border-t border-[var(--color-border)] bg-[var(--color-surface)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] lg:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5">
          {LINKS.filter((l) => l.href in TABS).map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={current(l.href)}
              className={`${tab} aria-[current=page]:font-semibold aria-[current=page]:text-[var(--color-accent)]`}
            >
              <Icon>{TABS[l.href]}</Icon>
              {t(l.label)}
            </Link>
          ))}
          {/* A new key per page closes the menu after navigating. */}
          <details key={pathname} className="group">
            <summary
              className={`${tab} cursor-pointer list-none group-open:text-[var(--color-accent)] [&::-webkit-details-marker]:hidden ${moreActive ? 'font-semibold text-[var(--color-accent)]' : ''}`}
            >
              <Icon>
                <path d="M5 12h.01 M12 12h.01 M19 12h.01" strokeWidth="3" />
              </Icon>
              {t('nav.more')}
            </summary>
            <div className="absolute inset-x-0 bottom-full max-h-[70dvh] overflow-y-auto border-t border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-lg">
              <div className="mx-auto grid max-w-lg grid-cols-2 gap-2">
                {more.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    aria-current={current(l.href)}
                    className="flex min-h-11 items-center rounded-xl border border-[var(--color-border)] px-4 aria-[current=page]:border-[var(--color-accent)]"
                  >
                    {t(l.label)}
                  </Link>
                ))}
              </div>
              <div className="mx-auto mt-4 flex max-w-lg flex-wrap items-center justify-between gap-3">
                {settings}
              </div>
            </div>
          </details>
        </div>
      </nav>
    </>
  );
}
