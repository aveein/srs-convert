import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AccessTokenResponse } from './auth.types.js';

const scryptAsync = promisify(scrypt);
const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
const PASSWORD_KEY_LENGTH = 64;
const DUMMY_PASSWORD_HASH = `scrypt$${'00'.repeat(16)}$${'00'.repeat(PASSWORD_KEY_LENGTH)}`;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async register(
    email: string,
    password: string,
  ): Promise<AccessTokenResponse> {
    const normalizedEmail = email.trim().toLowerCase();
    const passwordHash = await this.hashPassword(password);
    let user;
    try {
      user = await this.prisma.user.create({
        data: { email: normalizedEmail, passwordHash },
        select: { id: true, email: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('An account already exists for this email');
      }
      throw error;
    }
    return this.issueAccessToken(user.id, user.email);
  }

  async login(email: string, password: string): Promise<AccessTokenResponse> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true, passwordHash: true },
    });
    const passwordHash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const valid = await this.verifyPassword(password, passwordHash);
    if (!user || !user.passwordHash || !valid) {
      throw new UnauthorizedException('Email or password is incorrect');
    }
    return this.issueAccessToken(user.id, user.email);
  }

  private async issueAccessToken(
    id: string,
    email: string,
  ): Promise<AccessTokenResponse> {
    const accessToken = await this.jwt.signAsync({
      sub: id,
      email,
    });
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: { id, email },
    };
  }

  private async hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const key = (await scryptAsync(
      password,
      salt,
      PASSWORD_KEY_LENGTH,
    )) as Buffer;
    return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
  }

  private async verifyPassword(
    password: string,
    encodedHash: string,
  ): Promise<boolean> {
    const [algorithm, saltHex, keyHex, ...extra] = encodedHash.split('$');
    if (
      algorithm !== 'scrypt' ||
      !/^[\da-f]{32}$/i.test(saltHex ?? '') ||
      !/^[\da-f]{128}$/i.test(keyHex ?? '') ||
      extra.length > 0
    ) {
      return false;
    }

    const expected = Buffer.from(keyHex, 'hex');
    const actual = (await scryptAsync(
      password,
      Buffer.from(saltHex, 'hex'),
      PASSWORD_KEY_LENGTH,
    )) as Buffer;
    return timingSafeEqual(actual, expected);
  }
}
