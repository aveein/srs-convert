import { Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JobsService } from './jobs.service.js';

@ApiTags('jobs')
@ApiBearerAuth()
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get(':id/progress')
  @ApiOperation({ summary: 'Get live job progress' })
  progress(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobs.getProgress(user, id);
  }

  @Post(':id/retry')
  @ApiOperation({ summary: 'Retry a failed job as a new idempotent job' })
  retry(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobs.retry(user, id);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Request cancellation of a pending or active job' })
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobs.cancel(user, id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get job status and recent attempts' })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobs.get(user, id);
  }
}
