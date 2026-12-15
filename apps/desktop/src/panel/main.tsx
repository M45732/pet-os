import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { locale } from '../lib/i18n';
import '../styles.css';
import { Panel } from './Panel';

document.documentElement.lang = locale;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Panel />
  </StrictMode>,
);
