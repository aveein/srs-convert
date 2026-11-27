import { Controller, Get, Injectable } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(user: AuthenticatedUser) {
    const owned = { userId: user.userId };
    const [documents, pages, processing, completedExports, failedJobs, activity] = await Promise.all([
      this.prisma.document.count({ where: owned }),
      this.prisma.documentPage.count({ where: { document: owned } }),
      this.prisma.document.count({
        where: {
          ...owned,
          OR: [
            { extractionJobs: { some: { status: { in: ['PENDING', 'PROCESSING'] } } } },
            { exportJobs: { some: { status: { in: ['PENDING', 'PROCESSING'] } } } },
          ],
        },
      }),
      this.prisma.exportJob.count({ where: { status: 'COMPLETED', document: owned } }),
      this.prisma.queueJob.count({
        where: {
          status: 'FAILED',
          OR: [{ extractionJob: { document: owned } }, { exportJob: { document: owned } }],
        },
      }),
      this.prisma.processingLog.findMany({
        where: { document: owned },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 15,
        select: {
          id: true,
          level: true,
          stage: true,
          message: true,
          createdAt: true,
          documentId: true,
          exportJobId: true,
          document: { select: { title: true } },
        },
      }),
    ]);
    return {
      totals: { documents, pages, processing, completedExports, failedJobs },
      recentActivity: activity.map(({ document, ...log }) => ({ ...log, documentTitle: document?.title ?? null })),
    };
  }
}

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @ApiOperation({ summary: 'Totals and recent activity for the current user' })
  summary(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboard.summary(user);
  }
}
