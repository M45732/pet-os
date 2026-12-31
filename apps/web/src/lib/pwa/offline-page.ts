import { createTranslator, DEFAULT_LOCALE, LOCALES, type AppLocale } from '@pet-agent/i18n';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function section(locale: AppLocale): string {
  const t = createTranslator(locale);
  const hidden = locale === DEFAULT_LOCALE ? '' : ' hidden';
  return `<main lang="${locale}"${hidden}><p>${escapeHtml(t('offline.body'))}</p><a href="">${escapeHtml(t('offline.reload'))}</a></main>`;
}

/**
 * The page the service worker shows without a connection (ADR 0033). It needs no
 * other file. All languages are in it, because it is stored before the user may
 * switch; the script shows the chosen one (cookie, else the device's language).
 */
export function offlinePage(): string {
  return `<!doctype html>
<html lang="${DEFAULT_LOCALE}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Offline</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; background: light-dark(#f7f7fb, #0d0d17); color: light-dark(#14141f, #f1f1fa); font-family: system-ui, sans-serif; }
main { min-height: 100dvh; display: grid; place-content: center; justify-items: center; gap: 1rem; padding: 1.5rem; box-sizing: border-box; text-align: center; }
main[hidden] { display: none; }
p { margin: 0; max-width: 22rem; }
a { padding: 0.75rem 1.25rem; border-radius: 0.75rem; background: light-dark(#6c4cf5, #9b85ff); color: light-dark(#ffffff, #0d0d17); text-decoration: none; }
</style>
</head>
<body>
${LOCALES.map(section).join('\n')}
<script>
var all = ${JSON.stringify(LOCALES)};
var cookie = (document.cookie.match(/(?:^|; )locale=(\\w+)/) || [])[1];
var wanted = [cookie].concat(navigator.languages.map(function (l) { return l.slice(0, 2).toLowerCase(); }));
var locale = wanted.find(function (l) { return all.indexOf(l) >= 0; }) || '${DEFAULT_LOCALE}';
document.documentElement.lang = locale;
document.querySelectorAll('main').forEach(function (m) { m.hidden = m.lang !== locale; });
</script>
</body>
</html>
`;
}
