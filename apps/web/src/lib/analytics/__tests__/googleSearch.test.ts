import { isGoogleSearchReferrer, isOrganicGoogleVisit } from '@/lib/analytics/googleSearch';

describe('isGoogleSearchReferrer', () => {
  it.each([
    'https://www.google.com/',
    'https://google.com/',
    'https://www.google.com/search?q=example',
    'https://www.google.de/',
    'https://www.google.co.uk/',
    'https://www.google.com.hk/',
    'https://www.google.cat/',
    'android-app://com.google.android.googlequicksearchbox/',
  ])('accepts %s', (referrer) => {
    expect(isGoogleSearchReferrer(referrer)).toBe(true);
  });

  it.each([
    ['an empty referrer', ''],
    ['a malformed referrer', 'google'],
    ['Google sign-in', 'https://accounts.google.com/'],
    ['Gmail', 'https://mail.google.com/'],
    ['Gmail on Android', 'android-app://com.google.android.gm/'],
    ['another search engine', 'https://www.bing.com/'],
    ['a lookalike suffix', 'https://www.google.com.example.org/'],
    ['a lookalike prefix', 'https://notgoogle.com/'],
    ['the app package as a website', 'https://com.google.android.googlequicksearchbox/'],
  ])('rejects %s', (_name, referrer) => {
    expect(isGoogleSearchReferrer(referrer)).toBe(false);
  });
});

describe('isOrganicGoogleVisit', () => {
  const GOOGLE = 'https://www.google.com/';

  it.each([
    ['a plain result click', '', GOOGLE, true],
    ['unrelated query params', '?srsltid=abc', GOOGLE, true],
    ['an auto-tagged ad click', '?gclid=abc', GOOGLE, false],
    ['an iOS ad click', '?gbraid=abc', GOOGLE, false],
    ['a UTM-tagged ad click', '?utm_source=google&utm_medium=cpc', GOOGLE, false],
    ['a visit from elsewhere', '', 'https://example.com/', false],
    ['a direct visit', '', '', false],
  ])('classifies %s', (_name, search, referrer, expected) => {
    expect(isOrganicGoogleVisit(search, referrer)).toBe(expected);
  });
});
