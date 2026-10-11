import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUserId, Public } from '../common/auth.js';
import {
  LoginDto,
  RegisterDto,
  ResendRegistrationDto,
  UpdateProfileDto,
  VerifyEmailDto,
  VerifyRegistrationDto,
} from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { EmailVerificationService } from './email-verification.service.js';
import { RegistrationService } from './registration.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly emailVerification: EmailVerificationService,
    private readonly registration: RegistrationService,
  ) {}

  /**
   * Register (1.7), step 1: keeps the registration in `otpchallenges` (no account
   * yet) and emails a 4-digit code. Returns `{ email, resendAfterSeconds, expiresInSeconds }`.
   */
  @Public()
  @Post('register')
  register(@Body() body: RegisterDto) {
    return this.registration.register(body);
  }

  /** "Gửi lại mã" during registration (60 s cooldown: `429 email_code_too_soon` + `retryAfterSeconds`). */
  @Public()
  @Post('register/resend')
  @HttpCode(200)
  resendRegistrationCode(@Body() body: ResendRegistrationDto) {
    return this.registration.resend(body.email);
  }

  /**
   * Register, step 2: the right code creates the account (`emailVerified: true`)
   * and returns `{ accessToken, account }`. `410 registration_expired` = register again.
   */
  @Public()
  @Post('register/verify')
  @HttpCode(200)
  verifyRegistration(@Body() body: VerifyRegistrationDto) {
    return this.auth.verifyRegistration(body.email, body.code);
  }

  /**
   * Email change (Edit Profile): emails a 4-digit code to the signed-in account's
   * new address (5 min, a new one at most every 60 s).
   */
  @ApiBearerAuth()
  @Post('email/send')
  @HttpCode(200)
  sendEmailCode(@CurrentUserId() userId: string) {
    return this.emailVerification.sendCode(userId);
  }

  /** Email change: checks the code (max 5 guesses); success sets `emailVerified: true` and returns the account. */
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

  /**
   * Remembered login: exchanges a still-valid token for a fresh 30-day one and
   * returns `{ accessToken, account }`. Called when the app opens. An expired or
   * invalid token is `401`: log in again.
   */
  @ApiBearerAuth()
  @Post('refresh')
  @HttpCode(200)
  refresh(@CurrentUserId() userId: string) {
    return this.auth.refreshSession(userId);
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
