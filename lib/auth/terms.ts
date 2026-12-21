/**
 * The Terms of Service and Privacy Policy a new Google account accepts at
 * sign-up (#1293). Both pages are served by the homepage service.
 *
 * Each version is that page's "Last updated" date (homepage/terms.html and
 * homepage/privacy.html). Bump it in the same change that edits the page, so
 * each account records exactly what it accepted; tests/unit/auth/terms.test.ts
 * fails when they drift apart.
 */
export const TERMS_VERSION = "2026-09-15";
export const PRIVACY_VERSION = "2026-09-17";
export const TERMS_URL = "https://beta.paiflow.xyz/terms.html";
export const PRIVACY_URL = "https://beta.paiflow.xyz/privacy.html";
export const TERMS_REQUIRED_MESSAGE = "Accept the Terms of Service and Privacy Policy to continue.";
