import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

describe('AppController', () => {
  let appController: AppController;
  let app: TestingModule;
  const service = {
    getHealth: vi.fn(),
    getReadiness: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await Test.createTestingModule({
      controllers: [AppController],
      providers: [{ provide: AppService, useValue: service }],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('health', () => {
    it('returns the service liveness response', () => {
      const expected = {
        status: 'ok',
        service: 'coda-pdf-api',
        timestamp: '2026-01-01T00:00:00.000Z',
      };
      service.getHealth.mockReturnValue(expected);

      expect(appController.getHealth()).toEqual(expected);
    });

    it('delegates readiness checks to the health service', async () => {
      const expected = { status: 'ready', checks: { database: 'connected' } };
      service.getReadiness.mockResolvedValue(expected);

      await expect(appController.getReadiness()).resolves.toEqual(expected);
    });
  });
});
