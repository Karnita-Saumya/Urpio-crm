/** The urpio.com customer app, where customers log in and run campaigns. */
export const PORTAL_URL = (process.env.NEXT_PUBLIC_PORTAL_URL ?? 'https://urpio.com/app').replace(/\/+$/, '');

/** Portal route that signs the logged-in portal user into the CRM (see /auth/portal). */
export const portalSignInUrl = (next = '/dashboard') =>
  `${PORTAL_URL}/crm/open?next=${encodeURIComponent(next)}`;
