import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { ConnectionsService } from './connections.service.js';
import { CreateCodaConnectionDto } from './dto/connections.dto.js';

@ApiTags('Coda connections')
@ApiBearerAuth()
@Controller('connections/coda')
export class ConnectionsController {
  constructor(private readonly connections: ConnectionsService) {}

  @Post()
  @ApiOperation({
    summary: 'Save an encrypted Coda token without automatically testing it',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateCodaConnectionDto,
  ) {
    return this.connections.create(user, body);
  }

  @Get()
  @ApiOperation({ summary: 'List the current user’s Coda connections' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.connections.list(user);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Connection deleted' })
  @ApiOperation({ summary: 'Delete a saved Coda connection' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<void> {
    await this.connections.remove(user, id);
  }
}
