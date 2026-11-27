import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service.js';
import { Public } from './auth/public.decorator.js';

@ApiTags('health')
@Controller('health')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Check whether the API process is alive' })
  getHealth() {
    return this.appService.getHealth();
  }

  @Get('ready')
  @Public()
  @ApiOperation({ summary: 'Check whether the API can reach its database' })
  getReadiness() {
    return this.appService.getReadiness();
  }
}
