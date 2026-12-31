/** @jest-environment jsdom */
import i18n from 'i18next';
import { getI18n } from 'react-i18next';
import { setLanguage } from './i18n';

jest.mock('i18next-http-backend', () => ({
  type: 'backend',
  init: jest.fn(),
  read: (
    language: string,
    _namespace: string,
    done: (error: null, result: unknown) => void,
  ) =>
    done(
      null,
      language === 'en'
        ? { greeting: 'Hello', fallback: 'Fallback' }
        : { greeting: 'Bonjour' },
    ),
}));

it('registers before rendering and keeps fallback translations across language changes', async () => {
  expect(getI18n()).toBe(i18n);
  if (!i18n.isInitialized) {
    await new Promise<void>((resolve) =>
      i18n.on('initialized', () => resolve()),
    );
  }
  expect(i18n.t('greeting')).toBe('Hello');
  const change = jest.spyOn(i18n, 'changeLanguage');
  setLanguage('fr');
  setLanguage('fr');
  expect(change).toHaveBeenCalledTimes(1);
  expect(i18n.t('greeting')).toBe('Bonjour');
  expect(i18n.t('fallback')).toBe('Fallback');
  setLanguage();
  expect(i18n.t('greeting')).toBe('Hello');
  change.mockRestore();
});
