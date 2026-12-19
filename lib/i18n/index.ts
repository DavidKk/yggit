import { DEFAULT_LOCALE, isLocale, type Locale } from '@/lib/i18n/locales'
import { MESSAGES } from '@/lib/i18n/messages'
import { type MessageKey, type MessageParams, translate } from '@/lib/i18n/t'

export { tNow } from '@/lib/i18n/current'
export {
  clearLegacyLocale,
  DEFAULT_LOCALE,
  detectBrowserLocale,
  isLocale,
  isLocalePreference,
  type Locale,
  LOCALE_COOKIE_KEY,
  LOCALE_HTML_LANG,
  LOCALE_NATIVE_LABEL,
  LOCALE_STORAGE_KEY,
  localeForPreference,
  localeFromAcceptLanguage,
  localeFromLanguageTags,
  type LocalePreference,
  LOCALES,
  readStoredLocale,
  writeStoredLocale,
} from '@/lib/i18n/locales'
export { MESSAGES, type MessageTree } from '@/lib/i18n/messages'
export { formatMessage, type MessageKey, type MessageParams, translate } from '@/lib/i18n/t'

/**
 * Normalizes an arbitrary BCP-47/stored locale string into one of Yggit's supported Locale keys.
 */
export function normalizeLocaleCode(locale?: string | null): Locale {
  if (!locale) return DEFAULT_LOCALE
  const trimmed = locale.trim()
  if (isLocale(trimmed)) return trimmed
  const lower = trimmed.toLowerCase()
  if (lower.startsWith('zh-hant') || lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower === 'cht') return 'cht'
  if (lower.startsWith('zh')) return 'zh'
  if (lower.startsWith('pt')) return 'pt-BR'
  const base = lower.split('-')[0]
  if (isLocale(base)) return base
  return DEFAULT_LOCALE
}

/**
 * Translates a message key using an arbitrary locale string (safe on both client and Node server).
 */
export function translateByLocale(locale: string | null | undefined, key: MessageKey, params?: MessageParams): string {
  return translate(MESSAGES[normalizeLocaleCode(locale)], key, params)
}
