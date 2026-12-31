import i18n from 'i18next';
import Backend from 'i18next-http-backend';
import { initReactI18next } from 'react-i18next';

const defaultLanguage = 'en';
let requestedLanguage = defaultLanguage;

// Register the React adapter before the first render. App can show its startup
// screen while the extension sends settings and the locale files load.
void i18n
  .use(Backend)
  .use(initReactI18next)
  .init({
    lng: defaultLanguage,
    fallbackLng: defaultLanguage,
    returnNull: false,
    returnEmptyString: false,
    interpolation: { escapeValue: false }, // React escapes text on render.
    react: { useSuspense: false },
    backend: { loadPath: './locales/{{lng}}/{{ns}}.json' },
  });

export function setLanguage(language?: string) {
  const next = language || defaultLanguage;
  if (next !== requestedLanguage) {
    requestedLanguage = next;
    void i18n.changeLanguage(next);
  }
}
