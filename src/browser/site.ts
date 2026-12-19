import {
  DEFAULT_DOCS_SITE_URL,
  LOCAL_SUPPORT_EMAIL,
  DEFAULT_PUBLIC_URL,
  DEFAULT_INFO_URL,
} from '../shared/config.js';

// Replaced by esbuild in both browser and prerender bundles. Node tests use the same inputs.
export const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || LOCAL_SUPPORT_EMAIL;
export const DOCS_SITE_URL = process.env.DOCS_SITE_URL || DEFAULT_DOCS_SITE_URL;
export const APPLE_SHORTCUT_URL = process.env.APPLE_SHORTCUT_URL || '';
export const APPLE_SHORTCUT_ORIGIN = process.env.PUBLIC_URL || '';

export const APP_ORIGIN = process.env.PUBLIC_URL || DEFAULT_PUBLIC_URL;
export const INFO_ORIGIN = process.env.INFO_URL || DEFAULT_INFO_URL;
