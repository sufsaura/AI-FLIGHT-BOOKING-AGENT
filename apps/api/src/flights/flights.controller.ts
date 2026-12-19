import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { RateLimiter } from '../common/rate-limiter';
import { FlightsService } from './flights.service';

@Controller('flights')
export class FlightsController {
  constructor(
    private readonly flights: FlightsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post('search')
  async search(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.limiter.check(`search:${user.customerId}`, 20);
    const res = await this.flights.search(body, { customerId: user.customerId, conversationId: null });
    return { searchId: res.searchId, testMode: res.testMode, results: this.flights.rank(res.offers, { sortBy: 'best' }) };
  }

  @Post('searches/:searchId/compare')
  async compare(@Param('searchId') searchId: string, @Body() prefs: unknown) {
    const offers = await this.flights.getSearchOffers(searchId);
    return { searchId, results: this.flights.rank(offers, prefs) };
  }

  @Get('searches/:searchId')
  async results(@Param('searchId') searchId: string) {
    const offers = await this.flights.getSearchOffers(searchId);
    return { searchId, results: this.flights.rank(offers, { sortBy: 'best' }) };
  }

  @Get('offers/:offerId')
  offer(@Param('offerId') offerId: string) {
    return this.flights.getStoredOffer(offerId);
  }
}
