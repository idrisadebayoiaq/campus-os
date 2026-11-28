/** Store / APK download targets for the CampusOS landing page. */

export const APP_VERSION = "1.0.13";
export const APP_VERSION_CODE = 18;

/**
 * Direct APK link. Defaults to the latest EAS build artifact so the 50 MB
 * APK is not committed to git. Override with NEXT_PUBLIC_APK_URL.
 */
export const APK_HREF =
  process.env.NEXT_PUBLIC_APK_URL?.trim() ||
  "https://expo.dev/artifacts/eas/yM-mJc25SVyoZggGdyuw8uIG172ebWeKvm_9k2KSW0Q.apk";

/**
 * Set when the listing goes live, e.g.
 * https://play.google.com/store/apps/details?id=com.campusos.app
 */
export const PLAY_STORE_HREF =
  process.env.NEXT_PUBLIC_PLAY_STORE_URL?.trim() || "";

/**
 * Set when the listing goes live, e.g.
 * https://apps.apple.com/app/idXXXXXXXX
 */
export const APP_STORE_HREF =
  process.env.NEXT_PUBLIC_APP_STORE_URL?.trim() || "";

/** CampusOS Portal (businesses, lecturers, schools). Set NEXT_PUBLIC_PORTAL_URL on Vercel. */
export const PORTAL_URL = process.env.NEXT_PUBLIC_PORTAL_URL?.trim() || "";

export const PLAY_STORE_READY = PLAY_STORE_HREF.length > 0;
export const APP_STORE_READY = APP_STORE_HREF.length > 0;

/**
 * CampusOS Business (the app for tutors, restaurants, landlords and sellers).
 * Fill these in when the Business app ships. Until then the download page shows "Coming soon".
 */
export const BUSINESS_APK_HREF = process.env.NEXT_PUBLIC_BUSINESS_APK_URL?.trim() || "";
export const BUSINESS_PLAY_STORE_HREF = process.env.NEXT_PUBLIC_BUSINESS_PLAY_STORE_URL?.trim() || "";
export const BUSINESS_APP_STORE_HREF = process.env.NEXT_PUBLIC_BUSINESS_APP_STORE_URL?.trim() || "";
export const BUSINESS_APP_READY = Boolean(BUSINESS_APK_HREF || BUSINESS_PLAY_STORE_HREF || BUSINESS_APP_STORE_HREF);