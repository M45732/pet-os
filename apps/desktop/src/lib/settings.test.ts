import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  loadSettings,
  parseSettings,
  petWindowSize,
  saveSettings,
} from './settings';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    map,
  };
}

describe('desktop settings', () => {
  it('defaults: on top, not click-through, full animation, medium, default corner', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      theme: 'system',
      language: 'system',
      alwaysOnTop: true,
      clickThrough: false,
      pcControl: false,
      pcRemoteGrant: false,
      aiModel: null,
      aiWelcomed: false,
      chatReplies: false,
      readAloud: false,
      voice: 'device',
      performance: 'off',
      size: 'medium',
      position: null,
    });
  });

  it('falls back field by field on broken or foreign data', () => {
    expect(parseSettings('not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('[1,2]')).toEqual(DEFAULT_SETTINGS);
    expect(
      parseSettings(
        JSON.stringify({
          clickThrough: true,
          performance: 'turbo',
          size: 3,
          theme: 'pink',
          language: 'fr',
        }),
      ),
    ).toEqual({
      ...DEFAULT_SETTINGS,
      clickThrough: true,
    });
    expect(parseSettings(JSON.stringify({ position: { x: 1.5, y: 2 } })).position).toBeNull();
  });

  it('saves patches on top of the stored settings', () => {
    const storage = memoryStorage();
    saveSettings(storage, { performance: 'hidden' });
    const next = saveSettings(storage, { position: { x: 10, y: 20 } });
    expect(next).toMatchObject({ performance: 'hidden', position: { x: 10, y: 20 } });
    expect(loadSettings(storage)).toEqual(next);
    expect(storage.map.has(SETTINGS_KEY)).toBe(true);
  });

  it('scales the pet window by size', () => {
    expect(petWindowSize('small')).toEqual({ width: 150, height: 180 });
    expect(petWindowSize('large')).toEqual({ width: 300, height: 360 });
  });
});
