export type SignedPhotoUpload = { name: string; token: string };
export type SignedVideoUpload = SignedPhotoUpload & { ticket: string };

const propertyIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const photoNamePattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(jpg|png|webp)$/i;

export function signedPhotoUploadUrl(
  baseUrl: string,
  propertyId: string,
  target: SignedPhotoUpload,
) {
  if (!propertyIdPattern.test(propertyId) || !photoNamePattern.test(target.name) || !target.token)
    throw new Error("The image upload authorization is invalid. Request a new upload.");
  return signedStorageUploadUrl(
    baseUrl,
    "property-images",
    `${propertyId}/${target.name}`,
    target.token,
  );
}

export function signedUnitPhotoUploadUrl(
  baseUrl: string,
  propertyId: string,
  unitId: string,
  target: SignedPhotoUpload,
) {
  if (
    !propertyIdPattern.test(propertyId) ||
    !propertyIdPattern.test(unitId) ||
    !photoNamePattern.test(target.name) ||
    !target.token
  )
    throw new Error("The unit image upload authorization is invalid. Request a new upload.");
  return signedStorageUploadUrl(
    baseUrl,
    "property-images",
    `${propertyId}/units/${unitId}/${target.name}`,
    target.token,
  );
}

const videoNamePattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(mp4|mov|webm)$/i;

export function signedPropertyVideoUploadUrl(
  baseUrl: string,
  propertyId: string,
  target: SignedVideoUpload,
) {
  if (!propertyIdPattern.test(propertyId) || !videoNamePattern.test(target.name) || !target.token)
    throw new Error("The video upload authorization is invalid. Request a new upload.");
  return signedStorageUploadUrl(
    baseUrl,
    "property-images",
    `${propertyId}/${target.name}`,
    target.token,
  );
}

export function signedUnitVideoUploadUrl(
  baseUrl: string,
  propertyId: string,
  unitId: string,
  target: SignedVideoUpload,
) {
  if (
    !propertyIdPattern.test(propertyId) ||
    !propertyIdPattern.test(unitId) ||
    !videoNamePattern.test(target.name) ||
    !target.token
  )
    throw new Error("The unit video upload authorization is invalid. Request a new upload.");
  return signedStorageUploadUrl(
    baseUrl,
    "property-images",
    `${propertyId}/units/${unitId}/${target.name}`,
    target.token,
  );
}

const contentMediaPathPattern =
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(jpg|png|webp)$/i;

export function signedContentMediaUploadUrl(baseUrl: string, objectPath: string, token: string) {
  if (!contentMediaPathPattern.test(objectPath) || !token)
    throw new Error("The media upload authorization is invalid. Request a new upload.");
  return signedStorageUploadUrl(baseUrl, "cms-media", objectPath, token);
}

function signedStorageUploadUrl(
  baseUrl: string,
  bucket: "property-images" | "cms-media",
  objectPath: string,
  token: string,
) {
  const safePath = objectPath.split("/").map(encodeURIComponent).join("/");
  const url = new URL(`/storage/v1/object/upload/sign/${bucket}/${safePath}`, baseUrl);
  const localHttp =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]");
  if (url.protocol !== "https:" && !localHttp)
    throw new Error("Image storage must use a secure connection.");
  url.searchParams.set("token", token);
  return url.toString();
}

export function uploadPhotoWithProgress(
  url: string,
  publishableKey: string,
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    let complete = false;
    const finish = (error?: Error) => {
      if (complete) return;
      complete = true;
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => {
      request.abort();
      finish(new Error("Upload cancelled."));
    };
    if (signal.aborted) {
      finish(new Error("Upload cancelled."));
      return;
    }
    request.open("PUT", url);
    request.timeout = 5 * 60 * 1000;
    request.setRequestHeader("apikey", publishableKey);
    request.setRequestHeader("content-type", file.type);
    request.setRequestHeader("cache-control", "max-age=3600");
    request.setRequestHeader("x-upsert", "false");
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && event.total > 0)
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress(100);
        finish();
      } else finish(new Error("Storage rejected the image upload."));
    });
    request.addEventListener("error", () =>
      finish(new Error("Image upload failed. Check your connection.")),
    );
    request.addEventListener("timeout", () =>
      finish(new Error("Image upload timed out. Retry when your connection is stable.")),
    );
    request.addEventListener("abort", () => finish(new Error("Upload cancelled.")));
    signal.addEventListener("abort", abort, { once: true });
    request.send(file);
  });
}

export function uploadVideoWithProgress(
  url: string,
  publishableKey: string,
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    let complete = false;
    const finish = (error?: Error) => {
      if (complete) return;
      complete = true;
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => {
      request.abort();
      finish(new Error("Upload cancelled."));
    };
    if (signal.aborted) {
      finish(new Error("Upload cancelled."));
      return;
    }
    request.open("PUT", url);
    request.timeout = 10 * 60 * 1000;
    request.setRequestHeader("apikey", publishableKey);
    request.setRequestHeader("content-type", file.type);
    request.setRequestHeader("cache-control", "no-store");
    request.setRequestHeader("x-upsert", "false");
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && event.total > 0)
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress(100);
        finish();
      } else finish(new Error("Private storage rejected the video upload."));
    });
    request.addEventListener("error", () =>
      finish(new Error("Video upload failed. Check your connection.")),
    );
    request.addEventListener("timeout", () =>
      finish(new Error("Video upload timed out. Request a new upload authorization and retry.")),
    );
    request.addEventListener("abort", () => finish(new Error("Upload cancelled.")));
    signal.addEventListener("abort", abort, { once: true });
    request.send(file);
  });
}
