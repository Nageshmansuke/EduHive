/** Used by the demo data script, and printed in the README. */
export const DEMO_PASSWORD = 'Demo@12345';
export const DEMO_EMAIL_DOMAIN = '@eduhive.dev';

export const isDemoLogin = (email, password) =>
  password === DEMO_PASSWORD && email.trim().toLowerCase().endsWith(DEMO_EMAIL_DOMAIN);
