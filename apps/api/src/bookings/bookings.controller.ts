import { HttpCode, Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { DomainError } from '../common/errors';
import { IdempotencyService } from '../common/idempotency.service';
import { BookingsService } from './bookings.service';

const CreateBody = z.object({ offerId: z.string().min(3).max(200) });
const PassengersBody = z.object({ passengers: z.array(z.unknown()).min(1).max(13) });
const ApproveBody = z.object({ approvalToken: z.string().min(10).max(200), paymentMethodToken: z.string().min(3).max(200) });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new DomainError('INVALID_REQUEST', r.error.issues.map((i) => i.message).join('; '), 400);
  return r.data;
}

@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.bookings.createDraft(user.customerId, parse(CreateBody, body).offerId);
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.bookings.listForCustomer(user.customerId);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.bookings.getForCustomer(user.customerId, id);
  }

  @Put(':id/passengers')
  passengers(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.bookings.savePassengers(user.customerId, id, parse(PassengersBody, body).passengers);
  }

  /** Revalidates with the airline and returns the final summary plus a fresh approval token. */
  @Post(':id/quote')
  quote(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.bookings.quote(user.customerId, id);
  }

  /**
   * The only route that can move money or create an order. Requires the customer's approval token.
   * Returns 200 whenever the request was processed, with the business result in `outcome`
   * (including `payment_declined`). 4xx means the request itself was refused. See docs/API_CONTRACT.md.
   */
  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    const b = parse(ApproveBody, body);
    // Only the outcome is kept for replays (never the booking view, which holds passenger names);
    // a replay re-reads the current booking.
    const stored = await this.idempotency.run(user.customerId, key, { id, ...b }, async () => {
      const r = await this.bookings.approveAndPay(user.customerId, id, b.approvalToken, b.paymentMethodToken);
      return { outcome: r.outcome, message: r.message };
    });
    return { ...stored, booking: await this.bookings.getForCustomer(user.customerId, id) };
  }
}
