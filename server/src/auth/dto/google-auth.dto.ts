import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class GoogleAuthStartQueryDto {
  @ApiPropertyOptional({ default: '/login' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  returnPath?: string;
}

export class GoogleAuthExchangeDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  code!: string;
}
