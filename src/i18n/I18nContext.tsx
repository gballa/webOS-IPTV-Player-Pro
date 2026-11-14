import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { en } from './locales/en';
import {
  DEFAULT_LOCALE,
  InterpolationParams,
  LocaleCode,
  LocaleMeta,
  SUPPORTED_LOCALES,
  TranslationDictionary,
  TranslationKey,
} from './types';
import {
  formatLocaleDate,
  formatLocaleNumber,
  formatLocaleTime,
  getLocaleMeta,
  interpolate,
  resolveSupportedLocale,
} from './utils';

type LocaleLoader = () => Promise<TranslationDictionary>;

const LOCALE_LOADERS: Record<LocaleCode, LocaleLoader> = {
  en: () => Promise.resolve(en),
  sq: () => import('./locales/sq').then((m) => m.sq),
  el: () => import('./locales/el').then((m) => m.el),
  pl: () => import('./locales/pl').then((m) => m.pl),
  es: () => import('./locales/es').then((m) => m.es),
  fr: () => import('./locales/fr').then((m) => m.fr),
  da: () => import('./locales/da').then((m) => m.da),
  fi: () => import('./locales/fi').then((m) => m.fi),
  de: () => import('./locales/de').then((m) => m.de),
  cs: () => import('./locales/cs').then((m) => m.cs),
};

// Module-level dictionary cache so switching back to any loaded locale is instant
const dictionaryCache = new Map<LocaleCode, TranslationDictionary>([['en', en]]);

export interface I18nContextValue {
  locale: LocaleCode;
  localeMeta: LocaleMeta;
  supportedLocales: readonly LocaleMeta[];
  isLoadingLocale: boolean;
  setLocale: (next: string) => void;
  t: (key: TranslationKey, params?: InterpolationParams) => string;
  formatDate: (date: Date | number, options?: Intl.DateTimeFormatOptions) => string;
  formatTime: (date: Date | number, options?: Intl.DateTimeFormatOptions) => string;
  formatNumber: (value: number) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  children: React.ReactNode;
  initialLocale?: string;
  controlledLocale?: string;
  onLocaleChange?: (locale: LocaleCode) => void;
}

export const I18nProvider: React.FC<I18nProviderProps> = ({
  children,
  initialLocale,
  controlledLocale,
  onLocaleChange,
}) => {
  const initialCode = resolveSupportedLocale(controlledLocale || initialLocale);
  const [locale, setLocaleState] = useState<LocaleCode>(initialCode);
  const [dictionary, setDictionary] = useState<TranslationDictionary>(
    () => dictionaryCache.get(initialCode) || en,
  );
  const [isLoadingLocale, setIsLoadingLocale] = useState<boolean>(
    initialCode !== 'en' && !dictionaryCache.has(initialCode),
  );

  // Prevents older async chunk resolutions from overwriting newer locale selections
  const requestIdRef = useRef(0);

  const loadAndActivateLocale = useCallback((target: LocaleCode) => {
    const reqId = ++requestIdRef.current;
    const cached = dictionaryCache.get(target);
    const meta = getLocaleMeta(target);

    if (typeof document !== 'undefined') {
      document.documentElement.lang = meta.bcp47;
      document.documentElement.dir = meta.dir || 'ltr';
    }

    if (cached) {
      setDictionary(cached);
      setIsLoadingLocale(false);
      return;
    }

    setIsLoadingLocale(true);
    LOCALE_LOADERS[target]()
      .then((loadedDict) => {
        dictionaryCache.set(target, loadedDict);
        if (requestIdRef.current === reqId) {
          setDictionary(loadedDict);
          setIsLoadingLocale(false);
        }
      })
      .catch((err) => {
        console.error(`[i18n] Failed to load locale "${target}", falling back to en`, err);
        if (requestIdRef.current === reqId) {
          setDictionary(en);
          setIsLoadingLocale(false);
        }
      });
  }, []);

  // Load initial non-English bundle on mount
  useEffect(() => {
    loadAndActivateLocale(locale);
  }, [locale, loadAndActivateLocale]);

  // Sync if AppSettings.activeLanguage changes externally
  useEffect(() => {
    if (!controlledLocale) return;
    const normalized = resolveSupportedLocale(controlledLocale);
    if (normalized !== locale) {
      setLocaleState(normalized);
    }
  }, [controlledLocale, locale]);

  const setLocale = useCallback(
    (next: string) => {
      const normalized = resolveSupportedLocale(next);
      setLocaleState(normalized);
      if (onLocaleChange) {
        onLocaleChange(normalized);
      }
    },
    [onLocaleChange],
  );

  const t = useCallback(
    (key: TranslationKey, params?: InterpolationParams): string => {
      const template = dictionary[key] || en[key] || String(key);
      return interpolate(template, params);
    },
    [dictionary],
  );

  const formatDate = useCallback(
    (date: Date | number, options?: Intl.DateTimeFormatOptions) =>
      formatLocaleDate(date, locale, options),
    [locale],
  );

  const formatTime = useCallback(
    (date: Date | number, options?: Intl.DateTimeFormatOptions) =>
      formatLocaleTime(date, locale, options),
    [locale],
  );

  const formatNumber = useCallback(
    (value: number) => formatLocaleNumber(value, locale),
    [locale],
  );

  const localeMeta = useMemo(() => getLocaleMeta(locale), [locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      localeMeta,
      supportedLocales: SUPPORTED_LOCALES,
      isLoadingLocale,
      setLocale,
      t,
      formatDate,
      formatTime,
      formatNumber,
    }),
    [
      locale,
      localeMeta,
      isLoadingLocale,
      setLocale,
      t,
      formatDate,
      formatTime,
      formatNumber,
    ],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    // Graceful fallback if ever called outside provider (e.g., isolated tests)
    return {
      locale: DEFAULT_LOCALE,
      localeMeta: getLocaleMeta(DEFAULT_LOCALE),
      supportedLocales: SUPPORTED_LOCALES,
      isLoadingLocale: false,
      setLocale: () => {},
      t: (key, params) => interpolate(en[key] || String(key), params),
      formatDate: (date, opts) => formatLocaleDate(date, DEFAULT_LOCALE, opts),
      formatTime: (date, opts) => formatLocaleTime(date, DEFAULT_LOCALE, opts),
      formatNumber: (val) => formatLocaleNumber(val, DEFAULT_LOCALE),
    };
  }
  return ctx;
}

export const useTranslation = useI18n;
