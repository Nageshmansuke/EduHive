/**
 * Where to go after signing in. Only invite links are remembered, so opening one
 * while signed out still leads to the group once the person has signed in.
 */
const KEY = 'eduhive_next';

export const rememberInvite = ({ pathname, search }) => {
  if (pathname !== '/groups' || !new URLSearchParams(search).get('join')) return;
  try { sessionStorage.setItem(KEY, pathname + search); } catch { /* private mode: they can open the link again */ }
};
export const nextPath = () => {
  try { return sessionStorage.getItem(KEY) || '/dashboard'; } catch { return '/dashboard'; }
};
export const forgetNextPath = () => {
  try { sessionStorage.removeItem(KEY); } catch { /* nothing stored */ }
};
