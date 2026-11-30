// In-memory session token store for cross-origin Bearer authentication.
// Intentionally kept out of localStorage/sessionStorage to limit XSS persistence.
let inMemoryAuthToken = null;

export const getAuthToken = () => inMemoryAuthToken;

export const setAuthToken = (token) => {
  inMemoryAuthToken = typeof token === 'string' && token.trim() ? token.trim() : null;
};

export const clearAuthToken = () => {
  inMemoryAuthToken = null;
};
