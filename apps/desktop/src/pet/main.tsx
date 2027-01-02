import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyAppearance } from '../lib/appearance';
import { parseConfig } from '../lib/config';
import { launchOptions } from '../lib/native';
import { loadSettings } from '../lib/settings';
import '@pet-agent/chat-ui/chat.css';
import '../styles.css';
import { PetApp } from './PetApp';

applyAppearance(loadSettings(localStorage));
const config = parseConfig(import.meta.env);

void launchOptions().then((launch) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <PetApp config={config} launch={launch} />
    </StrictMode>,
  );
});
