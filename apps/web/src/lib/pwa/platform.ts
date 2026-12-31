export type PhonePlatform = 'ios' | 'android' | null;

/** Which "add to home screen" way applies; null on computers and unknown devices. */
export function phonePlatform(userAgent: string, maxTouchPoints: number): PhonePlatform {
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'ios';
  // iPadOS reports itself as a Mac; Macs have no touch screen.
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return 'ios';
  if (/Android/.test(userAgent)) return 'android';
  return null;
}

/** Readable name for the device list, e.g. "Safari (iOS)". */
export function browserName(userAgent: string, maxTouchPoints: number, installed: boolean): string {
  const phone = phonePlatform(userAgent, maxTouchPoints);
  // Phones first: an iPhone's user agent also contains "Mac OS X", Android's "Linux".
  const os =
    phone === 'ios'
      ? 'iOS'
      : phone === 'android'
        ? 'Android'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Mac OS X/.test(userAgent)
            ? 'macOS'
            : /Linux/.test(userAgent)
              ? 'Linux'
              : '';
  const browser = installed
    ? 'Web-App'
    : /Edg(A|iOS)?\//.test(userAgent)
      ? 'Edge'
      : /(Firefox|FxiOS)\//.test(userAgent)
        ? 'Firefox'
        : /(Chrome|CriOS)\//.test(userAgent)
          ? 'Chrome'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : 'Browser';
  return os ? `${browser} (${os})` : browser;
}
