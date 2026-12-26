import { ApiProperty } from '@nestjs/swagger';
import type { CreateWorkspaceRequest } from '@personal-erp/contracts';
import {
  IsOptional,
  Equals,
  IsTimeZone,
  IsString,
  Matches,
  MaxLength,
  MinLength
} from 'class-validator';

export class CreateWorkspaceDto implements CreateWorkspaceRequest {
  @ApiProperty({ example: '두 번째 사업장' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(/\S/)
  tenantName!: string;

  @ApiProperty({ example: 'second-workspace' })
  @IsString()
  @MinLength(3)
  @MaxLength(40)
  @Matches(/^[a-z0-9-]+$/)
  tenantSlug!: string;

  @ApiProperty({ example: '기본 장부' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(/\S/)
  ledgerName!: string;

  @ApiProperty({ enum: ['KRW'], example: 'KRW' })
  @Equals('KRW')
  baseCurrency!: string;

  @ApiProperty({ example: 'Asia/Seoul' })
  @IsTimeZone()
  @IsString()
  @MinLength(3)
  @MaxLength(80)
  timezone!: string;

  @ApiProperty({ example: '2026-05', required: false })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  openedFromYearMonth?: string;
}
