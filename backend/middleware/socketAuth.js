import cookie from 'cookie';
import { resolveSessionUser } from '../services/authService.js';

/**
 * Socket.IO connection middleware mirroring middleware/auth.js's verifyToken
 * for REST via the shared authService.resolveSessionUser().
 */
export const socketAuthMiddleware = async (socket, next) => {
  try {
    let token = socket.handshake.auth?.token;

    if (!token && socket.handshake.headers.cookie) {
      const cookies = cookie.parse(socket.handshake.headers.cookie);
      token = cookies.session_token;
    }

    const result = await resolveSessionUser(token);
    if (!result.ok) {
      return next(new Error(result.error));
    }

    const { user } = result;
    const authUser = {
      user_id: user.user_id,
      name: user.name,
      email: user.email,
      role: user.role,
      picture: user.picture
    };

    socket.data.user = authUser;
    socket.user = authUser;

    next();
  } catch (error) {
    next(new Error('Authentication failed'));
  }
};
