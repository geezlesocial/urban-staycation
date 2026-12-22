export type PaymentProviderId =
  "paymongo" | "paypal" | "xendit" | "stripe" | "paystack" | "flutterwave";

export type HostedCheckoutInput = {
  /** Unique per provider attempt, not just per booking. */
  reference: string;
  bookingReference: string;
  amountMinor: number;
  currency: string;
  description: string;
  customerEmail: string;
  customerName?: string;
  /** Required for providers whose routing depends on operating country. */
  country?: string;
};

export type HostedCheckout = {
  provider: PaymentProviderId;
  id: string;
  url: string;
  reference: string;
};

export type VerifiedPayment = {
  provider: Exclude<PaymentProviderId, "paymongo">;
  id: string;
  reference: string;
  amountMinor: number;
  currency: string;
  status: "paid" | "pending" | "failed" | "cancelled" | "expired" | "review";
};

export type PaymentMethod = {
  provider: PaymentProviderId;
  code: string;
  label: string;
  currencies: string[];
  countries: string[];
};

export type PaymentGatewayConfiguration = {
  provider: PaymentProviderId;
  enabled: boolean;
  environment: "sandbox" | "live";
  primary: boolean;
  priority: number;
  currencies: string[];
  countries: string[];
  methods: string[];
};

export type PaymentCapabilities = {
  currencies: string[];
  countries: string[];
  methods: PaymentMethod[];
  hostedCheckout: boolean;
  verify: boolean;
  authorize: boolean;
  capture: boolean;
  cancel: boolean;
  refund: boolean;
  webhook: boolean;
  merchantVerified: boolean;
};

export type PaymentSession = {
  provider: PaymentProviderId;
  id: string;
  reference: string;
  status: string;
  expiresAt: string | null;
};

export type PaymentAttempt = {
  provider: PaymentProviderId;
  providerReference: string;
  idempotencyKey: string;
  bookingReference: string;
  amountMinor: number;
  currency: string;
  status: string;
};

export type PaymentVerification = {
  verified: boolean;
  payment: VerifiedPayment | null;
  reason: string;
};

export type PaymentTransaction = {
  provider: PaymentProviderId;
  providerId: string;
  amountMinor: number;
  currency: string;
  status: string;
  occurredAt: string | null;
};

export type PaymentWebhook = {
  provider: PaymentProviderId;
  eventId: string;
  eventType: string;
  verified: boolean;
};

export type PaymentRefund = {
  provider: PaymentProviderId;
  paymentProviderId: string;
  refundProviderId?: string;
  reference: string;
  idempotencyKey: string;
  amountMinor: number;
  currency: string;
  status: "pending" | "processing" | "completed" | "failed" | "review";
};

/** Server-only refund command. paymentProviderId must come from a verified payment record. */
export type ProviderRefundInput = {
  paymentProviderId: string;
  reference: string;
  amountMinor: number;
  currency: string;
  reason: "duplicate" | "fraudulent" | "requested_by_customer";
};

export type ProviderRefundResult = {
  provider: PaymentProviderId;
  paymentProviderId: string;
  refundProviderId: string;
  reference: string;
  amountMinor: number;
  currency: string;
  status: PaymentRefund["status"];
};

export type PaymentReconciliation = {
  provider: PaymentProviderId;
  providerReference: string;
  internalReference: string;
  status: string;
  checkedAt: string;
};

export type PaymentDispute = {
  provider: PaymentProviderId;
  providerReference: string;
  status: string;
  responseDueAt: string | null;
};

export type PaymentLedger = {
  eventId: string;
  kind: string;
  amountMinor: number;
  currency: string;
  bookingReference: string | null;
};

export type SecurityDeposit = {
  bookingReference: string;
  amountMinor: number;
  currency: string;
  status: string;
};

export type PaymentAllocation = {
  bookingReference: string;
  paymentReference: string;
  amountMinor: number;
  currency: string;
};

export type PaymentOperation = "authorize" | "capture" | "cancel" | "refund" | "dispute";

export interface PaymentProviderAdapter {
  readonly id: PaymentProviderId;
  readonly capabilities: PaymentCapabilities;
  createCheckout(input: HostedCheckoutInput): Promise<HostedCheckout>;
  verifyPayment(input: unknown): Promise<PaymentVerification>;
}
