import { ApiProperty } from '@nestjs/swagger';
import type { UpdateInsurancePolicyRequest } from '@personal-erp/contracts';
import { InsuranceCycle } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength
} from 'class-validator';
import { moneyWonApiProperty } from '../../../common/money/swagger-money';

export class UpdateInsurancePolicyDto implements UpdateInsurancePolicyRequest {
  @ApiProperty()
  @IsString()
  provider!: string;

  @ApiProperty()
  @IsString()
  productName!: string;

  @ApiProperty(moneyWonApiProperty({ example: 85000, minimum: 1 }))
  @IsInt()
  @Min(1)
  monthlyPremiumWon!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(31)
  paymentDay!: number;

  @ApiProperty({ enum: InsuranceCycle })
  @IsEnum(InsuranceCycle)
  cycle!: InsuranceCycle;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  fundingAccountId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  categoryId!: string;

  @ApiProperty()
  @IsDateString({ strict: true })
  recurringStartDate!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString({ strict: true })
  renewalDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString({ strict: true })
  maturityDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
