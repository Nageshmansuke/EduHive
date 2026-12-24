import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';

dotenv.config();

const INSECURE_SECRETS = new Set(['your-secret-key', 'secret', 'changeme', 'jwt_secret']);
const JWT_ISSUER = 'eduhive-api';
const JWT_AUDIENCE = 'eduhive-client';
const JWT_ALGORITHM = 'HS256';
const JWT_EXPIRES_IN = '7d';

export const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  const isProduction = process.env.NODE_ENV === 'production';

  if (!secret || INSECURE_SECRETS.has(secret)) {
    throw new Error('FATAL: JWT_SECRET must be set to a strong, non-default value.');
  }

  if (isProduction && secret.length < 32) {
    throw new Error('FATAL: JWT_SECRET must be at least 32 characters in production.');
  }

  return secret;
};

export const signSessionToken = (payload) =>
  jwt.sign(payload, getJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    expiresIn: JWT_EXPIRES_IN,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE
  });

// A separate audience, so a file link can never be used as a login and the reverse.
const FILE_AUDIENCE = 'eduhive-file';

export const signFileToken = ({ user_id, path }) =>
  jwt.sign({ user_id, path }, getJwtSecret(), {
    algorithm: JWT_ALGORITHM, expiresIn: '2h', issuer: JWT_ISSUER, audience: FILE_AUDIENCE // long enough to watch a lecture
  });

export const verifyFileToken = (token) =>
  jwt.verify(token, getJwtSecret(), { algorithms: [JWT_ALGORITHM], issuer: JWT_ISSUER, audience: FILE_AUDIENCE });

export const verifySessionToken = (token) =>
  jwt.verify(token, getJwtSecret(), {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE
  });
