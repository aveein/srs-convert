import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { DocumentsService } from './documents.service.js';
import {
  DocumentListQueryDto,
  ImportDocumentDto,
} from './dto/documents.dto.js';

@ApiTags('documents')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Post('import')
  @ApiOperation({
    summary: 'Import a Coda document and enqueue discovery',
    description:
      'Does not run automatic connection or access checks. Returns a clear error if the Coda gateway or discovery handler is unavailable.',
  })
  importDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ImportDocumentDto,
  ) {
    return this.documents.importDocument(user, body);
  }

  @Get()
  @ApiOperation({ summary: 'List the current user’s documents' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DocumentListQueryDto,
  ) {
    return this.documents.list(user, query);
  }

  @Get(':id/manifest')
  @ApiOperation({ summary: 'Get a document extraction manifest' })
  manifest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') documentId: string,
  ) {
    return this.documents.getManifest(user, documentId);
  }

  @Get(':id/inventory')
  @ApiOperation({
    summary: 'Discovered pages, tables and assets, with per-stage extraction progress',
  })
  inventory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') documentId: string,
  ) {
    return this.documents.getInventory(user, documentId);
  }

  @Post(':id/discover')
  @ApiOperation({ summary: 'Enqueue document discovery' })
  discover(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') documentId: string,
  ) {
    return this.documents.discover(user, documentId);
  }

  @Post(':id/extract')
  @ApiOperation({
    summary: 'Enqueue extraction for discovered pages and tables',
  })
  extract(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') documentId: string,
  ) {
    return this.documents.extract(user, documentId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a document and its extraction summary' })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') documentId: string) {
    return this.documents.get(user, documentId);
  }
}
