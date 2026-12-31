import { describe, expect, it } from 'vitest';
import { browserName, phonePlatform } from './platform';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const IPHONE_INSTALLED = IPHONE.replace(' Version/26.0', '').replace(' Safari/604.1', '');
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const PIXEL =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

describe('phonePlatform', () => {
  it('tells phones and tablets from computers', () => {
    expect(phonePlatform(IPHONE, 5)).toBe('ios');
    expect(phonePlatform(MAC, 5)).toBe('ios'); // iPadOS
    expect(phonePlatform(MAC, 0)).toBeNull();
    expect(phonePlatform(PIXEL, 5)).toBe('android');
    expect(phonePlatform(WINDOWS, 10)).toBeNull();
  });
});

describe('browserName', () => {
  it('names an iPhone iOS, not macOS', () => {
    expect(browserName(IPHONE, 5, false)).toBe('Safari (iOS)');
    expect(browserName(IPHONE_INSTALLED, 5, true)).toBe('Web-App (iOS)');
  });
  it('names the other platforms', () => {
    expect(browserName(MAC, 0, false)).toBe('Safari (macOS)');
    expect(browserName(PIXEL, 5, false)).toBe('Chrome (Android)');
    expect(browserName(WINDOWS, 0, false)).toBe('Chrome (Windows)');
    expect(browserName('something else', 0, false)).toBe('Browser');
  });
});
