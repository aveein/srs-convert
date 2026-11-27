import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CODA_CONNECTION_TYPES } from '../../contracts/coda.js';
import type { CodaConnectionType } from '../../contracts/coda.js';

export class CreateCodaConnectionDto {
  @ApiProperty({ maxLength: 191 })
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  name!: string;

  @ApiProperty({ enum: CODA_CONNECTION_TYPES })
  @IsEnum(CODA_CONNECTION_TYPES)
  connectionType!: CodaConnectionType;

  @ApiProperty({ minLength: 1, maxLength: 8192, writeOnly: true })
  @IsString()
  @MinLength(1)
  @MaxLength(8192)
  token!: string;
}

export class UpdateCodaConnectionDto {
  @ApiPropertyOptional({ maxLength: 191 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  name?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 8192, writeOnly: true })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(8192)
  token?: string;
}
