import React, { createContext, useState, useContext, useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { nextPath } from '../lib/nextPath';
import { setAuthToken, clearAuthToken, keepTokenForThisTab, setCsrfToken } from '../lib/authToken';

const AuthContext = createContext();

const API_URL = process.env.REACT_APP_BACKEND_URL;
const SLOW_START_MS = 3000;

/** Right after signing in: did the browser keep our cookie? `fetch`, because axios would add the token. */
const checkCookieWasKept = async () => {
  try {
    const res = await fetch(`${API_URL}/api/auth/me`, { credentials: 'include' });
    if (res.status === 401) keepTokenForThisTab();
    else if (res.ok) setCsrfToken((await res.json()).csrf_token);
  } catch { /* offline: the token in memory still works */ }
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [error, setError] = useState(null);

  // Goes up with every sign-in. A slow "who am I?" reply that was asked before
  // a sign-in must not undo it.
  const signIns = useRef(0);

  const checkAuth = useCallback(async () => {
    const askedAt = signIns.current;
    // A sleeping free-tier server can take a minute to answer its first request.
    const slow = setTimeout(() => {
      toast.loading('Waking up the server. The first visit can take up to a minute.', { id: 'server-wake' });
    }, SLOW_START_MS);
    try {
      const response = await axios.get(`${API_URL}/api/auth/me`, {
        withCredentials: true
      });
      if (askedAt !== signIns.current) return;
      const { csrf_token, ...me } = response.data;
      setCsrfToken(csrf_token);
      setUser(me);
      setIsAuthenticated(true);
    } catch (error) {
      if (askedAt !== signIns.current) return;
      clearAuthToken();
      setUser(null);
      setIsAuthenticated(false);
    } finally {
      clearTimeout(slow);
      toast.dismiss('server-wake');
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const handleRegister = async (details) => {
    setError(null);
    try {
      const response = await axios.post(
        `${API_URL}/api/auth/register`,
        details,
        { withCredentials: true }
      );

      if (response.data?.token) {
        setAuthToken(response.data.token);
        checkCookieWasKept();
      }
      signIns.current += 1;
      setUser(response.data.user);
      setIsAuthenticated(true);
      setLoading(false);
      navigate(nextPath(), { replace: true });
      return response.data;
    } catch (error) {
      const { error: message, details: reasons } = error.response?.data || {};
      const errorMessage = reasons?.[0]?.replace(/^\w+: /, '') || message || 'Registration failed';
      setError(errorMessage);
      throw new Error(errorMessage);
    }
  };

  const handleLogin = async (email, password, role) => {
    setError(null);
    try {
      const response = await axios.post(
        `${API_URL}/api/auth/login`,
        { email, password, role },
        { withCredentials: true }
      );

      if (response.data?.token) {
        setAuthToken(response.data.token);
        checkCookieWasKept();
      }
      signIns.current += 1;
      setUser(response.data.user);
      setIsAuthenticated(true);
      setLoading(false);
      navigate(nextPath(), { replace: true });
      return response.data;
    } catch (error) {
      const errorMessage = error.response?.data?.error || 'Login failed';
      setError(errorMessage);
      throw new Error(errorMessage);
    }
  };

  const logout = async () => {
    try {
      await axios.post(`${API_URL}/api/auth/logout`, {}, {
        withCredentials: true
      });
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      clearAuthToken();
      setUser(null);
      setIsAuthenticated(false);
      setError(null);
      navigate('/', { replace: true });
    }
  };

  const updateUser = (updatedData) => {
    setUser(prev => ({ ...prev, ...updatedData }));
  };

  const value = {
    user,
    setUser,
    isAuthenticated,
    setIsAuthenticated,
    loading,
    error,
    setError,
    handleLogin,
    handleRegister,
    logout,
    checkAuth,
    updateUser
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
