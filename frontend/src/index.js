import React from "react";
import ReactDOM from "react-dom/client";
import axios from "axios";
import './index.css';
import App from './App';
import { getAuthToken, clearAuthToken, getCsrfToken, setCsrfToken } from './lib/authToken';

const readCookie = (name) => {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
};

axios.interceptors.request.use((config) => {
  const token = getAuthToken();
  if (token) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
  }

  const method = (config.method || 'get').toLowerCase();
  if (['post', 'put', 'patch', 'delete'].includes(method)) {
    const csrfToken = getCsrfToken() || readCookie('csrf_token');
    if (csrfToken) {
      config.headers = config.headers || {};
      config.headers['X-CSRF-Token'] = csrfToken;
    }
  }
  return config;
});

axios.interceptors.response.use(
  (response) => response,
  async (error) => {
    // Signing in again in another tab changes the CSRF token. Fetch it and retry once.
    const { config, response } = error;
    if (response?.status === 403 && /CSRF/.test(response.data?.error || '') && !config.csrfRetried) {
      const me = await axios.get(`${process.env.REACT_APP_BACKEND_URL}/api/auth/me`, { withCredentials: true });
      setCsrfToken(me.data.csrf_token);
      return axios({ ...config, csrfRetried: true });
    }
    if (error.response?.status === 401) {
      clearAuthToken();
    }
    return Promise.reject(error);
  }
);

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
