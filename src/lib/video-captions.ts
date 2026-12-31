export const maximumWebVttBytes = 128 * 1024;

export type ValidatedWebVtt = {
  content: string;
  languageTag: string;
  label: string;
  isDefault: boolean;
  cueCount: number;
  sha256Hex: string;
};

function timestampMilliseconds(value: string) {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4]);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds;
}

function containsMarkupOrLink(value: string) {
  return /[<>]/.test(value) || /(?:https?:|javascript:|data:|vbscript:)/i.test(value);
}

export function validateCaptionMetadata(input: {
  languageTag: string;
  label: string;
  isDefault: boolean;
}) {
  const languageTag = input.languageTag.trim();
  const label = input.label.trim();
  const hasControlCharacter = Array.from(label).some((character) => {
    const codePoint = character.codePointAt(0)!;
    return codePoint <= 0x1f || codePoint === 0x7f;
  });
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(languageTag))
    throw new Error("Choose a valid BCP 47 language tag.");
  if (label.length < 1 || label.length > 80 || hasControlCharacter || /[<>]/.test(label))
    throw new Error("Caption labels must contain 1 to 80 plain-text characters.");
  return {
    languageTag: languageTag.toLowerCase(),
    label,
    isDefault: input.isDefault,
  };
}

export async function validateWebVtt(
  bytes: Uint8Array,
  metadata: { languageTag: string; label: string; isDefault: boolean },
  durationMs: number,
): Promise<ValidatedWebVtt> {
  const clean = validateCaptionMetadata(metadata);
  const isByteArray =
    ArrayBuffer.isView(bytes) && Object.prototype.toString.call(bytes) === "[object Uint8Array]";
  if (!isByteArray || bytes.byteLength < 10 || bytes.byteLength > maximumWebVttBytes)
    throw new Error("WebVTT captions must be between 10 bytes and 128 KiB.");
  if (!Number.isInteger(durationMs) || durationMs < 250 || durationMs > 300_000)
    throw new Error("The inspected video duration is unavailable.");
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Caption files must use valid UTF-8 encoding.");
  }
  if (decoded.charCodeAt(0) === 0xfeff) decoded = decoded.slice(1);
  const content = decoded.replace(/\r\n/g, "\n");
  if (content.includes("\r") || content.includes("\0") || !/^WEBVTT\n/.test(content))
    throw new Error("The file must be a valid UTF-8 WebVTT document.");
  const header = content.split(/\n[ \t]*\n/, 1)[0] ?? "";
  if (containsMarkupOrLink(header))
    throw new Error("Caption markup and links are not accepted; use plain-text cues.");
  const blocks = content
    .split(/\n[ \t]*\n/)
    .slice(1)
    .map((block) => block.trim())
    .filter(Boolean);
  let cueCount = 0;
  for (const block of blocks) {
    if (/^(NOTE|STYLE|REGION)(?:[ \t]|\n|$)/.test(block))
      throw new Error("WebVTT notes, styles and regions are not accepted.");
    const lines = block.split("\n");
    const timingIndex = lines[0]?.includes(" --> ") ? 0 : 1;
    if (timingIndex === 1 && (!lines[0] || lines[0].length > 128))
      throw new Error("Caption cue identifiers must be plain text up to 128 characters.");
    const timing =
      /^(\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3} --> (\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}(?:[ \t]+(?:align|vertical|position|size|line):[A-Za-z0-9.%,-]+)*$/.exec(
        lines[timingIndex] ?? "",
      );
    if (
      !timing ||
      lines.length <= timingIndex + 1 ||
      lines.slice(timingIndex + 1).some((line) => !line.trim())
    )
      throw new Error("Each caption cue needs valid timing and nonempty plain-text content.");
    const identifier = timingIndex === 1 ? (lines[0] ?? "") : "";
    const cueText = lines.slice(timingIndex + 1).join("\n");
    if (containsMarkupOrLink(`${identifier}\n${cueText}`))
      throw new Error("Caption markup and links are not accepted; use plain-text cues.");
    const [startRaw, endRaw] = (lines[timingIndex] ?? "").split(" --> ");
    const start = timestampMilliseconds(startRaw ?? "");
    const end = timestampMilliseconds((endRaw ?? "").split(/[ \t]/, 1)[0] ?? "");
    if (start === null || end === null || start >= end || end > durationMs)
      throw new Error("Caption cue timings must be ordered and remain within the video duration.");
    cueCount += 1;
  }
  if (cueCount < 1 || cueCount > 2000) throw new Error("WebVTT must contain 1 to 2,000 cues.");
  const canonical = `${content.trimEnd()}\n`;
  const digestBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  const sha256Hex = [...new Uint8Array(digestBytes)]
    .map((part) => part.toString(16).padStart(2, "0"))
    .join("");
  return { ...clean, content: canonical, cueCount, sha256Hex };
}
