import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUserId, Public } from '../common/auth.js';
import { LoginDto, RegisterDto, SendOtpDto, UpdateProfileDto, VerifyOtpDto } from './auth.dto.js';
import { AuthService } from './auth.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Register (1.7): validates, reserves the credentials and emails the OTP. */
  @Public()
  @Post('register')
  register(@Body() body: RegisterDto) {
    return this.auth.register(body);
  }

  /** "Gửi lại mã" (1.8): emails a new OTP. */
  @Public()
  @Post('otp/send')
  @HttpCode(200)
  sendOtp(@Body() body: SendOtpDto) {
    return this.auth.sendOtp(body.email);
  }

  /** OTP (1.8): checks the emailed code, creates the account and returns `{ accessToken, account }`. */
  @Public()
  @Post('otp/verify')
  @HttpCode(200)
  verifyOtp(@Body() body: VerifyOtpDto) {
    return this.auth.verifyOtp(body.email, body.code);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body() body: LoginDto) {
    return this.auth.login(body.identifier, body.password);
  }
}

@ApiTags('account')
@ApiBearerAuth()
@Controller('me')
export class MeController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  get(@CurrentUserId() userId: string) {
    return this.auth.getAccount(userId);
  }

  /** Create Profile, Select Location, Edit Profile. */
  @Patch()
  update(@CurrentUserId() userId: string, @Body() body: UpdateProfileDto) {
    return this.auth.updateProfile(userId, body);
  }
}
