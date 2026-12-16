import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';

/** Consistent JSON errors; internal details are logged, never returned to the customer. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      const normalised = typeof body === 'string' ? { code: 'ERROR', message: body } : body;
      res.status(exception.getStatus()).json(normalised);
      return;
    }
    this.log.error(exception instanceof Error ? exception.stack ?? exception.message : String(exception));
    res.status(500).json({ code: 'INTERNAL', message: 'Something went wrong on our side. Please try again.' });
  }
}
