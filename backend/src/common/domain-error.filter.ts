import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';

import { DomainError } from '../domain/index.js';

/** `DomainError` -> `{ statusCode, code, message, ...details }` with the error's HTTP status. */
@Catch(DomainError)
export class DomainErrorFilter implements ExceptionFilter {
  catch(error: DomainError, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(error.status)
      .json({
        ...error.details,
        statusCode: error.status,
        code: error.code,
        message: error.message,
      });
  }
}
