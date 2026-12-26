import { describe, expect, it } from "vitest";
import {
  issueMediaUploadTicket,
  verifyMediaUploadTicket,
  type MediaUploadSession,
} from "@/lib/media-upload-session.server";

const actorId = "11111111-1111-4111-8111-111111111111";
const propertyId = "22222222-2222-4222-8222-222222222222";
const id = "33333333-3333-4333-8333-333333333333";
const secret = "synthetic-only-test-signing-key";
const now = 1_800_000_000_000;

function session(overrides: Partial<MediaUploadSession> = {}): MediaUploadSession {
  return {
    version: 1,
    id,
    purpose: "property-image",
    actorId,
    bucket: "property-images",
    objectPath: `${propertyId}/${id}.webp`,
    originalName: "living-room.webp",
    contentType: "image/webp",
    size: 2048,
    issuedAt: now,
    expiresAt: now + 60_000,
    resourceId: propertyId,
    ...overrides,
  };
}

describe("signed media upload sessions", () => {
  it("accepts a valid ticket only for its authenticated actor and purpose", () => {
    const ticket = issueMediaUploadTicket(session(), secret);
    expect(
      verifyMediaUploadTicket(ticket, { actorId, purpose: "property-image" }, secret, now + 1),
    ).toEqual(session());
    expect(() =>
      verifyMediaUploadTicket(
        ticket,
        { actorId: propertyId, purpose: "property-image" },
        secret,
        now + 1,
      ),
    ).toThrow(/expired or does not match/i);
    expect(() =>
      verifyMediaUploadTicket(ticket, { actorId, purpose: "cms-image" }, secret, now + 1),
    ).toThrow(/expired or does not match/i);
  });

  it("rejects modified claims, modified signatures, and tickets signed by another key", () => {
    const ticket = issueMediaUploadTicket(session(), secret);
    const [payload, signature] = ticket.split(".");
    expect(() =>
      verifyMediaUploadTicket(
        `${payload}x.${signature}`,
        { actorId, purpose: "property-image" },
        secret,
        now,
      ),
    ).toThrow(/invalid/i);
    expect(() =>
      verifyMediaUploadTicket(
        `${payload}.${signature}x`,
        { actorId, purpose: "property-image" },
        secret,
        now,
      ),
    ).toThrow(/invalid/i);
    expect(() =>
      verifyMediaUploadTicket(
        ticket,
        { actorId, purpose: "property-image" },
        `${secret}-rotated`,
        now,
      ),
    ).toThrow(/invalid/i);
  });

  it("rejects expired, future-issued, overlong, and cross-purpose bucket claims", () => {
    const expired = issueMediaUploadTicket(
      session({ issuedAt: now - 120_000, expiresAt: now - 60_000 }),
      secret,
    );
    expect(() =>
      verifyMediaUploadTicket(expired, { actorId, purpose: "property-image" }, secret, now),
    ).toThrow(/expired or does not match/i);
    const future = issueMediaUploadTicket(
      session({ issuedAt: now + 120_000, expiresAt: now + 180_000 }),
      secret,
    );
    expect(() =>
      verifyMediaUploadTicket(future, { actorId, purpose: "property-image" }, secret, now),
    ).toThrow(/expired or does not match/i);
    expect(() =>
      issueMediaUploadTicket(session({ expiresAt: now + 31 * 60 * 1000 }), secret),
    ).toThrow(/lifetime is too long/i);
    expect(() =>
      issueMediaUploadTicket(
        session({ bucket: "cms-media" } as Partial<MediaUploadSession>),
        secret,
      ),
    ).toThrow(/does not match its storage scope/i);
    expect(() =>
      verifyMediaUploadTicket("not-a-ticket", { actorId, purpose: "property-image" }, secret, now),
    ).toThrow(/invalid/i);
  });

  it("binds a CMS image path to the signed actor and asset identity", () => {
    const cmsSession: MediaUploadSession = {
      version: 1,
      id,
      purpose: "cms-image",
      actorId,
      bucket: "cms-media",
      objectPath: `${actorId}/${id}.png`,
      originalName: "guide-cover.png",
      contentType: "image/png",
      size: 1024,
      issuedAt: now,
      expiresAt: now + 60_000,
    };
    const ticket = issueMediaUploadTicket(cmsSession, secret);
    expect(verifyMediaUploadTicket(ticket, { actorId, purpose: "cms-image" }, secret, now)).toEqual(
      cmsSession,
    );
    expect(() =>
      issueMediaUploadTicket({ ...cmsSession, objectPath: `${propertyId}/${id}.png` }, secret),
    ).toThrow(/object path does not match/i);
  });
});
