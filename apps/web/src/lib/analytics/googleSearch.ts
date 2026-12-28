/**
 * Detects a visit that came from an unpaid Google Search result. Google
 * reports only its origin as the referrer, never the search terms, so
 * this can't tell which query was typed.
 */

// google.com and the country domains Search runs on: google.de,
// google.co.uk, google.com.hk, google.cat. Anchored so other Google
// products (mail., accounts., docs.) and lookalike hosts don't match.
const GOOGLE_SEARCH_HOSTNAME = /^(www\.)?google\.(com|cat|[a-z]{2}|com?\.[a-z]{2})$/;

// The Google app on Android reports `android-app://<package>/`.
const GOOGLE_ANDROID_APP_PACKAGE = 'com.google.android.googlequicksearchbox';

// Click ids Google Ads adds to a landing URL (auto-tagging).
const GOOGLE_ADS_CLICK_PARAMS = ['gclid', 'gbraid', 'wbraid'];

export function isGoogleSearchReferrer(referrer: string): boolean {
  let url: URL;
  try {
    url = new URL(referrer);
  } catch {
    return false;
  }
  if (url.protocol === 'android-app:') {
    return url.hostname === GOOGLE_ANDROID_APP_PACKAGE;
  }
  return (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    GOOGLE_SEARCH_HOSTNAME.test(url.hostname)
  );
}

/**
 * True when the visitor clicked an unpaid result. Ad clicks carry the same
 * referrer, but they also carry a Google Ads click id or our own UTM params.
 */
export function isOrganicGoogleVisit(search: string, referrer: string): boolean {
  if (!isGoogleSearchReferrer(referrer)) {
    return false;
  }
  const params = new URLSearchParams(search);
  return !params.has('utm_source') && !GOOGLE_ADS_CLICK_PARAMS.some((param) => params.has(param));
}
