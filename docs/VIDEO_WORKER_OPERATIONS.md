# Private video worker operations — Milestone E.2

The worker is a separate long-running process (`bun scripts/video-processing-worker.ts`), not an HTTP request and not a simulated browser progress loop. It claims jobs only through Proposal 040's service-role-only fenced RPC and reads originals only from the private `property-images` bucket. Application upload gates remain disabled by default.

## Fixed processor profile v1

- FFmpeg and FFprobe: Linux x86_64 LGPL static build `n9.1-69-g8cae55430e`, extracted only after a SHA-256 check. The CI preparation script pins the immutable FFmpeg-Builds release asset and verifies both binary version strings and required `libvpx-vp9`/`libopus` encoders. Worker startup also requires exact `FFMPEG_SHA256` and `FFPROBE_SHA256` values and hashes both executable files before processing; a matching version string alone is insufficient.
- Input: MP4, QuickTime MOV, or WebM; actual probe must find one video stream, at most one audio stream, and no subtitle/data/attachment streams. The media must decode. Container, codec, duration, dimensions, frame rate, and orientation are taken from FFprobe, never the browser.
- Limits: 25 MiB original; 0.25–300 seconds; 3,840×2,160 maximum input; 60 fps maximum; two streams maximum; 3:1 maximum normalized aspect ratio. Audio codecs: AAC, MP3, Opus, Vorbis. Video decoders: AV1, H.264, HEVC, MPEG-4 Part 2, VP8, VP9. Inputs outside this allowlist fail closed.
- Outputs: WebM/VP9 with optional Opus, normalized orientation, maximum 1,920×1,080; one JPEG poster (maximum 1,280×720) and one 480×270 JPEG thumbnail. Metadata is stripped. Each output is capped at 25 MiB to match the Proposal 039 private bucket limit, and the local work set is capped at 128 MiB.
- Execution: one job per worker; non-root Linux only; `prlimit` applies 512 MiB address space, 120 CPU seconds, 128 MiB per output file, a 4 MiB child-thread stack, and a 128-thread/process per-UID ceiling. The smaller child stack retains headroom under the fixed address-space cap. `RLIMIT_NPROC` is shared by every process and thread using the real UID, so this bounded ceiling leaves headroom on shared CI runners. The deployed systemd profile separately applies the stricter cgroup `TasksMax=40` to its dedicated worker account. Wall time is capped at 240 seconds. Video decoder, encoder and filter paths are explicitly single-threaded; audio remains limited to one input and one output stream; VP9 row-based multithreading is disabled. FFmpeg/FFprobe run with shell disabled, an allowlisted `file,pipe` protocol set, bounded diagnostic buffers, and a minimal environment without Supabase credentials. Decode uses FFmpeg's fail-on-error flags, and the output duration must remain within 0.5 seconds of the inspected source. Temporary paths are private mode 0700 and cleaned after every job.

## Queue and object safety

The worker verifies downloaded byte count and source SHA-256 against the catalog before probing. It generates to a private per-job directory, decodes/probes the outputs, hashes every output, then uploads with `upsert=false`. After both successful and ambiguous storage responses, it reads the private object back and accepts it only when byte size and SHA-256 match. An unexpected object collision is terminal and never overwritten. The pinned acceptance covers corrupt and truncated inputs, unsupported codecs and containers, excess streams, duration, resolution, frame rate, aspect ratio, rotation normalization, subprocess timeout, and source-byte preservation.

The object path includes property, optional unit, processor profile, asset UUID, and original SHA-256. Proposal 040 validates the path against the asset scope and lease token before registering output rows. A stale worker cannot commit database state. Deterministic paths plus immutable uploads prevent it from replacing a newer derivative. The original upload is never rewritten or deleted.

Automatic processing retries are capped at five attempts with bounded exponential backoff. Expired leases can be claimed with a new fencing token; exhausted leases become terminal. A staff retry is property-scoped and passes the existing server-side `requireStaff` assurance check. Rejected and quarantined input cannot be manually resubmitted as a transient retry.

## Required isolated service boundary

Run the process under a dedicated non-root service account on Linux. The repository includes `deploy/systemd/myurbanstay-video-worker.service.example` as a reviewable host profile; it is not installed or enabled. It sets a read-only system view, private 128 MiB `noexec` temporary filesystem, no capabilities, no-new-privileges, process/memory/CPU/file limits, and home isolation. A host firewall or equivalent egress policy must independently permit only the approved database/API and private object-storage endpoints; the unit file alone does not enforce destination filtering. The environment file containing server-only service credentials must be root-owned and mode 0600 outside the repository. Both application worker gates default to false. FFmpeg receives no application credentials and cannot open remote protocols. A deployment must not enable the upload/worker gates until Proposal 040 and all host, network, storage and credential controls are separately accepted.

The root-owned mode-0600 environment file must include the two executable SHA-256 values computed from the reviewed, pinned tool files, alongside the server-only worker configuration. The repository does not provision an OCI image, VM, object-storage account, cloud queue, or provider credentials. AWS/Azure deployment can implement the same job/RPC and object-store adapter contract behind a separately reviewed provider integration. No provider activation is part of E.2.

## Status and diagnostics

Gallery state is derived from persisted `media_assets.processing_status` and the fenced job status: pending/queued → Awaiting inspection; running → Inspecting and processing; ready → Ready for publication review; failed → Failed with authorized retry when eligible; quarantined → Rejected. UI polling reads only property-scoped records and never returns object paths, raw stderr, credentials, or unrestricted signed URLs. Public playback and publication stay outside E.2.

## Limitations

- Runtime acceptance is Linux x86_64. Windows FAT32 dependency-link failures and lack of local FFmpeg do not change persistent preview or hosted state; CI performs the actual pinned-binary tests.
- The current fixed profile is a conservative synthetic-media acceptance profile, not a workload-derived capacity commitment. Before real uploads are enabled, benchmark representative authorized content and revise quotas, concurrency, and instance size through normal review.
- Output encoding uses a fixed deterministic tool/build and processor profile. Updating the FFmpeg build or parameters requires a new profile path and regression acceptance before any worker fleet adopts it.
