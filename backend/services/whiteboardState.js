import WhiteboardSession from '../models/WhiteboardSession.js';
import { isRedisEnabled } from '../config/redis.js';
import { log } from '../utils/logger.js';

/**
 * Live whiteboard strokes.
 *
 * Strokes arrive many times per second, so they are applied in memory, broadcast
 * at once, and written to MongoDB in one batch after 2 s of quiet, or at the
 * latest every 10 s while drawing continues (write-behind). A crash can lose at
 * most those last seconds; a normal shutdown flushes everything first.
 *
 * With several instances, each operation is also sent to the other instances
 * holding the same board, and an instance opening a board asks its peers for
 * their copy because MongoDB may be a few seconds behind.
 */
export const MAX_WHITEBOARD_ACTIONS = 3000;
const AUTOSAVE_QUIET_MS = 2000;
const AUTOSAVE_MAX_WAIT_MS = 10_000;

const boards = new Map(); // id -> { actions, sockets, dirtySince, last_activity, loading }
const timers = new Map();
const flushing = new Map();
let clusterIo = null;

const cancelTimer = (id) => {
  clearTimeout(timers.get(id));
  timers.delete(id);
};

const flush = async (id) => {
  const board = boards.get(id);
  if (!board?.dirtySince) return true;
  if (flushing.has(id)) {
    await flushing.get(id);
    return flush(id); // strokes may have arrived while that write was running
  }
  const job = (async () => {
    const dirtySince = board.dirtySince;
    board.dirtySince = null;
    try {
      await WhiteboardSession.updateOne({ session_id: id }, { $set: { actions: board.actions, actions_updated_at: new Date() } });
      return true;
    } catch (err) {
      board.dirtySince = board.dirtySince || dirtySince;
      log.error('whiteboard save failed', { session_id: id, error: err.message });
      return false;
    } finally {
      flushing.delete(id);
    }
  })();
  flushing.set(id, job);
  return job;
};

const schedule = (id) => {
  const board = boards.get(id);
  if (!board) return;
  board.dirtySince = board.dirtySince || Date.now();
  cancelTimer(id);
  const wait = Math.max(0, Math.min(AUTOSAVE_QUIET_MS, board.dirtySince + AUTOSAVE_MAX_WAIT_MS - Date.now()));
  timers.set(id, setTimeout(async () => {
    timers.delete(id);
    if (!(await flush(id)) && boards.has(id)) setTimeout(() => boards.has(id) && schedule(id), AUTOSAVE_QUIET_MS).unref();
  }, wait));
};

const mutate = (board, op) => {
  if (op.type === 'add') {
    if (board.actions.some((a) => a.id === op.action.id)) return; // re-delivered stroke
    board.actions.push(op.action);
    if (board.actions.length > MAX_WHITEBOARD_ACTIONS) board.actions.splice(0, board.actions.length - MAX_WHITEBOARD_ACTIONS);
  } else if (op.type === 'remove') {
    board.actions = board.actions.filter((a) => a.id !== op.id);
  } else if (op.type === 'clear') {
    board.actions = [];
  } else if (op.type === 'replace') {
    board.actions = op.actions.slice(-MAX_WHITEBOARD_ACTIONS);
  }
  board.last_activity = Date.now();
};

const tellPeers = (message) => {
  if (clusterIo) clusterIo.serverSideEmit('wb_cluster', message);
};

export const initWhiteboardCluster = (io) => {
  if (!isRedisEnabled()) return;
  clusterIo = io;
  io.on('wb_cluster', (msg) => {
    const board = boards.get(msg.id);
    if (!board) return;
    if (msg.kind === 'op') {
      if (board.loading) board.pending.push(msg.op);
      else mutate(board, msg.op); // the sending instance does the saving
    } else if (msg.kind === 'permission') {
      setPermission(board, msg.userId, msg.canDraw);
    } else if (msg.kind === 'drop') {
      dropBoard(msg.id);
    }
  });
  io.on('wb_fetch', (id, reply) => {
    const board = boards.get(id);
    reply(board && !board.loading ? { actions: board.actions, at: board.last_activity } : null);
  });
};

const loadActions = async (id) => {
  if (clusterIo) {
    try {
      const copies = (await clusterIo.serverSideEmitWithAck('wb_fetch', id)).filter(Boolean);
      if (copies.length) return copies.sort((a, b) => b.at - a.at)[0].actions;
    } catch (err) {
      log.warn('whiteboard peer fetch failed; using the database copy', { error: err.message });
    }
  }
  const saved = await WhiteboardSession.findOne({ session_id: id }, { _id: 0, actions: 1 }).lean();
  return Array.isArray(saved?.actions) ? saved.actions : [];
};

/** Register a socket on a board, loading it if this instance does not hold it. Returns the strokes. */
export const joinWhiteboard = async (id, socketId, participant) => {
  let board = boards.get(id);
  if (!board) {
    board = { actions: [], sockets: new Map(), dirtySince: null, last_activity: Date.now(), pending: [] };
    // Everyone arriving during the load awaits this same promise.
    board.loading = loadActions(id).then((actions) => {
      board.actions = actions.slice(-MAX_WHITEBOARD_ACTIONS);
      board.pending.forEach((op) => mutate(board, op));
      board.pending = [];
      board.loading = null;
    }).catch((err) => {
      if (boards.get(id) === board) boards.delete(id);
      throw err;
    });
    boards.set(id, board);
  }
  board.sockets.set(socketId, participant);
  if (board.loading) await board.loading;
  board.last_activity = Date.now();
  return board.actions;
};

export const leaveWhiteboardSocket = async (id, socketId) => {
  const board = boards.get(id);
  if (!board?.sockets.delete(socketId)) return false;
  if (board.sockets.size === 0) {
    cancelTimer(id);
    const saved = await flush(id);
    // Someone may have joined, or drawn, while the save was running.
    if (boards.get(id) === board && board.sockets.size === 0) {
      if (saved && !board.dirtySince) boards.delete(id);
      else schedule(id);
    }
  }
  return true;
};

export const canSocketDraw = (id, socketId) => {
  const board = boards.get(id);
  return Boolean(board && !board.loading && board.sockets.get(socketId)?.can_draw);
};

export const applyWhiteboardOp = (id, op) => {
  const board = boards.get(id);
  if (!board) return;
  mutate(board, op);
  schedule(id);
  tellPeers({ kind: 'op', id, op });
};

export const saveWhiteboardNow = async (id) => {
  const board = boards.get(id);
  if (!board) return null;
  cancelTimer(id);
  if (!(await flush(id))) schedule(id);
  return board.actions.length;
};

/** A REST save replaced the strokes in MongoDB: align live copies with it. */
export const replaceWhiteboardActions = (id, actions) => {
  const op = { type: 'replace', actions };
  const board = boards.get(id);
  if (board) mutate(board, op);
  tellPeers({ kind: 'op', id, op });
};

const setPermission = (board, userId, canDraw) => {
  for (const p of board.sockets.values()) if (p.user_id === userId) p.can_draw = canDraw;
};
export const updateWhiteboardPermission = (id, userId, canDraw) => {
  const board = boards.get(id);
  if (board) setPermission(board, userId, canDraw);
  tellPeers({ kind: 'permission', id, userId, canDraw });
};

const dropBoard = (id) => {
  cancelTimer(id);
  boards.delete(id);
};
/** Board deleted: forget it everywhere without saving. */
export const clearWhiteboardState = (id) => {
  dropBoard(id);
  tellPeers({ kind: 'drop', id });
};

export const cleanupInactiveWhiteboards = async (maxIdleMs = 10 * 60 * 1000) => {
  for (const [id, board] of boards) {
    if (board.sockets.size === 0 && Date.now() - board.last_activity > maxIdleMs && (await flush(id)) && board.sockets.size === 0) dropBoard(id);
  }
};

export const flushAllWhiteboards = async () => {
  const ids = [...boards.keys()];
  const results = await Promise.all(ids.map((id) => { cancelTimer(id); return flush(id); }));
  const flushed = results.filter(Boolean).length;
  return { total: ids.length, flushed, failed: ids.length - flushed };
};
