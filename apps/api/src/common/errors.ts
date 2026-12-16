import { HttpException, HttpStatus } from '@nestjs/common';

/** Domain error with a stable machine code the UI can act on. Messages are safe to show customers. */
export class DomainError extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.UNPROCESSABLE_ENTITY,
    readonly details?: unknown,
  ) {
    super({ code, message, details }, status);
  }
}

export const notFound = (what: string) => new DomainError('NOT_FOUND', `${what} not found`, HttpStatus.NOT_FOUND);
export const forbidden = () => new DomainError('FORBIDDEN', 'You do not have access to this resource', HttpStatus.FORBIDDEN);
export const conflict = (code: string, message: string, details?: unknown) =>
  new DomainError(code, message, HttpStatus.CONFLICT, details);

/** Error from an external provider. `ambiguous` means we cannot know whether the action happened. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: 'rejected' | 'unavailable' | 'ambiguous',
    readonly providerCode?: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
