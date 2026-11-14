import bcrypt from 'bcryptjs'
import crypto from 'crypto'

const SALT_ROUNDS = 12

export const hashPassword = async (plain: string): Promise<string> => bcrypt.hash(plain, SALT_ROUNDS)

export const comparePassword = async (plain: string, hash: string): Promise<boolean> => bcrypt.compare(plain, hash)

/**
 * A one-time password someone reads off a screen and types: three groups without look-alike characters
 * (no 0/O, 1/l/I), e.g. "Kp7m-Qx4r-Tz9w" — about 71 bits, plenty for a password that must be replaced at sign-in.
 */
export const readableTempPassword = (): string => {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
  const pick = () => alphabet[crypto.randomInt(alphabet.length)]
  return Array.from({ length: 3 }, () => Array.from({ length: 4 }, pick).join('')).join('-')
}
