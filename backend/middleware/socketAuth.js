import * as cookie from 'cookie';
import { resolveSessionUser } from '../services/authService.js';

/** Socket.IO handshake authentication; same rules as the REST verifyToken middleware. */
export const socketAuthMiddleware = async (socket, next) => {
  try {
    let token = socket.handshake.auth?.token;
    if (typeof token !== 'string' || !token) {
      token = socket.handshake.headers.cookie
        ? cookie.parse(socket.handshake.headers.cookie).session_token
        : null;
    }

    const result = await resolveSessionUser(token);
    if (!result.ok) return next(new Error(result.error));

    const { user_id, name, email, role, picture } = result.user;
    socket.data.user = { user_id, name, email, role, picture };
    socket.data.tokenHash = result.tokenHash;
    return next();
  } catch {
    return next(new Error('Authentication failed'));
  }
};
