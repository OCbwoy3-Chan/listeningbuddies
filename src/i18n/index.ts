import { i18n } from '@lingui/core';
import { getLocales, useLocales } from 'expo-localization';
import { useEffect } from 'react';

import { messages as en } from './locales/en/messages';
import { messages as lv } from './locales/lv/messages';

const catalogs = { en, lv };
type Language = keyof typeof catalogs;

// Hermes may lack the Intl APIs Lingui uses to format plural messages.
/* eslint-disable @typescript-eslint/no-require-imports -- Load only missing polyfills synchronously before activating Lingui. */
if (typeof Intl.getCanonicalLocales !== 'function') {
  require('@formatjs/intl-getcanonicallocales/polyfill-force.js');
}
if (typeof Intl.Locale !== 'function') {
  require('@formatjs/intl-locale/polyfill-force.js');
}
if (typeof Intl.PluralRules !== 'function' || Intl.PluralRules.supportedLocalesOf(['en', 'lv']).length !== 2) {
  require('@formatjs/intl-pluralrules/polyfill-force.js');
  require('@formatjs/intl-pluralrules/locale-data/en.js');
  require('@formatjs/intl-pluralrules/locale-data/lv.js');
}

/* eslint-enable @typescript-eslint/no-require-imports */

function resolveLanguage(locales: ReturnType<typeof getLocales>): Language {
  for (const { languageCode } of locales) {
    if (languageCode === 'en' || languageCode === 'lv') return languageCode;
  }
  return 'en';
}

const initialLanguage = resolveLanguage(getLocales());
i18n.loadAndActivate({ locale: initialLanguage, messages: catalogs[initialLanguage] });

export function useSystemLanguage() {
  const language = resolveLanguage(useLocales());
  useEffect(() => {
    if (i18n.locale !== language) {
      i18n.loadAndActivate({ locale: language, messages: catalogs[language] });
    }
  }, [language]);
}

export { i18n };
