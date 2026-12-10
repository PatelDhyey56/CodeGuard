import crypto from 'node:crypto';
import {
  createUserProfile,
  createUserSession,
  deleteSessionByTokenHash,
  getSessionUserByTokenHash,
  getUserByUserCode,
  getUserByUsername,
  getUserByUsernameOrCode,
  toPublicUserDto,
} from '../db/database.js';
import { PublicUserDto } from '../types/index.js';

const USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SESSION_TTL_DAYS = 14;

/** Generates a strictly unique 10-character uppercase alphanumeric user ID. */
export function generateUnique10CharUserCode(): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = '';
    for (let i = 0; i < 10; i += 1) {
      code += USER_CODE_ALPHABET[crypto.randomInt(0, USER_CODE_ALPHABET.length)];
    }
    if (!getUserByUserCode(code)) {
      return code;
    }
  }
  throw new Error('Failed to generate a unique 10-character user ID.');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^([0-9a-fA-F]{128})$/.test(expectedHex)) return false;

  try {
    const actualBuf = crypto.scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createSessionTokenForUser(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(
    Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();
  createUserSession({ userId, tokenHash, expiresAt });
  return rawToken;
}

export function registerUserProfile(input: {
  username: string;
  displayName?: string;
  password: string;
}): { user: PublicUserDto; token: string } {
  const username = input.username.trim().toLowerCase();
  const displayName = (input.displayName || input.username).trim();
  const password = input.password;

  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
    throw new Error(
      'Username must be 3-32 characters (letters, numbers, dot, underscore, or hyphen).'
    );
  }
  if (displayName.length < 2 || displayName.length > 60) {
    throw new Error('Display name must be between 2 and 60 characters.');
  }
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }

  if (getUserByUsername(username)) {
    throw new Error(`Username "${username}" is already taken.`);
  }

  const userCode = generateUnique10CharUserCode();
  const passwordHash = hashPassword(password);
  const created = createUserProfile({
    userCode,
    username,
    displayName,
    passwordHash,
  });

  const token = createSessionTokenForUser(created.id);
  return {
    user: toPublicUserDto(created),
    token,
  };
}

export function loginUser(input: {
  identifier: string;
  password: string;
}): { user: PublicUserDto; token: string } {
  const identifier = input.identifier.trim().replace(/^@+/, '').toLowerCase();
  if (!identifier || !input.password) {
    throw new Error('Username / 10-char User ID and password are required.');
  }

  const user = getUserByUsernameOrCode(identifier);
  if (!user || !verifyPassword(input.password, user.passwordHash)) {
    throw new Error('Invalid username, User ID, or password.');
  }

  const token = createSessionTokenForUser(user.id);
  return {
    user: toPublicUserDto(user),
    token,
  };
}

export function authenticateSessionToken(rawToken: string): PublicUserDto | null {
  const trimmed = rawToken.trim();
  if (!trimmed) return null;
  return getSessionUserByTokenHash(hashSessionToken(trimmed));
}

export function logoutSessionToken(rawToken: string): void {
  const trimmed = rawToken.trim();
  if (!trimmed) return;
  deleteSessionByTokenHash(hashSessionToken(trimmed));
}
