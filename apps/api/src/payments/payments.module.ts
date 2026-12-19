import { Module } from '@nestjs/common';
import { PAYMENT_GATEWAY } from './gateway';
import { SimulatedPaymentGateway } from './simulated.gateway';
import { PaymentsService } from './payments.service';

@Module({
  providers: [{ provide: PAYMENT_GATEWAY, useFactory: () => new SimulatedPaymentGateway() }, PaymentsService],
  exports: [PaymentsService, PAYMENT_GATEWAY],
})
export class PaymentsModule {}
