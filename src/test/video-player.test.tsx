import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VideoPlayer } from "@/components/media/VideoPlayer";
import { PropertyMedia } from "@/components/stays/PropertyMedia";

describe("VideoPlayer", () => {
  afterEach(() => vi.restoreAllMocks());

  it("uses native controls, caption tracks, duration and playback speed", () => {
    render(
      <VideoPlayer
        src="/api/public/videos/00000000-0000-4000-8000-000000000001"
        alt="Published accommodation walkthrough"
        captions={[
          {
            id: "00000000-0000-4000-8000-000000000002",
            languageTag: "en",
            label: "English",
            isDefault: true,
            src: "/api/public/videos/a/captions/b",
          },
        ]}
      />,
    );
    const video = screen.getByLabelText("Published accommodation walkthrough") as HTMLVideoElement;
    expect(video.controls).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.preload).toBe("metadata");
    expect(video.querySelector("track")?.default).toBe(true);
    Object.defineProperty(video, "duration", { configurable: true, value: 125 });
    fireEvent.durationChange(video);
    expect(screen.getByText("Duration 2:05")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Playback speed"), { target: { value: "1.5" } });
    expect(video.playbackRate).toBe(1.5);
  });

  it("never autoplays unless the setting is enabled and motion is allowed", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const { rerender } = render(<VideoPlayer src="/video.webm" alt="Preview" />);
    expect(play).not.toHaveBeenCalled();
    rerender(<VideoPlayer src="/video.webm" alt="Preview" mutedAutoplay />);
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect((screen.getByLabelText("Preview") as HTMLVideoElement).muted).toBe(true);
  });

  it("honors reduced motion and reports playback failures accessibly", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    render(<VideoPlayer src="/unsupported.webm" alt="Unsupported walkthrough" mutedAutoplay />);
    expect(play).not.toHaveBeenCalled();
    expect(screen.getByText(/autoplay paused for reduced motion/)).toBeInTheDocument();
    fireEvent.error(screen.getByLabelText("Unsupported walkthrough"));
    expect(screen.getByRole("alert")).toHaveTextContent(/could not be played on this device/i);
  });

  it("does not contact an approved third-party player until the user requests it", () => {
    const { container } = render(
      <PropertyMedia src="https://youtu.be/abcDEF12345" alt="Synthetic property walkthrough" />,
    );
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /load youtube player/i }));
    const frame = container.querySelector("iframe");
    expect(frame?.src).toBe("https://www.youtube-nocookie.com/embed/abcDEF12345");
    expect(frame?.getAttribute("allow")).toBe("encrypted-media; picture-in-picture; fullscreen");
    expect(frame?.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
  });
});
