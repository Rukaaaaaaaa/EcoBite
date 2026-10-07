import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { JwtAuthGuard } from '../common/auth.js';
import { appConfig, type AppConfig } from '../config/app.config.js';
import { AuthController, MeController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { ConsoleOtpSender, MailOtpSender, OtpSender } from './otp-sender.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      inject: [appConfig.KEY],
      useFactory: (config: AppConfig) => ({
        secret: config.jwtSecret,
        signOptions: { expiresIn: config.jwtExpiresIn as `${number}d` },
      }),
    }),
  ],
  controllers: [AuthController, MeController],
  providers: [
    AuthService,
    {
      provide: OtpSender,
      inject: [appConfig.KEY],
      useFactory: (config: AppConfig) => (config.mail.configured ? new MailOtpSender(config) : new ConsoleOtpSender()),
    },
    // Every route needs a token unless marked @Public().
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AuthModule {}
