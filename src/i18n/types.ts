export type LocaleCode =
  | 'en' // English
  | 'sq' // Albanian (Shqip)
  | 'el' // Greek (Ελληνικά)
  | 'pl' // Polish (Polski)
  | 'es' // Spanish (Español)
  | 'fr' // French (Français)
  | 'da' // Danish (Dansk)
  | 'fi' // Finnish (Suomi)
  | 'de' // German (Deutsch)
  | 'cs'; // Czech (Čeština)

export interface LocaleMeta {
  code: LocaleCode;
  bcp47: string;
  englishName: string;
  nativeName: string;
  regionLabel: string;
  dir?: 'ltr' | 'rtl';
}

export const SUPPORTED_LOCALES: readonly LocaleMeta[] = [
  { code: 'en', bcp47: 'en-US', englishName: 'English', nativeName: 'English', regionLabel: 'EN' },
  { code: 'sq', bcp47: 'sq-AL', englishName: 'Albanian', nativeName: 'Shqip', regionLabel: 'SQ' },
  { code: 'el', bcp47: 'el-GR', englishName: 'Greek', nativeName: 'Ελληνικά', regionLabel: 'EL' },
  { code: 'pl', bcp47: 'pl-PL', englishName: 'Polish', nativeName: 'Polski', regionLabel: 'PL' },
  { code: 'es', bcp47: 'es-ES', englishName: 'Spanish', nativeName: 'Español', regionLabel: 'ES' },
  { code: 'fr', bcp47: 'fr-FR', englishName: 'French', nativeName: 'Français', regionLabel: 'FR' },
  { code: 'da', bcp47: 'da-DK', englishName: 'Danish', nativeName: 'Dansk', regionLabel: 'DA' },
  { code: 'fi', bcp47: 'fi-FI', englishName: 'Finnish', nativeName: 'Suomi', regionLabel: 'FI' },
  { code: 'de', bcp47: 'de-DE', englishName: 'German', nativeName: 'Deutsch', regionLabel: 'DE' },
  { code: 'cs', bcp47: 'cs-CZ', englishName: 'Czech', nativeName: 'Čeština', regionLabel: 'CS' },
] as const;

export const DEFAULT_LOCALE: LocaleCode = 'en';

export type InterpolationParams = Record<string, string | number>;

import type { en } from './locales/en';

export type TranslationKey = keyof typeof en;
export type TranslationDictionary = Record<TranslationKey, string>;

