import { once } from 'node:events';
import { Body, Controller, Get, Header, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { DocumentsService } from './documents.service.js';
import {
  DocumentListQueryDto,
  ImportDocumentDto,
  MarkdownExportQueryDto,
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

  @Get(':id/export/markdown')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'Download the extracted document as Markdown, one file per module, in a ZIP',
    description:
      'Built from content already extracted into the database and storage, so it runs in the request. Returns 409 while any page is not extracted.',
  })
  async exportMarkdown(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') documentId: string,
    @Query() query: MarkdownExportQueryDto,
    @Res() response: Response,
  ): Promise<void> {
    // Checks run before any header is sent, so errors still get a JSON body.
    const exporter = await this.documents.prepareMarkdownExport(user, documentId, query.level);
    response.status(200);
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(exporter.fileName.replace(/[\r\n"]/g, '_'))}`,
    );
    try {
      await exporter.write({
        write: async (chunk) => {
          if (!response.write(chunk)) await once(response, 'drain');
        },
      });
      response.end();
    } catch (error) {
      // Headers are already sent; cut the connection so the client sees a broken download.
      response.destroy(error instanceof Error ? error : undefined);
    }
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
