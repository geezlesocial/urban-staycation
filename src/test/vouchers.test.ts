import { describe, expect, it } from "vitest";
import { generateGiftVoucherCode, hashGiftVoucherCode } from "@/lib/voucher-codes.server";
import {
  previewGiftVoucherRedemption,
  validateGiftVoucherPolicy,
  validateGiftVoucherPurchase,
  VoucherRuleError,
  type GiftVoucherPolicy,
  type GiftVoucherSnapshot,
} from "@/lib/vouchers";

const policy: GiftVoucherPolicy = {
  id: "synthetic-voucher-policy",
  version: 1,
  currency: "PHP",
  presetAmountsMinor: [100_000, 250_000, 500_000],
  allowCustomAmount: true,
  minCustomAmountMinor: 50_000,
  maxCustomAmountMinor: 1_000_000,
};

const voucher: GiftVoucherSnapshot = {
  id: "voucher-1",
  currency: "PHP",
  originalValueMinor: 500_000,
  remainingBalanceMinor: 300_000,
  state: "partially_redeemed",
};

describe("gift voucher purchase rules", () => {
  it("validates versioned preset and custom amount settings", () => {
    expect(() => validateGiftVoucherPolicy(policy)).not.toThrow();
    expect(() =>
      validateGiftVoucherPolicy({ ...policy, presetAmountsMinor: [100_000, 100_000] }),
    ).toThrow(/unique/);
    expect(() => validateGiftVoucherPolicy({ ...policy, minCustomAmountMinor: 1_100_000 })).toThrow(
      /reversed/,
    );
    expect(() =>
      validateGiftVoucherPolicy({
        ...policy,
        allowCustomAmount: false,
        minCustomAmountMinor: 50_000,
        maxCustomAmountMinor: 1_000_000,
      }),
    ).toThrow(/Disabled custom/);
  });

  it("accepts configured values and returns trimmed personalization", () => {
    expect(
      validateGiftVoucherPurchase(policy, {
        amountMinor: 175_000,
        currency: "PHP",
        recipientName: "  Alex Guest  ",
        message: "  Enjoy your stay!  ",
      }),
    ).toEqual({
      amountMinor: 175_000,
      currency: "PHP",
      recipientName: "Alex Guest",
      message: "Enjoy your stay!",
    });
    expect(
      validateGiftVoucherPurchase(policy, { amountMinor: 100_000, currency: "PHP" }),
    ).toMatchObject({ recipientName: null, message: null });
  });

  it("rejects unsupported values, currency mixing and unsafe personalization", () => {
    expect(() =>
      validateGiftVoucherPurchase(policy, { amountMinor: 20_000, currency: "PHP" }),
    ).toThrow(VoucherRuleError);
    expect(() =>
      validateGiftVoucherPurchase(policy, { amountMinor: 100_000, currency: "USD" }),
    ).toThrow(/currency/);
    expect(() =>
      validateGiftVoucherPurchase(policy, {
        amountMinor: 100_000,
        currency: "PHP",
        recipientName: "Name\u0000Hidden",
      }),
    ).toThrow(/control characters/);
    expect(() =>
      validateGiftVoucherPurchase(policy, {
        amountMinor: 100_000,
        currency: "PHP",
        message: "x".repeat(1_001),
      }),
    ).toThrow(/too long/);
  });
});

describe("gift voucher redemption previews", () => {
  it("previews partial and exact-balance redemptions without changing the snapshot", () => {
    expect(
      previewGiftVoucherRedemption(voucher, {
        amountMinor: 100_000,
        currency: "PHP",
        requestId: "checkout-1",
      }),
    ).toEqual({
      allowed: true,
      currency: "PHP",
      redemptionMinor: 100_000,
      remainingBalanceMinor: 200_000,
      resultingState: "partially_redeemed",
      idempotencyKey: "gift-voucher:redeem:voucher-1:checkout-1",
    });
    expect(
      previewGiftVoucherRedemption(voucher, {
        amountMinor: 300_000,
        currency: "PHP",
        requestId: "checkout-2",
      }),
    ).toMatchObject({ allowed: true, remainingBalanceMinor: 0, resultingState: "redeemed" });
    expect(
      previewGiftVoucherRedemption(voucher, {
        amountMinor: 100_000,
        currency: "PHP",
        requestId: " checkout-1 ",
      }),
    ).toMatchObject({ idempotencyKey: "gift-voucher:redeem:voucher-1:checkout-1" });
    expect(voucher.remainingBalanceMinor).toBe(300_000);
  });

  it("rejects mismatched currency, inactive vouchers and over-redemption", () => {
    expect(
      previewGiftVoucherRedemption(voucher, {
        amountMinor: 100_000,
        currency: "USD",
        requestId: "checkout-1",
      }),
    ).toEqual({ allowed: false, reason: "currency_mismatch" });
    expect(
      previewGiftVoucherRedemption(
        { ...voucher, state: "payment_pending" },
        {
          amountMinor: 100_000,
          currency: "PHP",
          requestId: "checkout-1",
        },
      ),
    ).toEqual({ allowed: false, reason: "not_redeemable" });
    expect(
      previewGiftVoucherRedemption(voucher, {
        amountMinor: 300_001,
        currency: "PHP",
        requestId: "checkout-1",
      }),
    ).toEqual({ allowed: false, reason: "insufficient_balance" });
    expect(
      previewGiftVoucherRedemption(voucher, {
        amountMinor: 0,
        currency: "PHP",
        requestId: "checkout-1",
      }),
    ).toEqual({ allowed: false, reason: "invalid_amount" });
  });

  it("rejects inconsistent persisted snapshot amounts", () => {
    expect(() =>
      previewGiftVoucherRedemption(
        { ...voucher, remainingBalanceMinor: 600_000 },
        {
          amountMinor: 100_000,
          currency: "PHP",
          requestId: "checkout-1",
        },
      ),
    ).toThrow(/inconsistent/);
    expect(() =>
      previewGiftVoucherRedemption(
        { ...voucher, state: "active" },
        {
          amountMinor: 100_000,
          currency: "PHP",
          requestId: "checkout-1",
        },
      ),
    ).toThrow(/state and remaining balance/);
    expect(() =>
      previewGiftVoucherRedemption(
        { ...voucher, currency: "PH" },
        {
          amountMinor: 100_000,
          currency: "PH",
          requestId: "checkout-1",
        },
      ),
    ).toThrow(/currency/);
    expect(() =>
      previewGiftVoucherRedemption(voucher, {
        amountMinor: 100_000,
        currency: "PHP",
        requestId: "checkout/1",
      }),
    ).toThrow(/request IDs/);
  });
});

describe("voucher code material", () => {
  it("generates unpredictable, formatted codes with 160 bits of entropy", () => {
    const codes = Array.from({ length: 100 }, generateGiftVoucherCode);
    expect(new Set(codes).size).toBe(100);
    expect(
      codes.every((code) => /^UV-[0-9A-HJKMNP-TV-Z]{8}(?:-[0-9A-HJKMNP-TV-Z]{8}){3}$/.test(code)),
    ).toBe(true);
  });

  it("hashes normalized code text and rejects invalid formats", async () => {
    const code = generateGiftVoucherCode();
    const hash = await hashGiftVoucherCode(code);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashGiftVoucherCode(code.toLowerCase())).toBe(hash);
    await expect(hashGiftVoucherCode("UV-NOT-A-VALID-CODE")).rejects.toThrow(VoucherRuleError);
  });
});
