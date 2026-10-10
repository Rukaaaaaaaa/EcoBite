import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUserId, Public } from '../common/auth.js';
import {
  LoginDto,
  RegisterDto,
  UpdateProfileDto,
  VerifyEmailDto,
} from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { EmailVerificationService } from './email-verification.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly emailVerification: EmailVerificationService,
  ) {}

  /** Register (1.7): creates the account (email not verified yet) and returns `{ accessToken, account }`. */
  @Public()
  @Post('register')
  register(@Body() body: RegisterDto) {
    return this.auth.register(body);
  }

  /**
   * Emails a 4-digit code to the signed-in account's address (10 min, a new
   * one at most every 60 s: `429 email_code_too_soon` with `retryAfterSeconds`).
   */
  @ApiBearerAuth()
  @Post('email/send')
  @HttpCode(200)
  sendEmailCode(@CurrentUserId() userId: string) {
    return this.emailVerification.sendCode(userId);
  }

  /** Checks the code (max 5 guesses); success sets `emailVerified: true` and returns the account. */
  @ApiBearerAuth()
  @Post('email/verify')
  @HttpCode(200)
  verifyEmail(@CurrentUserId() userId: string, @Body() body: VerifyEmailDto) {
    return this.auth.verifyEmail(userId, body.code);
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

  /** Create Profile, Select Location, Edit Profile (a new `email` resets `emailVerified`). */
  @Patch()
  update(@CurrentUserId() userId: string, @Body() body: UpdateProfileDto) {
    return this.auth.updateProfile(userId, body);
  }
}
