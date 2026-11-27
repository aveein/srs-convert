import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type {
  PdfExportSettings,
  PdfMargins,
  PdfOrientation,
  PdfPageBreakBehavior,
  PdfPaperSize,
} from '../../contracts/export-settings.js';

export class PdfMarginsDto implements PdfMargins {
  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsNumber()
  @Min(0)
  @Max(100)
  top!: number;

  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsNumber()
  @Min(0)
  @Max(100)
  right!: number;

  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsNumber()
  @Min(0)
  @Max(100)
  bottom!: number;

  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsNumber()
  @Min(0)
  @Max(100)
  left!: number;
}

export class PdfExportSettingsDto implements PdfExportSettings {
  @ApiProperty({ enum: ['A4', 'LETTER'] })
  @IsEnum(['A4', 'LETTER'])
  paperSize!: PdfPaperSize;

  @ApiProperty({ enum: ['PORTRAIT', 'LANDSCAPE'] })
  @IsEnum(['PORTRAIT', 'LANDSCAPE'])
  orientation!: PdfOrientation;

  @ApiProperty({ type: PdfMarginsDto })
  @ValidateNested()
  @Type(() => PdfMarginsDto)
  margins!: PdfMarginsDto;

  @ApiProperty()
  @IsBoolean()
  includeHeaderFooter!: boolean;

  @ApiProperty()
  @IsBoolean()
  includePageNumbers!: boolean;

  @ApiProperty()
  @IsBoolean()
  includeTableOfContents!: boolean;

  @ApiProperty({ minimum: 0.1, maximum: 1 })
  @IsNumber()
  @Min(0.1)
  @Max(1)
  imageQuality!: number;

  @ApiProperty({ enum: ['NATURAL', 'PRESERVE_SOURCE'] })
  @IsEnum(['NATURAL', 'PRESERVE_SOURCE'])
  pageBreakBehavior!: PdfPageBreakBehavior;
}

export class CreateExportDto {
  @ApiProperty({ maxLength: 191 })
  @IsString()
  @MaxLength(191)
  documentId!: string;

  @ApiProperty({ type: PdfExportSettingsDto })
  @ValidateNested()
  @Type(() => PdfExportSettingsDto)
  settings!: PdfExportSettingsDto;
}

export class ExportListQueryDto {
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
