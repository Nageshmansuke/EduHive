import crypto from 'crypto';

export const DEFAULT_STUN_URL = 'stun:stun.l.google.com:19302';
const DEFAULT_TURN_TTL_SECONDS = 3600;

const parseUrlList = (raw, pattern) => {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && pattern.test(entry));
};

const buildShortLivedTurnAuth = (secret, userId, ttlSeconds) => {
  const ttl = Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? ttlSeconds : DEFAULT_TURN_TTL_SECONDS;
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  const safeUser = typeof userId === 'string' && userId.trim() ? userId.trim() : 'user';
  const username = `${expiresAt}:${safeUser}`;
  const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential };
};

/**
 * Build WebRTC ICE server configuration from environment variables.
 * Never logs credentials; omits invalid or unauthenticated TURN entries.
 */
export const buildIceServersConfig = (env = process.env, { userId } = {}) => {
  const stunUrls = parseUrlList(env.WEBRTC_STUN_URLS, /^stuns?:[^\s]+$/i);
  const iceServers = [
    { urls: stunUrls.length > 0 ? stunUrls : DEFAULT_STUN_URL }
  ];

  const turnUrls = parseUrlList(env.WEBRTC_TURN_URLS, /^turns?:[^\s]+$/i);
  if (turnUrls.length > 0) {
    const turnSecret = typeof env.WEBRTC_TURN_SECRET === 'string' ? env.WEBRTC_TURN_SECRET.trim() : '';
    const turnUsername = typeof env.WEBRTC_TURN_USERNAME === 'string' ? env.WEBRTC_TURN_USERNAME.trim() : '';
    const turnCredential = typeof env.WEBRTC_TURN_CREDENTIAL === 'string' ? env.WEBRTC_TURN_CREDENTIAL.trim() : '';

    if (turnSecret) {
      const ttl = parseInt(env.WEBRTC_TURN_TTL_SECONDS, 10);
      const { username, credential } = buildShortLivedTurnAuth(turnSecret, userId, ttl);
      iceServers.push({ urls: turnUrls, username, credential });
    } else if (turnUsername && turnCredential) {
      iceServers.push({
        urls: turnUrls,
        username: turnUsername,
        credential: turnCredential
      });
    } else {
      console.warn('WEBRTC_TURN_URLS is set without valid TURN credentials; falling back to STUN-only.');
    }
  }

  return { iceServers };
};
