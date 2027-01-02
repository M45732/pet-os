import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyAppearance } from '../lib/appearance';
import { loadSettings } from '../lib/settings';
import '@pet-agent/chat-ui/chat.css';
import './settings.css';
import '../styles.css';
import { Panel } from './Panel';

applyAppearance(loadSettings(localStorage));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Panel />
  </StrictMode>,
);
