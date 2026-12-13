/**
 * Coarse device/OS/browser classification for reporting. Deliberately small: exact versions are not
 * needed for traffic reports, and a heavy parser would sit on the redirect hot path.
 */
export interface UaInfo { deviceType: 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown'; os: string | null; browser: string | null; isBot: boolean }

const BOT = /bot|crawl|spider|slurp|headless|phantom|puppeteer|playwright|selenium|curl|wget|python-requests|httpclient|go-http|java\/|okhttp|axios|node-fetch|preview|monitor|scan/i;

export function classifyUserAgent(ua: string | undefined): UaInfo {
  if (!ua) return { deviceType: 'unknown', os: null, browser: null, isBot: true };
  const isBot = BOT.test(ua);
  const os = /windows nt/i.test(ua) ? 'Windows' : /iphone|ipad|ipod/i.test(ua) ? 'iOS' : /android/i.test(ua) ? 'Android' : /mac os x|macintosh/i.test(ua) ? 'macOS' : /cros/i.test(ua) ? 'ChromeOS' : /linux/i.test(ua) ? 'Linux' : null;
  const browser = /edg\//i.test(ua) ? 'Edge' : /opr\/|opera/i.test(ua) ? 'Opera' : /samsungbrowser/i.test(ua) ? 'Samsung Internet' : /firefox|fxios/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : null;
  const tablet = /ipad|tablet|(android(?!.*mobile))/i.test(ua);
  const mobile = !tablet && /mobi|iphone|ipod|android.*mobile|windows phone/i.test(ua);
  return { deviceType: isBot ? 'bot' : tablet ? 'tablet' : mobile ? 'mobile' : os ? 'desktop' : 'unknown', os, browser, isBot };
}
