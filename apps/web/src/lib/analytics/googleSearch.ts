/**
 * Detects visitors who came to the homepage from Google Search. Google
 * reports only its origin as the referrer, never the search terms, so this
 * can't tell which query was typed. When in doubt it answers no.
 */

// google.com and the country domains Search runs on: google.de,
// google.co.uk, google.com.hk, google.cat. Anchored so other Google
// products (mail., accounts., docs.) and lookalike hosts don't match.
const GOOGLE_SEARCH_HOSTNAME = /^(www\.)?google\.(com|cat|[a-z]{2}|com?\.[a-z]{2})$/;

/**
 * The Google app on Android can report `android-app://…` instead. That is
 * left out on purpose, because its Discover feed reports the same value.
 */
export function isGoogleSearchReferrer(referrer: string): boolean {
  let url: URL;
  try {
    url = new URL(referrer);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && GOOGLE_SEARCH_HOSTNAME.test(url.hostname);
}

/**
 * True when Google Search sent the visitor straight to the homepage.
 *
 * `landingUrl` is the URL the browser first loaded, not the current one:
 * `document.referrer` stays Google during client-side navigation, so someone
 * who searched for a video and then opened the homepage would match otherwise.
 * Any query string rules the visit out, since ads and tagged links have one
 * and a plain search result doesn't.
 */
export function isGoogleHomepageLanding(landingUrl: string, referrer: string): boolean {
  if (!isGoogleSearchReferrer(referrer)) {
    return false;
  }
  const { pathname, search } = new URL(landingUrl);
  return pathname === '/' && search === '';
}
