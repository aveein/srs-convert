import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { CODA_PROVIDER_PREFERENCES } from '../../contracts/coda.js';
import type { CodaProviderPreference } from '../../contracts/coda.js';

export class ImportDocumentDto {
  @ApiProperty({ maxLength: 2048 })
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  url!: string;

  @ApiPropertyOptional({ maxLength: 191 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  connectionId?: string;

  @ApiPropertyOptional({ enum: CODA_PROVIDER_PREFERENCES, default: 'AUTO' })
  @IsOptional()
  @IsEnum(CODA_PROVIDER_PREFERENCES)
  providerPreference: CodaProviderPreference = 'AUTO';
}

export class DocumentListQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;

  @ApiPropertyOptional({ maxLength: 191 })
  @IsOptional()
  @IsString()
  @MaxLength(191)
  cursor?: string;
}

export class MarkdownExportQueryDto {
  @ApiPropertyOptional({
    enum: [0, 1],
    default: 0,
    description: '0: one file per top-level page with its subpages. 1: one file per second-level page.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1)
  level: 0 | 1 = 0;
}
