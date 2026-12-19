import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { DomainError } from '../common/errors';
import { RateLimiter } from '../common/rate-limiter';
import { AssistantService } from './assistant.service';

const MessageBody = z.object({ conversationId: z.string().uuid().nullable().optional(), text: z.string().min(1).max(2000) });

@Controller('assistant')
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post('messages')
  message(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const r = MessageBody.safeParse(body);
    if (!r.success) throw new DomainError('INVALID_REQUEST', 'Message must be 1–2000 characters.', 400);
    this.limiter.check(`ai:${user.customerId}`, 15);
    return this.assistant.handle(user.customerId, r.data.conversationId ?? null, r.data.text);
  }

  /** Which model provider is active (offline / anthropic / none) and the tool boundary. */
  @Get('status')
  status() {
    return this.assistant.providerInfo();
  }

  @Get('conversations/:id')
  history(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.assistant.conversationHistory(user.customerId, id);
  }
}
