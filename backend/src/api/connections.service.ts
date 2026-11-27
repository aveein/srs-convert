import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CredentialEncryptionService } from '../security/credential-encryption.service.js';
import { CODA_GATEWAY } from '../contracts/coda.js';
import type { CodaGateway } from '../contracts/coda.js';
import type { CreateCodaConnectionDto, UpdateCodaConnectionDto } from './dto/connections.dto.js';

const CONNECTION_FIELDS = {
  id: true,
  name: true,
  connectionType: true,
  status: true,
  lastValidatedAt: true,
  createdAt: true,
} as const;

@Injectable()
export class ConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: CredentialEncryptionService,
    @Optional()
    @Inject(CODA_GATEWAY)
    private readonly coda?: CodaGateway,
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

  async update(user: AuthenticatedUser, id: string, input: UpdateCodaConnectionDto) {
    await this.findOwned(user, id);
    const name = input.name?.trim();
    const token = input.token?.trim();
    if (input.name !== undefined && !name) throw new BadRequestException('Connection name cannot be empty');
    if (input.token !== undefined && !token) throw new BadRequestException('Token cannot be empty');
    try {
      return await this.prisma.codaConnection.update({
        where: { id },
        data: {
          ...(name ? { name } : {}),
          ...(token
            ? { encryptedToken: this.encryption.encrypt(token), status: 'ACTIVE' as const, lastValidatedAt: null }
            : {}),
        },
        select: CONNECTION_FIELDS,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A connection with this name and type already exists');
      }
      throw error;
    }
  }

  /** Calls Coda with the saved token and records whether it was accepted. */
  async test(user: AuthenticatedUser, id: string) {
    const connection = await this.findOwned(user, id);
    if (!this.coda) {
      throw new ServiceUnavailableException({
        code: 'CODA_FEATURE_UNAVAILABLE',
        message: 'Coda integration is not available yet',
      });
    }
    // Temporary failures (network, rate limits) throw and leave the status unchanged.
    const result = await this.coda.testConnection(connection.connectionType, {
      kind: 'saved',
      connectionId: connection.id,
      userId: user.userId,
      connectionType: connection.connectionType,
    });
    const updated = await this.prisma.codaConnection.update({
      where: { id },
      data: result.valid
        ? { status: 'ACTIVE', lastValidatedAt: new Date() }
        : { status: 'INVALID' },
      select: CONNECTION_FIELDS,
    });
    return { ...result, connection: updated };
  }

  private async findOwned(user: AuthenticatedUser, id: string) {
    const connection = await this.prisma.codaConnection.findFirst({
      where: { id, userId: user.userId },
      select: { id: true, connectionType: true },
    });
    if (!connection) throw new NotFoundException('Coda connection was not found');
    return connection;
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
