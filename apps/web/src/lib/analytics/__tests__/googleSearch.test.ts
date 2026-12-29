import { isGoogleHomepageLanding, isGoogleSearchReferrer } from '@/lib/analytics/googleSearch';

describe('isGoogleSearchReferrer', () => {
  it.each([
    'https://www.google.com/',
    'https://google.com/',
    'https://www.google.com/search?q=example',
    'https://www.google.de/',
    'https://www.google.co.uk/',
    'https://www.google.com.hk/',
    'https://www.google.cat/',
  ])('accepts %s', (referrer) => {
    expect(isGoogleSearchReferrer(referrer)).toBe(true);
  });

  it.each([
    ['an empty referrer', ''],
    ['a malformed referrer', 'google'],
    ['Google sign-in', 'https://accounts.google.com/'],
    ['Gmail', 'https://mail.google.com/'],
    [
      'the Google app, which also has Discover',
      'android-app://com.google.android.googlequicksearchbox/',
    ],
    ['another search engine', 'https://www.bing.com/'],
    ['a lookalike suffix', 'https://www.google.com.example.org/'],
    ['a lookalike prefix', 'https://notgoogle.com/'],
  ])('rejects %s', (_name, referrer) => {
    expect(isGoogleSearchReferrer(referrer)).toBe(false);
  });
});

describe('isGoogleHomepageLanding', () => {
  const HOME = 'https://www.example.com/';
  const GOOGLE = 'https://www.google.com/';

  it.each([
    ['a homepage result', HOME, GOOGLE, true],
    ['a result for another page', `${HOME}p/videos/abc`, GOOGLE, false],
    ['an auto-tagged ad click', `${HOME}?gclid=abc`, GOOGLE, false],
    ['a UTM-tagged link', `${HOME}?utm_source=google`, GOOGLE, false],
    ['a visit from elsewhere', HOME, 'https://example.org/', false],
    ['a direct visit', HOME, '', false],
  ])('classifies %s', (_name, landingUrl, referrer, expected) => {
    expect(isGoogleHomepageLanding(landingUrl, referrer)).toBe(expected);
  });
});
