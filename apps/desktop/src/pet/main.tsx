import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { parseConfig } from '../lib/config';
import { locale } from '../lib/i18n';
import { launchOptions } from '../lib/native';
import '@pet-agent/chat-ui/chat.css';
import '../styles.css';
import { PetApp } from './PetApp';

document.documentElement.lang = locale;
const config = parseConfig(import.meta.env);

void launchOptions().then((launch) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <PetApp config={config} launch={launch} />
    </StrictMode>,
  );
});
