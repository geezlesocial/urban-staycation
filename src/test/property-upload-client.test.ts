import { afterEach, describe, expect, it } from "vitest";
import {
  signedContentMediaUploadUrl,
  signedPhotoUploadUrl,
  signedPropertyVideoUploadUrl,
  signedUnitVideoUploadUrl,
  uploadPhotoWithProgress,
  uploadVideoWithProgress,
} from "@/lib/property-upload-client";

class FakeRequest extends EventTarget {
  static instances: FakeRequest[] = [];
  upload = new EventTarget();
  status = 204;
  timeout = 0;
  headers = new Map<string, string>();
  method = "";
  url = "";
  body: File | null = null;

  constructor() {
    super();
    FakeRequest.instances.push(this);
  }

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string) {
    this.headers.set(name.toLowerCase(), value);
  }

  send(body: Document | XMLHttpRequestBodyInit | null) {
    this.body = body as File;
  }

  abort() {
    this.dispatchEvent(new Event("abort"));
  }
}

const originalRequest = globalThis.XMLHttpRequest;

afterEach(() => {
  Object.defineProperty(globalThis, "XMLHttpRequest", {
    configurable: true,
    value: originalRequest,
  });
  FakeRequest.instances = [];
});

describe("signed property photo uploads", () => {
  it("builds a single-object signed URL only for validated property image paths", () => {
    const url = new URL(
      signedPhotoUploadUrl("https://example.supabase.co", "11111111-1111-4111-8111-111111111111", {
        name: "22222222-2222-4222-8222-222222222222.png",
        token: "signed-token",
      }),
    );
    expect(url.pathname).toBe(
      "/storage/v1/object/upload/sign/property-images/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.png",
    );
    expect(url.searchParams.get("token")).toBe("signed-token");
    expect(() =>
      signedPhotoUploadUrl("https://example.supabase.co", "not-a-property", {
        name: "../../private.png",
        token: "signed-token",
      }),
    ).toThrow(/authorization is invalid/i);
  });

  it("uses XHR upload events for actual progress and sends the selected file", async () => {
    Object.defineProperty(globalThis, "XMLHttpRequest", {
      configurable: true,
      value: FakeRequest,
    });
    const file = new File([new Uint8Array([1, 2, 3, 4])], "room.png", { type: "image/png" });
    const progress: number[] = [];
    const controller = new AbortController();
    const pending = uploadPhotoWithProgress(
      "https://example.supabase.co/signed-upload",
      "sb_publishable_public-test-key",
      file,
      (value) => progress.push(value),
      controller.signal,
    );
    const request = FakeRequest.instances[0]!;
    expect(request.method).toBe("PUT");
    expect(request.body).toBe(file);
    expect(request.headers.get("apikey")).toBe("sb_publishable_public-test-key");
    request.upload.dispatchEvent(
      new ProgressEvent("progress", { lengthComputable: true, loaded: 2, total: 4 }),
    );
    request.upload.dispatchEvent(
      new ProgressEvent("progress", { lengthComputable: true, loaded: 4, total: 4 }),
    );
    request.dispatchEvent(new Event("load"));
    await expect(pending).resolves.toBeUndefined();
    expect(progress).toEqual([50, 99, 100]);
  });

  it("builds a CMS signed URL only for an owner-scoped image object path", () => {
    const path = "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.png";
    const url = new URL(signedContentMediaUploadUrl("https://example.supabase.co", path, "token"));
    expect(url.pathname).toBe("/storage/v1/object/upload/sign/cms-media/" + path);
    expect(url.searchParams.get("token")).toBe("token");
    expect(() =>
      signedContentMediaUploadUrl(
        "https://example.supabase.co",
        "../property-images/22222222-2222-4222-8222-222222222222.png",
        "token",
      ),
    ).toThrow(/authorization is invalid/i);
  });

  it("builds property and unit video upload URLs only for UUID-scoped MP4, MOV, or WebM names", () => {
    const property = "11111111-1111-4111-8111-111111111111";
    const unit = "33333333-3333-4333-8333-333333333333";
    const target = {
      name: "22222222-2222-4222-8222-222222222222.webm",
      token: "one-time-video-upload-token",
      ticket: "signed-video-session-ticket",
    };
    expect(
      new URL(signedPropertyVideoUploadUrl("https://example.supabase.co", property, target))
        .pathname,
    ).toBe(`/storage/v1/object/upload/sign/property-images/${property}/${target.name}`);
    expect(
      new URL(signedUnitVideoUploadUrl("https://example.supabase.co", property, unit, target))
        .pathname,
    ).toBe(
      `/storage/v1/object/upload/sign/property-images/${property}/units/${unit}/${target.name}`,
    );
    expect(() =>
      signedUnitVideoUploadUrl("https://example.supabase.co", property, unit, {
        ...target,
        name: "../../private.webm",
      }),
    ).toThrow(/authorization is invalid/i);
  });

  it("uses bounded XHR progress and sends only the selected video file", async () => {
    Object.defineProperty(globalThis, "XMLHttpRequest", {
      configurable: true,
      value: FakeRequest,
    });
    const file = new File([new Uint8Array([1, 2, 3, 4])], "walkthrough.webm", {
      type: "video/webm",
    });
    const progress: number[] = [];
    const pending = uploadVideoWithProgress(
      "https://example.supabase.co/signed-upload",
      "sb_publishable_public-test-key",
      file,
      (value) => progress.push(value),
      new AbortController().signal,
    );
    const request = FakeRequest.instances[0]!;
    expect(request.method).toBe("PUT");
    expect(request.body).toBe(file);
    expect(request.headers.get("content-type")).toBe("video/webm");
    expect(request.timeout).toBe(10 * 60 * 1000);
    request.upload.dispatchEvent(
      new ProgressEvent("progress", { lengthComputable: true, loaded: 4, total: 4 }),
    );
    request.dispatchEvent(new Event("load"));
    await expect(pending).resolves.toBeUndefined();
    expect(progress).toEqual([99, 100]);
  });

  it("cancels an active video upload through its AbortSignal", async () => {
    Object.defineProperty(globalThis, "XMLHttpRequest", {
      configurable: true,
      value: FakeRequest,
    });
    const file = new File([new Uint8Array([1, 2, 3, 4])], "walkthrough.webm", {
      type: "video/webm",
    });
    const controller = new AbortController();
    const pending = uploadVideoWithProgress(
      "https://example.supabase.co/signed-upload",
      "sb_publishable_public-test-key",
      file,
      () => undefined,
      controller.signal,
    );
    const request = FakeRequest.instances[0]!;
    controller.abort();
    await expect(pending).rejects.toThrow(/cancelled/i);
    expect(request.body).toBe(file);
  });

  it("aborts an active transfer when the administrator cancels", async () => {
    Object.defineProperty(globalThis, "XMLHttpRequest", {
      configurable: true,
      value: FakeRequest,
    });
    const controller = new AbortController();
    const pending = uploadPhotoWithProgress(
      "https://example.supabase.co/signed-upload",
      "sb_publishable_public-test-key",
      new File(["data"], "room.png", { type: "image/png" }),
      () => undefined,
      controller.signal,
    );
    controller.abort();
    await expect(pending).rejects.toThrow(/cancelled/i);
  });
});
