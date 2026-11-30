import WhiteboardSession from '../models/WhiteboardSession.js';

export const MAX_WHITEBOARD_ACTIONS = 3000;
export const WHITEBOARD_AUTOSAVE_MS = 2000;
const DELETED_TOMBSTONE_TTL_MS = 5 * 60 * 1000;

// session_id -> { actions: [], sockets: Map<socket.id, { user_id, name, can_draw }>, created_at, last_activity }
const whiteboardStates = new Map();
const whiteboardSaveTimers = new Map();
const deletedSessions = new Map(); // session_id -> deletedAt ms
const inFlightFlushes = new Map(); // session_id -> Promise<boolean>

export const cancelWhiteboardAutosave = (sessionId) => {
  if (whiteboardSaveTimers.has(sessionId)) {
    clearTimeout(whiteboardSaveTimers.get(sessionId));
    whiteboardSaveTimers.delete(sessionId);
  }
};

export const flushWhiteboardToDb = async (sessionId) => {
  if (deletedSessions.has(sessionId)) return true;
  const session = whiteboardStates.get(sessionId);
  if (!session) return true;

  if (inFlightFlushes.has(sessionId)) {
    return inFlightFlushes.get(sessionId);
  }

  const flushPromise = (async () => {
    try {
      await WhiteboardSession.updateOne(
        { session_id: sessionId },
        {
          $set: {
            actions: session.actions,
            actions_updated_at: new Date()
          }
        }
      );
      return true;
    } catch (error) {
      console.error(`Whiteboard autosave failed for ${sessionId}:`, error.message);
      return false;
    } finally {
      inFlightFlushes.delete(sessionId);
    }
  })();

  inFlightFlushes.set(sessionId, flushPromise);
  return flushPromise;
};

export const scheduleWhiteboardAutosave = (sessionId) => {
  if (deletedSessions.has(sessionId)) return;
  cancelWhiteboardAutosave(sessionId);
  const timer = setTimeout(async () => {
    whiteboardSaveTimers.delete(sessionId);
    const ok = await flushWhiteboardToDb(sessionId);
    if (!ok && whiteboardStates.has(sessionId) && !deletedSessions.has(sessionId)) {
      // Retry later so latest strokes are not silently lost on transient DB errors.
      scheduleWhiteboardAutosave(sessionId);
    }
  }, WHITEBOARD_AUTOSAVE_MS);
  whiteboardSaveTimers.set(sessionId, timer);
};

/**
 * Initialize (if cold) or join an in-memory whiteboard room.
 */
export const initOrJoinWhiteboard = (sessionId, savedActions, socketId, participant, maxParticipants) => {
  deletedSessions.delete(sessionId);

  if (!whiteboardStates.has(sessionId)) {
    const initialActions = Array.isArray(savedActions) ? savedActions : [];
    whiteboardStates.set(sessionId, {
      actions: initialActions.slice(-MAX_WHITEBOARD_ACTIONS),
      sockets: new Map(),
      created_at: new Date(),
      last_activity: new Date()
    });
  }

  const session = whiteboardStates.get(sessionId);
  if (!session.sockets.has(socketId) && session.sockets.size >= maxParticipants) {
    return { ok: false, reason: 'This whiteboard session is at full capacity' };
  }

  session.sockets.set(socketId, participant);
  session.last_activity = new Date();

  return {
    ok: true,
    state: {
      actions: session.actions,
      participant_count: session.sockets.size,
      can_draw: participant.can_draw
    }
  };
};

/**
 * Remove a socket from a whiteboard room; flush and drop state if empty
 * (re-checking state identity and emptiness after await to prevent reconnect races).
 */
export const leaveWhiteboardSocket = async (sessionId, socketId) => {
  const session = whiteboardStates.get(sessionId);
  if (!session || !session.sockets.has(socketId)) {
    return { left: false, empty: false, participant_count: session?.sockets.size || 0 };
  }

  session.sockets.delete(socketId);
  session.last_activity = new Date();

  if (session.sockets.size === 0) {
    cancelWhiteboardAutosave(sessionId);
    const flushed = await flushWhiteboardToDb(sessionId);
    const current = whiteboardStates.get(sessionId);
    if (flushed && current === session && session.sockets.size === 0) {
      whiteboardStates.delete(sessionId);
    } else if (!flushed && current === session && !deletedSessions.has(sessionId)) {
      scheduleWhiteboardAutosave(sessionId);
    }
    return { left: true, empty: current?.sockets.size === 0, participant_count: current?.sockets.size || 0 };
  }

  return { left: true, empty: false, participant_count: session.sockets.size };
};

/**
 * Remove a disconnecting socket from any whiteboard rooms it joined.
 */
export const removeSocketFromAllWhiteboards = async (socketId) => {
  const results = [];
  for (const [sessionId, session] of whiteboardStates.entries()) {
    if (session.sockets.has(socketId)) {
      const res = await leaveWhiteboardSocket(sessionId, socketId);
      results.push({ sessionId, ...res });
    }
  }
  return results;
};

export const canSocketDraw = (sessionId, socketId) => {
  const session = whiteboardStates.get(sessionId);
  return !!session?.sockets.get(socketId)?.can_draw;
};

export const recordDrawAction = (sessionId, action) => {
  const session = whiteboardStates.get(sessionId);
  if (!session) return false;
  session.actions.push(action);
  if (session.actions.length > MAX_WHITEBOARD_ACTIONS) {
    session.actions.splice(0, session.actions.length - MAX_WHITEBOARD_ACTIONS);
  }
  session.last_activity = new Date();
  scheduleWhiteboardAutosave(sessionId);
  return true;
};

export const undoWhiteboardAction = (sessionId, undoneActionId) => {
  const session = whiteboardStates.get(sessionId);
  if (!session) return;
  const idx = session.actions.findIndex((a) => a.id === undoneActionId);
  if (idx !== -1) session.actions.splice(idx, 1);
  session.last_activity = new Date();
  scheduleWhiteboardAutosave(sessionId);
};

export const redoWhiteboardAction = (sessionId, action) => {
  const session = whiteboardStates.get(sessionId);
  if (!session) return;
  session.actions.push(action);
  if (session.actions.length > MAX_WHITEBOARD_ACTIONS) {
    session.actions.splice(0, session.actions.length - MAX_WHITEBOARD_ACTIONS);
  }
  session.last_activity = new Date();
  scheduleWhiteboardAutosave(sessionId);
};

export const clearWhiteboardActions = (sessionId) => {
  const session = whiteboardStates.get(sessionId);
  if (!session) return;
  session.actions = [];
  session.last_activity = new Date();
  scheduleWhiteboardAutosave(sessionId);
};

export const saveWhiteboardNow = async (sessionId) => {
  const session = whiteboardStates.get(sessionId);
  if (!session) return null;
  session.last_activity = new Date();
  cancelWhiteboardAutosave(sessionId);
  const ok = await flushWhiteboardToDb(sessionId);
  if (!ok && whiteboardStates.get(sessionId) === session && !deletedSessions.has(sessionId)) {
    scheduleWhiteboardAutosave(sessionId);
  }
  return session.actions.length;
};

/**
 * Clear in-memory state and cancel pending autosaves on REST deletion.
 */
export const clearWhiteboardState = (sessionId) => {
  deletedSessions.set(sessionId, Date.now());
  cancelWhiteboardAutosave(sessionId);
  whiteboardStates.delete(sessionId);
};

/**
 * Push a live permission change into connected sockets for a session.
 */
export const updateWhiteboardPermission = (sessionId, userId, canDraw) => {
  const session = whiteboardStates.get(sessionId);
  if (!session) return;
  for (const participant of session.sockets.values()) {
    if (participant.user_id === userId) {
      participant.can_draw = canDraw;
    }
  }
};

/**
 * Persist immediately or sync memory from a REST PUT /:session_id/actions save.
 */
export const persistWhiteboardActions = (sessionId, actions, opts = {}) => {
  if (opts.fromClient && Array.isArray(actions)) {
    const session = whiteboardStates.get(sessionId);
    if (session) {
      session.actions = actions.slice(-MAX_WHITEBOARD_ACTIONS);
      session.last_activity = new Date();
    }
    return;
  }
  cancelWhiteboardAutosave(sessionId);
  return flushWhiteboardToDb(sessionId);
};

/**
 * Flush and drop inactive whiteboard sessions; prune expired deletion tombstones.
 */
export const cleanupInactiveWhiteboards = async (maxIdleMs = 10 * 60 * 1000) => {
  const now = Date.now();
  const cleaned = [];

  for (const [sessionId, session] of whiteboardStates.entries()) {
    if (now - session.last_activity > maxIdleMs) {
      cancelWhiteboardAutosave(sessionId);
      const flushed = await flushWhiteboardToDb(sessionId);
      const current = whiteboardStates.get(sessionId);
      if (flushed && current === session && session.sockets.size === 0) {
        whiteboardStates.delete(sessionId);
        cleaned.push(sessionId);
      }
    }
  }

  for (const [sessionId, deletedAt] of deletedSessions.entries()) {
    if (now - deletedAt > DELETED_TOMBSTONE_TTL_MS) {
      deletedSessions.delete(sessionId);
    }
  }

  return cleaned;
};

/**
 * Cancel pending autosave timers and flush all active whiteboard states to MongoDB
 * during shutdown. Preserves active states in memory if persistence fails.
 */
export const flushAllWhiteboards = async () => {
  const sessionIds = Array.from(whiteboardStates.keys());
  let flushed = 0;
  let failed = 0;

  for (const sessionId of sessionIds) {
    cancelWhiteboardAutosave(sessionId);
    const ok = await flushWhiteboardToDb(sessionId);
    if (ok) {
      flushed += 1;
    } else {
      failed += 1;
    }
  }

  return { total: sessionIds.length, flushed, failed };
};

// Exposed for diagnostic/testing inspection only (read-only view).
export const _getWhiteboardStateForTest = (sessionId) => whiteboardStates.get(sessionId);
export const _hasPendingAutosaveForTest = (sessionId) => whiteboardSaveTimers.has(sessionId);
