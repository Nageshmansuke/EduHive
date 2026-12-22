import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';

const API_URL = process.env.REACT_APP_BACKEND_URL;
const PAGE = 50;
const RETRY_DELAYS_MS = [500, 1500, 4000];
// Servers may differ slightly on the time, so catch-up re-reads a few seconds.
// The overlap is harmless because messages are merged by id.
const CATCH_UP_OVERLAP_MS = 5000;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const newId = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
const byTime = (a, b) => new Date(a.created_at) - new Date(b.created_at) || String(a.message_id).localeCompare(String(b.message_id));

/** Merge without duplicates. A message is the same if either its server id or its client id matches. */
export const mergeMessages = (current, incoming) => {
  const next = [...current];
  for (const msg of incoming) {
    const i = next.findIndex((m) =>
      (m.message_id && m.message_id === msg.message_id)
      || (m.client_message_id && m.client_message_id === msg.client_message_id));
    if (i === -1) next.push(msg);
    else next[i] = { ...msg };
  }
  return next.sort(byTime);
};

/**
 * Session chat with at-least-once sending and exactly-once display.
 *  - subscribe first, then load history, so nothing falls in between;
 *  - after a reconnect, fetch what was missed;
 *  - a retried send keeps its client_message_id, so the server stores it once.
 */
export const useSessionChat = (sessionId) => {
  const { user } = useAuth();
  const { socket, connected } = useSocket();
  const [messages, setMessages] = useState([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [online, setOnline] = useState(0);
  const [error, setError] = useState(null);
  const newestRef = useRef(null);

  useEffect(() => {
    const stored = messages.filter((m) => m.message_id);
    newestRef.current = stored.length ? stored[stored.length - 1].created_at : null;
  }, [messages]);

  const load = useCallback(async (params) => {
    const res = await axios.get(`${API_URL}/api/session-chat/${sessionId}`, { params: { limit: PAGE, ...params }, withCredentials: true });
    return { items: res.data || [], more: res.headers['x-has-more'] === 'true' };
  }, [sessionId]);

  useEffect(() => {
    if (!socket || !sessionId) return undefined;
    let active = true;
    newestRef.current = null;
    setMessages([]);
    setHasOlder(false);

    const onMessage = (msg) => {
      if (msg.session_id === sessionId) setMessages((prev) => mergeMessages(prev, [msg]));
    };
    const onPresence = (p) => {
      if (p.session_id === sessionId) setOnline(p.online);
    };

    const sync = async () => {
      try {
        const ack = await socket.timeout(8000).emitWithAck('join_chat_room', { session_id: sessionId });
        if (!active) return;
        if (!ack.ok) {
          setError(ack.error);
          return;
        }
        if (newestRef.current) {
          let after = new Date(new Date(newestRef.current).getTime() - CATCH_UP_OVERLAP_MS).toISOString();
          for (let more = true; more && active;) {
            const page = await load({ after, limit: 100 });
            setMessages((prev) => mergeMessages(prev, page.items));
            const last = page.items[page.items.length - 1]?.created_at;
            more = page.more && Boolean(last) && last !== after;
            after = last;
          }
        } else {
          const page = await load();
          if (!active) return;
          setMessages((prev) => mergeMessages(prev, page.items));
          setHasOlder(page.more);
        }
        setError(null);
      } catch (err) {
        if (active) setError(err.response?.data?.error || 'Could not load the chat. Retrying when the connection returns.');
      }
    };

    socket.on('new_chat_message', onMessage);
    socket.on('chat_presence', onPresence);
    socket.on('connect', sync); // also fires after every reconnect
    if (socket.connected) sync();

    return () => {
      active = false;
      socket.off('new_chat_message', onMessage);
      socket.off('chat_presence', onPresence);
      socket.off('connect', sync);
      socket.emit('leave_chat_room', { session_id: sessionId });
    };
  }, [socket, sessionId, load]);

  const deliver = useCallback(async (draft) => {
    const patch = (fields) => setMessages((prev) => prev.map((m) => (m.client_message_id === draft.client_message_id && !m.message_id ? { ...m, ...fields } : m)));
    patch({ status: 'sending' });
    for (let attempt = 0; ; attempt += 1) {
      try {
        const res = await axios.post(`${API_URL}/api/session-chat`, {
          session_id: sessionId, message: draft.message, client_message_id: draft.client_message_id
        }, { withCredentials: true });
        setMessages((prev) => mergeMessages(prev, [res.data]));
        return;
      } catch (err) {
        const status = err.response?.status;
        // No reply or a server error may be temporary. A 4xx will not fix itself.
        const temporary = !status || status >= 500 || status === 429;
        if (!temporary || attempt >= RETRY_DELAYS_MS.length) {
          patch({ status: 'failed', failure: err.response?.data?.error || 'Not sent' });
          return;
        }
        await wait(RETRY_DELAYS_MS[attempt]);
      }
    }
  }, [sessionId]);

  const send = useCallback((text) => {
    const message = text.trim();
    if (!message) return;
    const draft = {
      client_message_id: newId(), session_id: sessionId, user_id: user.user_id, user_name: user.name,
      message, created_at: new Date().toISOString(), status: 'sending'
    };
    setMessages((prev) => [...prev, draft]);
    deliver(draft);
  }, [sessionId, user, deliver]);

  const loadOlder = useCallback(async () => {
    const first = messages.find((m) => m.message_id);
    if (!first) return;
    const page = await load({ before: first.message_id });
    setMessages((prev) => mergeMessages(prev, page.items));
    setHasOlder(page.more);
  }, [messages, load]);

  return { messages, send, retry: deliver, hasOlder, loadOlder, online, connected, error };
};
