import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import io from 'socket.io-client';
import { toast } from 'sonner';
import { useAuth } from './AuthContext';
import { getAuthToken } from '../lib/authToken';

const SocketContext = createContext();
const API_URL = process.env.REACT_APP_BACKEND_URL;

export const useSocket = () => {
  const context = useContext(SocketContext);
  if (!context) throw new Error('useSocket must be used within SocketProvider');
  return context;
};

/**
 * One socket per signed-in tab, shared by every feature.
 *
 * Socket.IO reconnects by itself but gets a NEW id and is in no rooms afterwards,
 * so each feature re-joins its own rooms on the "connect" event.
 */
export const SocketProvider = ({ children }) => {
  const { isAuthenticated, loading, checkAuth } = useAuth();
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (loading || !isAuthenticated) return undefined;

    const s = io(API_URL, {
      transports: ['websocket', 'polling'],
      withCredentials: true,
      // A function, so every reconnect sends the current token.
      auth: (cb) => cb({ token: getAuthToken() || undefined }),
      reconnectionDelay: 500,
      reconnectionDelayMax: 10000,
      randomizationFactor: 0.5 // spreads clients out after a server restart
    });

    s.on('connect', () => setConnected(true));
    s.on('disconnect', (reason) => {
      setConnected(false);
      // The server closed it on purpose (signed out elsewhere, blocked, password changed).
      if (reason === 'io server disconnect') checkAuth();
    });
    s.on('connect_error', (error) => {
      if (/session|authentication|suspended/i.test(error.message)) checkAuth();
    });
    s.on('account_blocked', ({ message }) => toast.error(message || 'Your account has been suspended.'));

    setSocket(s);
    return () => {
      s.close();
      setSocket(null);
      setConnected(false);
    };
  }, [isAuthenticated, loading, checkAuth]);

  const value = useMemo(() => ({ socket, connected }), [socket, connected]);
  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
};
