import {
  DEFAULT_LOCALE,
  InterpolationParams,
  LocaleCode,
  LocaleMeta,
  SUPPORTED_LOCALES,
} from './types';

const LOCALE_MAP: Record<string, LocaleMeta> = SUPPORTED_LOCALES.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<string, LocaleMeta>,
);

/**
 * Normalize an arbitrary locale/BCP-47 tag (e.g. 'sq-AL', 'el_GR', 'cz', 'de')
 * into one of the 10 supported LocaleCodes, falling back to DEFAULT_LOCALE.
 */
export function resolveSupportedLocale(raw?: string | null): LocaleCode {
  if (!raw || typeof raw !== 'string') return DEFAULT_LOCALE;
  const cleaned = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!cleaned) return DEFAULT_LOCALE;

  // Legacy/common alias for Czech
  if (cleaned === 'cz' || cleaned.indexOf('cz-') === 0) {
    return 'cs';
  }

  const exact = LOCALE_MAP[cleaned];
  if (exact) return exact.code;

  const base = cleaned.split('-')[0];
  if (base === 'cz') return 'cs';
  const baseMatch = LOCALE_MAP[base];
  return baseMatch ? baseMatch.code : DEFAULT_LOCALE;
}

/**
 * Detect preferred system locale from LG webOS firmware (`webOSSystem.locale`)
 * or Chromium `navigator.languages` / `navigator.language`.
 */
export function detectSystemLocale(): LocaleCode {
  try {
    const win = window as unknown as {
      webOSSystem?: { locale?: string };
      PalmSystem?: { locale?: string };
    };
    const webOsLocale =
      (win.webOSSystem && win.webOSSystem.locale) ||
      (win.PalmSystem && win.PalmSystem.locale);
    if (webOsLocale) {
      return resolveSupportedLocale(webOsLocale);
    }
    if (typeof navigator !== 'undefined') {
      if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
        return resolveSupportedLocale(navigator.languages[0]);
      }
      if (navigator.language) {
        return resolveSupportedLocale(navigator.language);
      }
    }
  } catch {
    // Fallback cleanly in constrained environments
  }
  return DEFAULT_LOCALE;
}

export function getLocaleMeta(code: LocaleCode): LocaleMeta {
  return LOCALE_MAP[code] || LOCALE_MAP[DEFAULT_LOCALE];
}

/**
 * Replace `{key}` placeholders cleanly without regex eval hazards.
 */
export function interpolate(
  template: string,
  params?: InterpolationParams,
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      const val = params[key];
      return val !== undefined && val !== null ? String(val) : '';
    }
    return match;
  });
}

export function formatLocaleDate(
  date: Date | number,
  locale: LocaleCode,
  options?: Intl.DateTimeFormatOptions,
): string {
  const d = typeof date === 'number' ? new Date(date) : date;
  const bcp47 = getLocaleMeta(locale).bcp47;
  try {
    return d.toLocaleDateString(bcp47, options);
  } catch {
    return d.toLocaleDateString('en-US', options);
  }
}

export function formatLocaleTime(
  date: Date | number,
  locale: LocaleCode,
  options?: Intl.DateTimeFormatOptions,
): string {
  const d = typeof date === 'number' ? new Date(date) : date;
  const bcp47 = getLocaleMeta(locale).bcp47;
  try {
    return d.toLocaleTimeString(bcp47, options);
  } catch {
    return d.toLocaleTimeString('en-US', options);
  }
}

export function formatLocaleNumber(value: number, locale: LocaleCode): string {
  const bcp47 = getLocaleMeta(locale).bcp47;
  try {
    return value.toLocaleString(bcp47);
  } catch {
    return value.toLocaleString('en-US');
  }
}
