import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { pipeline } from 'node:stream/promises';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CreateExportDto, ExportListQueryDto } from './dto/exports.dto.js';
import { ExportsService } from './exports.service.js';

@ApiTags('PDF exports')
@ApiBearerAuth()
@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a PDF export and enqueue generation' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateExportDto,
  ) {
    return this.exports.create(user, body);
  }

  @Get()
  @ApiOperation({ summary: 'List PDF exports belonging to the current user' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ExportListQueryDto,
  ) {
    return this.exports.list(user, query);
  }

  @Get(':id/progress')
  @ApiOperation({ summary: 'Get PDF export generation progress' })
  progress(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exports.getProgress(user, id);
  }

  @Get(':id/download')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Download a completed PDF export' })
  async download(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.exports.getDownload(user, id);
    const fileName = file.fileName.replace(/[\r\n"]/g, '_');
    response.status(200);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Length', file.fileSize.toString());
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    await pipeline(file.stream, response);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get PDF export status, validation, and file metadata',
  })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exports.get(user, id);
  }
}
