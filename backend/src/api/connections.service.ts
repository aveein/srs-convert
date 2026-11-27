import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CredentialEncryptionService } from '../security/credential-encryption.service.js';
import type { CreateCodaConnectionDto } from './dto/connections.dto.js';

@Injectable()
export class ConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: CredentialEncryptionService,
  ) {}

  async create(user: AuthenticatedUser, input: CreateCodaConnectionDto) {
    const name = input.name.trim();
    if (!name || !input.token.trim()) {
      throw new BadRequestException('Connection name and token are required');
    }
    try {
      return await this.prisma.codaConnection.create({
        data: {
          userId: user.userId,
          name,
          connectionType: input.connectionType,
          encryptedToken: this.encryption.encrypt(input.token),
        },
        select: {
          id: true,
          name: true,
          connectionType: true,
          status: true,
          lastValidatedAt: true,
          createdAt: true,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A connection with this name and type already exists',
        );
      }
      throw error;
    }
  }

  list(user: AuthenticatedUser) {
    return this.prisma.codaConnection.findMany({
      where: { userId: user.userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        name: true,
        connectionType: true,
        status: true,
        lastValidatedAt: true,
        createdAt: true,
      },
    });
  }

  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    const result = await this.prisma.codaConnection.deleteMany({
      where: { id, userId: user.userId },
    });
    if (!result.count) {
      throw new NotFoundException('Coda connection was not found');
    }
  }
}
