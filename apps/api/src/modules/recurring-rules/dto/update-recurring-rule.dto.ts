import { ApiProperty } from '@nestjs/swagger';
import type { UpdateRecurringRuleRequest } from '@personal-erp/contracts';
import { FundingAccountDirection, RecurrenceFrequency } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min
} from 'class-validator';
import { moneyWonApiProperty } from '../../../common/money/swagger-money';

export class UpdateRecurringRuleDto implements UpdateRecurringRuleRequest {
  @ApiProperty()
  @IsString()
  title!: string;

  @ApiProperty()
  @IsString()
  fundingAccountId!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  ledgerTransactionTypeId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  counterpartyFundingAccountId?: string;

  @ApiProperty({ required: false, enum: FundingAccountDirection })
  @IsOptional()
  @IsEnum(FundingAccountDirection)
  fundingAccountDirection?: FundingAccountDirection;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  categoryId?: string;

  @ApiProperty(moneyWonApiProperty({ example: 125000, minimum: 1 }))
  @IsInt()
  @Min(1)
  amountWon!: number;

  @ApiProperty({ enum: RecurrenceFrequency })
  @IsEnum(RecurrenceFrequency)
  frequency!: RecurrenceFrequency;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dayOfMonth?: number;

  @ApiProperty()
  @IsDateString({ strict: true })
  startDate!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString({ strict: true })
  endDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
