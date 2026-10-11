import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: '0987 654 321' })
  @IsString()
  phone: string;

  @ApiProperty({ example: 'new.user@email.com' })
  @IsString()
  email: string;

  @ApiProperty({
    example: 'EcoBite123',
    description: 'At least 8 characters, letters and digits',
  })
  @IsString()
  @MaxLength(128)
  password: string;
}

export class VerifyEmailDto {
  @ApiProperty({
    example: '4829',
    description: 'The 4-digit code from the email',
  })
  @Matches(/^\d{4}$/, { message: 'code must be 4 digits' })
  code: string;
}

export class ResendRegistrationDto {
  @ApiProperty({
    example: 'new.user@gmail.com',
    description: 'The email used to register',
  })
  @IsString()
  email: string;
}

export class VerifyRegistrationDto {
  @ApiProperty({ example: 'new.user@gmail.com' })
  @IsString()
  email: string;

  @ApiProperty({
    example: '4829',
    description: 'The 4-digit code from the email',
  })
  @Matches(/^\d{4}$/, { message: 'code must be 4 digits' })
  code: string;
}

export class LoginDto {
  @ApiProperty({
    example: 'duong.nguyen@email.com',
    description: 'Email or phone number',
  })
  @IsString()
  identifier: string;

  @ApiProperty({ example: 'EcoBite123' })
  @IsString()
  password: string;
}

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Nguyễn Hoàng Dương' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional({ example: 'area_cau_giay' })
  @IsOptional()
  @IsString()
  areaId?: string;

  @ApiPropertyOptional({
    example: 'new.address@gmail.com',
    description: 'A different address resets emailVerified (verify it again)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;
}
