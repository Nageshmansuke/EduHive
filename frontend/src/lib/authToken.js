/**
 * Two secrets for talking to the API:
 *
 * - The session token. Normally it lives in memory only, and the httpOnly cookie
 *   keeps the person signed in after a refresh. Safari and private windows block
 *   that cookie, because the site and the API have different domains. Only there,
 *   the token is also kept in sessionStorage: this tab only, gone when it closes.
 * - The CSRF token, needed for writes when the cookie is what signs us in.
 */
const KEY = 'eduhive_session';

const read = () => {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
};
const write = (value) => {
  try {
    if (value) sessionStorage.setItem(KEY, value);
    else sessionStorage.removeItem(KEY);
  } catch { /* storage is off: the person signs in again after a refresh */ }
};

let sessionToken = read();
let cookiesBlocked = Boolean(sessionToken);
let csrfToken = null;

export const getAuthToken = () => sessionToken;
export const areCookiesBlocked = () => cookiesBlocked;

export const setAuthToken = (token) => {
  sessionToken = typeof token === 'string' && token.trim() ? token.trim() : null;
};

/** Called when the browser turned out not to keep our cookie. */
export const keepTokenForThisTab = () => {
  cookiesBlocked = true;
  write(sessionToken);
};

export const clearAuthToken = () => {
  sessionToken = null;
  csrfToken = null;
  write(null);
};

export const getCsrfToken = () => csrfToken;
export const setCsrfToken = (token) => { csrfToken = token || null; };
