import type { PaymentOperation, PaymentProviderId } from "./payment-types";

export class PaymentCapabilityError extends Error {
  readonly code = "PAYMENT_CAPABILITY_UNAVAILABLE";

  constructor(
    readonly provider: PaymentProviderId,
    readonly operation: PaymentOperation,
  ) {
    super(`${operation} is not available for ${provider}.`);
    this.name = "PaymentCapabilityError";
  }
}

export function unsupportedPaymentOperation(
  provider: PaymentProviderId,
  operation: PaymentOperation,
): never {
  throw new PaymentCapabilityError(provider, operation);
}
