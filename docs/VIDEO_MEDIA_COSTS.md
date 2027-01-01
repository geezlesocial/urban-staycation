# Video storage and delivery cost comparison

**Price snapshot:** 2026-12-31, USD, public list prices. These are planning
estimates, not quotes or approval to provision infrastructure. Excludes tax,
discounts, account-specific offers, request charges, backups/replication,
derivative growth unless shown, worker idle time, monitoring, support, and
provider-specific minimums. Recheck the linked calculators before a purchase.

## Milestone F.2/F.3 acceptance evidence - 2027-01-01

Exact-head GitHub Actions run [53100816370](https://github.com/geezlesocial/urban-staycation/actions/runs/53100816370) passed Linux and Windows validation at implementation commit 7b029fb9d414093494d89854145d4118720e2090. CI exercised synthetic import/embed flows, disposable PostgreSQL contracts, external-player policy and revocation, responsive browser integration, and existing video-processing checks. These synthetic results are not production capacity measurements and do not approve persistent storage, worker, provider, or delivery activation.
## Stored originals only

For comparable storage rows, assume an average 100 GB, 500 GB or 1,024 GB held
for a full month. The estimates count only original objects.

| Option | Published basis | 100 GB | 500 GB | 1,024 GB | Not included |
| --- | --- | ---: | ---: | ---: | --- |
| Supabase Pro Storage | $25/month base includes 100 GB; $0.0213/GB beyond that | $25.00 | $33.52 | $44.68 | Extra compute/projects, egress beyond quota, video worker, derivative bytes |
| AWS S3 Standard, Frankfurt | $0.0245/GB-month, first 50 TB | $2.45 | $12.25 | $25.09 | Requests, KMS, transfer, CloudFront, MediaConvert, worker orchestration |
| Azure Blob Hot LRS, Germany West Central | $0.0196/GB-month for first tier, Microsoft Retail Prices API | $1.96 | $9.80 | $20.07 | Operations, bandwidth, worker/encoding, monitoring and redundancy changes |
| Mux Basic video, up to 720p | $0.0024 per stored minute-month; calculator's 3.33 Mbps assumption is about 40 minutes per decimal GB | $9.60 | $48.00 | $98.30 | Delivery above free minutes, extra static renditions, custom domain/DRM, other quality tiers |

The Supabase figures use the current Pro base and storage quota. They are not a
recommendation to upgrade the current project. Supabase lists 250 GB egress and
250 GB cached egress in Pro, then separate uncached/cached overage rates. A
video delivery forecast must model those paths separately.

Mux bills stored **minutes**, not bytes. Its GB equivalents depend on bitrate;
the table uses its published 3.33 Mbps calculator default and decimal GB. If a
separate 720p static MP4 rendition is retained for every original minute, add
about $0.0006 per stored content minute: approximately $2.40, $12.00 and $24.00
for the respective rows above. Actual derivative duration, resolution, quality
and retention change this amount.

## Processing and playback examples

- **Mux:** basic input starts at no charge, up to 100,000 delivery minutes are
  included monthly, and basic 720p delivery starts at $0.0008 per delivered
  minute after the included allowance. A simple starting-rate example at
  500,000 delivery minutes is 400,000 billable minutes or $320 before plan
  credits and volume tiers. Delivery minutes include buffering/preload that
  results in bytes being sent; do not equate them directly to unique watches.
- **AWS:** the current Frankfurt offer price for Basic AVC/H.264, HD, at most
  30 fps, single-pass is $0.0085 per **normalized** output minute. AWS assigns
  that combination a 2× multiplier, so one 1-minute HD output is two normalized
  minutes, or $0.017 at that rate. One full pass over 4,000, 20,000 or 40,960
  output minutes would therefore be about $68, $340 or $696.32 respectively.
  This is a one-time processing example for that batch, not monthly storage;
  output count, retries, settings and current volume tiers change the result.
- **AWS playback:** CloudFront currently lists flat-rate plans at $0/month with
  100 GB and 1 million requests, and $15/month with 50 TB and 10 million
  requests. Subject to the plan's eligibility and allowances, 100 GB fits the
  free transfer allowance; 500 GB or 1 TB fits the $15 plan allowance. S3
  storage and MediaConvert remain separate. Validate the exact account and
  request mix in AWS pricing tools.
- **Azure:** Hot LRS storage is a byte/month line item. Transactions and internet
  egress are additional. Azure Media Services retired in 2024; an Azure-hosted
  FFmpeg worker therefore requires a separately priced VM/container, storage,
  queue/orchestration, monitoring and engineering operations. No dependable
  worker total can be stated without a measured workload and chosen SKU.

### Remote-import capacity boundary

F.1 enforces 25 MiB per video source and 5 MiB per image source; sanitized images remain at or below 5 MiB. The durable queue caps live leases at two globally and retries at five. These are application limits, not measured throughput or cost results. No end-to-end throughput, peak worker memory, provider egress, or real workload storage amplification has been measured. Each accepted video retains a private original and later receives the existing E.2 derivatives, so future storage models must include both. The import worker has no persistent deployment, and the required egress firewall, CPU/memory/temp-space limits and service budget remain unverified. Use these ceilings as abuse-control bounds, not a capacity forecast.

### F.2 external player and remote-import accounting

F.1 imports consume outbound bytes up to the enforced per-file ceilings, plus
temporary decode/re-encode space and the canonical stored object. Video imports
then enter the existing processing queue, which retains the private original
and creates the E.2 WebM, poster and thumbnail derivatives. Rejected, cancelled,
partial and retry paths must be included in any real workload measurement; no
F.1 throughput, egress, worker peak-memory or storage-amplification forecast is
available from the small synthetic fixtures.

The F.2 first-party player serves HTML/config, poster, caption and the existing
watermarked derivative through the current no-store application proxy. These
bytes add origin and network egress per playback; disabling shared caching can
increase repeated origin reads. The player does not create a second video copy.
YouTube/Vimeo media stays at the provider and loads only after the viewer selects
the player, so that media bandwidth is provider-side; provider behavior, terms
and their own privacy controls continue to apply. No provider API, paid plan,
CDN or external billing integration is enabled.

The application limiter is process-local and cannot establish a deployment-wide
quota. The feature gate remains off. Before any persistent use, measure actual
viewer requests and byte ranges, use an ingress that strips and sets the
configured trusted client-IP header, and add a distributed edge rate limit,
egress monitoring, storage quotas and alerting. No performance or cost claim is
made from current CI runs, and no paid infrastructure is approved.
## Architecture decision

### Synthetic processing benchmark

Exact-head Linux CI run [53019931288](https://github.com/geezlesocial/urban-staycation/actions/runs/53019931288) emitted a `synthetic_video_benchmark` for one 320×180, two-second, silent synthetic WebM fixture: input 60,290 bytes; all three derivatives together 56,716 bytes; estimated peak temporary storage 117,006 bytes; derivative/original storage ratio 0.941; wall time 339 ms; CPU time unavailable. This is one tiny synthetic fixture on the CI runner, not representative of customer uploads or a production capacity forecast. The peak is an estimate, not a measured high-water mark. Do not extrapolate these results to production throughput or cost.

E.3 exact-head Linux CI run [53075773997](https://github.com/geezlesocial/urban-staycation/actions/runs/53075773997) at `df21bbf5e0483300c4a6591418d5db47de0c32cc` processed an eight-second, 640×360 silent synthetic WebM: input 736,417 bytes; all derivatives 432,373 bytes; simultaneous work-file bytes 1,170,310; derivative/original storage amplification 0.587; wall time 3,056 ms; throughput 2.618 video-seconds per wall-second. Attributable FFmpeg child CPU time and peak process memory are unavailable. This is one synthetic CI fixture, not representative of customer uploads, production capacity or cost; do not extrapolate it.

Keep the current Supabase canonical catalog and private original-object
contract. The intake and processing gates remain closed by default. First measure real property-tour
durations, upload volumes, derivative size, expected monthly delivered minutes,
retention and residency requirements in disposable acceptance. Then compare:

1. Supabase originals plus a bounded, isolated FFmpeg worker and private
   derivatives/CDN.
2. AWS S3 + MediaConvert + CloudFront, including multi-service IAM, egress and
   operations costs.
3. Azure Blob plus a separately operated worker or approved partner service.
4. Mux-managed processing and delivery, including public/private playback,
   signed access, watermark, caption, region/residency and export requirements.

There is no evidence-backed winner from stored GB alone. Mux is easiest to
estimate for low-volume video because processing and playback are minute-based;
Supabase has the lowest incremental storage price at small volumes when the
project already has the paid quota but still needs an independently secured
worker; AWS may be suitable where its existing account and operating controls
are already accepted; Azure needs a worker/partner decision because Media
Services is retired. Do not add a provider or pay for infrastructure until a
measured cost model, security review, recovery plan and separate operator
approval pass.

## Official price references

- [Supabase pricing](https://supabase.com/pricing)
- [AWS S3 pricing](https://aws.amazon.com/s3/pricing/) and [AWS current S3 offer price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/index.json)
- [AWS MediaConvert pricing](https://aws.amazon.com/mediaconvert/pricing/) and [current MediaConvert offer price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSElementalMediaConvert/current/index.json)
- [AWS CloudFront pricing](https://aws.amazon.com/cloudfront/pricing/)
- [Azure Blob Storage pricing](https://azure.microsoft.com/en-us/pricing/details/storage/blobs/) and [Azure Retail Prices API documentation](https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices)
- [Mux pricing](https://www.mux.com/pricing), [Mux pricing overview](https://www.mux.com/docs/pricing/overview), and [Mux cost estimation](https://www.mux.com/docs/pricing/estimating-video-costs)
- [Azure Media Services retirement record](https://learn.microsoft.com/en-us/lifecycle/end-of-support/end-of-support-2024)
