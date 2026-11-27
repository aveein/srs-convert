import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { DatabaseQueueService } from '../../src/queue/database-queue.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

const mysqlIntegration =
  process.env.RUN_MYSQL_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

mysqlIntegration(
  'API authentication and connections (MySQL integration)',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const email = `api-test-${randomUUID()}@example.test`;
    const otherEmail = `api-test-${randomUUID()}@example.test`;

    beforeAll(async () => {
      vi.stubEnv('JWT_SECRET', 'api-test-secret-with-at-least-32-characters');
      vi.stubEnv(
        'CREDENTIALS_ENCRYPTION_KEY',
        '1111111111111111111111111111111111111111111111111111111111111111',
      );
      const module = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = module.createNestApplication();
      app.setGlobalPrefix('api');
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.init();
      prisma = app.get(PrismaService);
    });

    afterAll(async () => {
      await prisma.user.deleteMany({
        where: { email: { in: [email, otherEmail] } },
      });
      await app.close();
      vi.unstubAllEnvs();
    });

    it('authenticates, encrypts connection tokens, and returns clear unavailable-feature errors', async () => {
      await request(app.getHttpServer()).get('/api/documents').expect(401);

      const registration = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ email, password: 'correct horse battery staple' })
        .expect(201);
      const accessToken = registration.body.accessToken as string;
      expect(accessToken).toBeTruthy();
      expect(registration.body.user).toMatchObject({ email });

      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email, password: 'incorrect password' })
        .expect(401);

      const savedToken = `test-token-${randomUUID()}`;
      const connectionResponse = await request(app.getHttpServer())
        .post('/api/connections/coda')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'Test REST',
          connectionType: 'REST',
          token: savedToken,
        })
        .expect(201);
      expect(connectionResponse.body).not.toHaveProperty('encryptedToken');
      expect(connectionResponse.body).not.toHaveProperty('token');
      expect(connectionResponse.body.lastValidatedAt).toBeNull();

      const persisted = await prisma.codaConnection.findUniqueOrThrow({
        where: { id: connectionResponse.body.id },
        select: { encryptedToken: true },
      });
      expect(persisted.encryptedToken).not.toBe(savedToken);

      const connections = await request(app.getHttpServer())
        .get('/api/connections/coda')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(connections.body).toHaveLength(1);
      expect(connections.body[0]).not.toHaveProperty('encryptedToken');

      const otherRegistration = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ email: otherEmail, password: 'another correct horse battery' })
        .expect(201);
      await request(app.getHttpServer())
        .delete(`/api/connections/coda/${connectionResponse.body.id}`)
        .set('Authorization', `Bearer ${otherRegistration.body.accessToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .get('/api/documents')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200)
        .expect(({ body }) => expect(body.items).toEqual([]));

      await request(app.getHttpServer())
        .post('/api/documents/import')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ url: 'https://docs.superhuman.com/d/Example_dAbCdEfG' })
        .expect(503)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            code: 'CODA_FEATURE_UNAVAILABLE',
            message: expect.stringContaining('DOCUMENT_DISCOVERY'),
          });
        });

      const document = await prisma.document.create({
        data: {
          userId: registration.body.user.id as string,
          codaDocumentId: `api-document-${randomUUID()}`,
          title: 'API authorization test',
          sourceUrl: 'https://docs.superhuman.com/d/AuthorizationTest_dAbCdEfG',
          providerPreference: 'REST',
        },
        select: { id: true },
      });
      const exportSettings = {
        paperSize: 'A4',
        orientation: 'PORTRAIT',
        margins: { top: 10, right: 10, bottom: 10, left: 10 },
        includeHeaderFooter: true,
        includePageNumbers: true,
        includeTableOfContents: true,
        imageQuality: 0.8,
        pageBreakBehavior: 'NATURAL',
      };
      const completedExport = await prisma.exportJob.create({
        data: {
          documentId: document.id,
          status: 'COMPLETED',
          settings: exportSettings,
          fileSize: 9007199254740993n,
        },
        select: { id: true },
      });
      await prisma.exportFile.create({
        data: {
          exportJobId: completedExport.id,
          fileName: 'archive.pdf',
          mimeType: 'application/pdf',
          fileSize: 9007199254740993n,
          storagePath: `exports/${completedExport.id}/archive.pdf`,
        },
      });
      await request(app.getHttpServer())
        .get('/api/exports')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200)
        .expect(({ body }) =>
          expect(body.items[0]).toMatchObject({
            id: completedExport.id,
            fileSize: '9007199254740993',
          }),
        );
      await request(app.getHttpServer())
        .get(`/api/exports/${completedExport.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            settings: exportSettings,
            fileSize: '9007199254740993',
            files: [{ fileSize: '9007199254740993' }],
          }),
        );

      const extractionJob = await prisma.extractionJob.create({
        data: { documentId: document.id },
        select: { id: true },
      });
      const jobId = await app
        .get(DatabaseQueueService)
        .enqueueForExtraction(
          'DOCUMENT_DISCOVERY',
          { documentId: document.id, extractionJobId: extractionJob.id },
          extractionJob.id,
          { idempotencyKey: `api-test:${extractionJob.id}` },
        );
      await request(app.getHttpServer())
        .get(`/api/jobs/${jobId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            id: jobId,
            type: 'DOCUMENT_DISCOVERY',
            status: 'PENDING',
          }),
        );
      await request(app.getHttpServer())
        .get(`/api/jobs/${jobId}/progress`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/jobs/${jobId}`)
        .set('Authorization', `Bearer ${otherRegistration.body.accessToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .post(`/api/jobs/${jobId}/cancel`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(201)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            jobId,
            cancellationRequested: true,
          }),
        );

      await request(app.getHttpServer())
        .post('/api/exports')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          documentId: document.id,
          settings: {
            paperSize: 'A4',
            orientation: 'PORTRAIT',
            margins: { top: 10, right: 10, bottom: 10, left: 10 },
            includeHeaderFooter: true,
            includePageNumbers: true,
            includeTableOfContents: true,
            imageQuality: 0.8,
            pageBreakBehavior: 'NATURAL',
          },
        })
        .expect(503)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            code: 'PDF_FEATURE_UNAVAILABLE',
          }),
        );

      await request(app.getHttpServer())
        .delete(`/api/connections/coda/${connectionResponse.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);
    }, 15_000);
  },
);
