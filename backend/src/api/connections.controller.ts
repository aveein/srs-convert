import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
import { CreateCodaConnectionDto, UpdateCodaConnectionDto } from './dto/connections.dto.js';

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

  @Patch(':id')
  @ApiOperation({
    summary: 'Rename a connection or replace its token; a new token resets the status to active',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdateCodaConnectionDto,
  ) {
    return this.connections.update(user, id, body);
  }

  @Post(':id/test')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Test a saved connection against Coda (explicit user action)',
    description:
      'Calls Coda once. MCP tests count toward the weekly MCP request quota, so never call this automatically.',
  })
  test(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.connections.test(user, id);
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
