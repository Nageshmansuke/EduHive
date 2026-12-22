import { getRedis } from '../config/redis.js';

/**
 * Live video-room state: who is in a room, who hosts it, who was removed.
 *
 * Two implementations behind one async interface:
 *   MemoryRoomStore - single instance, no dependencies.
 *   RedisRoomStore  - shared by all instances; multi-step changes are Lua
 *                     scripts, which Redis runs atomically.
 *
 * Rooms are temporary, so they live here and not in MongoDB. The durable facts
 * (session, attendance, ended) are in the LiveSession collection.
 */
const ACTIVE_TTL_S = 12 * 60 * 60;
const ENDED_TTL_S = 60 * 60;

export class MemoryRoomStore {
  rooms = new Map(); // id -> { meta, participants: Map, kicked: Set }

  async getRoom(id) {
    return this.rooms.get(id)?.meta || null;
  }

  async createIfAbsent(id, meta) {
    if (!this.rooms.has(id)) {
      this.rooms.set(id, { meta: { ...meta, status: 'ACTIVE' }, participants: new Map(), kicked: new Set() });
    }
    return this.rooms.get(id).meta;
  }

  /** 'ok' | 'full' | 'gone' */
  async addParticipant(id, socketId, participant, max) {
    const room = this.rooms.get(id);
    if (!room || room.meta.status !== 'ACTIVE') return 'gone';
    if (!room.participants.has(socketId) && room.participants.size >= max) return 'full';
    room.participants.set(socketId, participant);
    return 'ok';
  }

  async updateParticipant(id, socketId, patch) {
    const p = this.rooms.get(id)?.participants.get(socketId);
    if (!p) return null;
    Object.assign(p, patch);
    return p;
  }

  /** Removes the participant and deletes the room if that left it empty. */
  async removeParticipant(id, socketId) {
    const room = this.rooms.get(id);
    const p = room?.participants.get(socketId);
    if (!p) return null;
    room.participants.delete(socketId);
    if (room.participants.size === 0 && room.meta.status === 'ACTIVE' && room.kicked.size === 0) this.rooms.delete(id);
    return p;
  }

  async getParticipant(id, socketId) {
    return this.rooms.get(id)?.participants.get(socketId) || null;
  }

  async listParticipants(id) {
    return [...(this.rooms.get(id)?.participants.values() || [])];
  }

  async setHost(id, userId, role) {
    const room = this.rooms.get(id);
    if (room) Object.assign(room.meta, { host_user_id: userId, host_role: role });
  }

  async kick(id, userId) {
    this.rooms.get(id)?.kicked.add(userId);
  }

  async isKicked(id, userId) {
    return Boolean(this.rooms.get(id)?.kicked.has(userId));
  }

  /** True only for the caller that actually ended the room. */
  async endRoom(id) {
    const room = this.rooms.get(id);
    if (!room || room.meta.status === 'ENDED') return false;
    room.meta.status = 'ENDED';
    room.participants.clear();
    setTimeout(() => this.rooms.delete(id), ENDED_TTL_S * 1000).unref();
    return true;
  }
}

const CREATE = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  redis.call('HSET', KEYS[1], 'status', 'ACTIVE', unpack(ARGV, 2))
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return redis.call('HGETALL', KEYS[1])`;

const ADD = `
if redis.call('HGET', KEYS[1], 'status') ~= 'ACTIVE' then return 'gone' end
if redis.call('HEXISTS', KEYS[2], ARGV[1]) == 0 and redis.call('HLEN', KEYS[2]) >= tonumber(ARGV[3]) then return 'full' end
redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[4]); redis.call('EXPIRE', KEYS[2], ARGV[4])
return 'ok'`;

const REMOVE = `
local p = redis.call('HGET', KEYS[2], ARGV[1])
if not p then return false end
redis.call('HDEL', KEYS[2], ARGV[1])
if redis.call('HLEN', KEYS[2]) == 0 and redis.call('HGET', KEYS[1], 'status') == 'ACTIVE' and redis.call('EXISTS', KEYS[3]) == 0 then
  redis.call('DEL', KEYS[1])
end
return p`;

const PATCH = `
local p = redis.call('HGET', KEYS[1], ARGV[1])
if not p then return false end
local obj = cjson.decode(p)
for k, v in pairs(cjson.decode(ARGV[2])) do obj[k] = v end
local out = cjson.encode(obj)
redis.call('HSET', KEYS[1], ARGV[1], out)
return out`;

const END = `
local s = redis.call('HGET', KEYS[1], 'status')
if not s or s == 'ENDED' then return 0 end
redis.call('HSET', KEYS[1], 'status', 'ENDED')
redis.call('EXPIRE', KEYS[1], ARGV[1])
redis.call('DEL', KEYS[2])
return 1`;

export class RedisRoomStore {
  constructor(redis) {
    this.redis = redis;
  }

  // {id} is a hash tag: all keys of one room land on the same Redis Cluster slot.
  meta = (id) => `room:{${id}}`;
  parts = (id) => `room:{${id}}:participants`;
  kicked = (id) => `room:{${id}}:kicked`;

  async getRoom(id) {
    const h = await this.redis.hgetall(this.meta(id));
    return h.status ? h : null;
  }

  async createIfAbsent(id, meta) {
    const fields = Object.entries(meta).filter(([, v]) => v != null).flatMap(([k, v]) => [k, String(v)]);
    const flat = await this.redis.eval(CREATE, 1, this.meta(id), ACTIVE_TTL_S, ...fields);
    const out = {};
    for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
    return out;
  }

  addParticipant(id, socketId, participant, max) {
    return this.redis.eval(ADD, 2, this.meta(id), this.parts(id), socketId, JSON.stringify(participant), max, ACTIVE_TTL_S);
  }

  async updateParticipant(id, socketId, patch) {
    const raw = await this.redis.eval(PATCH, 1, this.parts(id), socketId, JSON.stringify(patch));
    return raw ? JSON.parse(raw) : null;
  }

  async removeParticipant(id, socketId) {
    const raw = await this.redis.eval(REMOVE, 3, this.meta(id), this.parts(id), this.kicked(id), socketId);
    return raw ? JSON.parse(raw) : null;
  }

  async getParticipant(id, socketId) {
    const raw = await this.redis.hget(this.parts(id), socketId);
    return raw ? JSON.parse(raw) : null;
  }

  async listParticipants(id) {
    return (await this.redis.hvals(this.parts(id))).map((v) => JSON.parse(v));
  }

  async setHost(id, userId, role) {
    if (await this.redis.exists(this.meta(id))) {
      await this.redis.hset(this.meta(id), { host_user_id: userId, host_role: role });
    }
  }

  async kick(id, userId) {
    await this.redis.multi().sadd(this.kicked(id), userId).expire(this.kicked(id), ACTIVE_TTL_S).exec();
  }

  async isKicked(id, userId) {
    return (await this.redis.sismember(this.kicked(id), userId)) === 1;
  }

  async endRoom(id) {
    return (await this.redis.eval(END, 2, this.meta(id), this.parts(id), ENDED_TTL_S)) === 1;
  }
}

let store = null;
export const getRoomStore = () => {
  if (!store) {
    const redis = getRedis();
    store = redis ? new RedisRoomStore(redis) : new MemoryRoomStore();
  }
  return store;
};
