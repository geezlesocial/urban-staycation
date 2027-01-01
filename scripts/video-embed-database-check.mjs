import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const watermarkSha = "65b2deabc2027c3f5c6e95c64c43ef3b712174ffeb7829197c3a0e4c75dd701c";
const origin = "https://embed.partner.example.com";

export async function runVideoEmbedDatabaseCheck(db, { property, unit }) {
  const manager = randomUUID();
  const stranger = randomUUID();
  await db.unsafe(
    "insert into auth.users(id,email,email_confirmed_at) values ($1,$2,clock_timestamp()),($3,$4,clock_timestamp())",
    [manager, manager + "@example.invalid", stranger, stranger + "@example.invalid"],
  );
  await db.unsafe(
    "insert into auth.mfa_factors(user_id,status,factor_type) values($1,'verified','totp'),($2,'verified','totp')",
    [manager, stranger],
  );
  await db.unsafe("insert into public.user_roles(user_id,role,property_id) values($1,'staff',$2)", [
    manager,
    property,
  ]);
  await db.unsafe("update public.properties set status='published' where id=$1", [property]);

  async function createPublishedAsset(unitId = null) {
    const assetId = randomUUID();
    const sourceHash = createHash("sha256").update(assetId).digest("hex");
    const objectPath = property + (unitId ? "/units/" + unitId : "") + "/" + assetId + ".webm";
    await db.unsafe(
      "insert into public.media_assets(id,owner_user_id,property_id,unit_id,bucket,object_path,original_filename,mime_type,file_size_bytes,sha256_hex,width,height,duration_ms,title,processing_status,publication_status,visibility) values($1,$2,$3,$4,'property-images',$5,'synthetic-embed.webm','video/webm',128,$6,320,180,2000,'Synthetic branded embed','ready','draft','private')",
      [assetId, manager, property, unitId, objectPath, sourceHash],
    );
    await db.unsafe(
      "insert into public.media_processing_jobs(id,asset_id,job_type,status,idempotency_key,attempts,result_metadata) values($1,$2,'inspect','complete',$3,1,jsonb_build_object('processing_profile','v2-watermarked-favicon','watermark',jsonb_build_object('profile','my-urban-staycation-favicon-v1','asset_sha256_hex',$4::text,'position','bottom-right','opacity','0.84','size_ratio','0.2','safe_margin_ratio','0.035')))",
      [randomUUID(), assetId, "embed-inspect:" + assetId, watermarkSha],
    );
    const prefix =
      property +
      (unitId ? "/units/" + unitId : "") +
      "/video-derivatives/v2/" +
      assetId +
      "/" +
      sourceHash +
      "/";
    for (const [variant, filename, mimeType] of [
      ["video-stream", "video.webm", "video/webm"],
      ["video-poster", "poster.jpg", "image/jpeg"],
      ["thumbnail", "thumbnail.jpg", "image/jpeg"],
    ]) {
      await db.unsafe(
        "insert into public.media_derivatives(asset_id,variant,bucket,object_path,mime_type,file_size_bytes,sha256_hex,width,height,duration_ms) values($1,$2,'property-images',$3,$4,128,$5,$6,$7,$8)",
        [
          assetId,
          variant,
          prefix + filename,
          mimeType,
          "b".repeat(64),
          variant === "video-stream" ? 320 : 128,
          variant === "video-stream" ? 180 : 72,
          variant === "video-stream" ? 2000 : null,
        ],
      );
    }
    await db.unsafe(
      "insert into public.media_usage_references(asset_id,target_kind,property_id,unit_id,slot_key,created_by) values($1,$2,$3,$4,$5,$6)",
      [
        assetId,
        unitId ? "unit" : "property",
        property,
        unitId,
        unitId ? "unit-video" : "property-video",
        manager,
      ],
    );
    const [published] = await db.unsafe(
      "select public.media_video_publish($1::uuid,$2::uuid,(select updated_at from public.media_assets where id=$2),false)::text as updated_at",
      [manager, assetId],
    );
    return { assetId, publishedAt: published.updated_at };
  }

  const propertyVideo = await createPublishedAsset();
  const unitVideo = await createPublishedAsset(unit);
  const callService = (statement, params) =>
    db.begin(async (tx) => {
      await tx.unsafe("set local role service_role");
      await tx.unsafe("select set_config('request.jwt.claim.role','service_role',true)");
      return tx.unsafe(statement, params);
    });
  const enabledRows = await callService(
    "select updated_at::text,frame_origins from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,true,$4::text[])",
    [manager, propertyVideo.assetId, propertyVideo.publishedAt, [origin]],
  );
  const enabledAt = enabledRows[0].updated_at;
  assert.deepEqual(enabledRows[0].frame_origins, [origin]);
  assert.equal(
    (
      await db.unsafe(
        "select count(*)::int as count from public.media_video_public_embed_config($1::uuid)",
        [propertyVideo.assetId],
      )
    )[0].count,
    1,
    "A published video with verified watermarked derivatives can be embedded.",
  );

  await assert.rejects(
    callService(
      "select * from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,true,$4::text[])",
      [manager, propertyVideo.assetId, enabledAt, ["https://embed.partner.example.com/path"]],
    ),
    /VIDEO_EXTERNAL_EMBED_INVALID_ORIGIN/,
    "SQL rejects an origin containing a path.",
  );
  await assert.rejects(
    callService(
      "select * from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,true,$4::text[])",
      [manager, propertyVideo.assetId, enabledAt, ["https://*.partner.example.com"]],
    ),
    /VIDEO_EXTERNAL_EMBED_INVALID_ORIGIN/,
    "SQL rejects wildcard origins.",
  );
  await assert.rejects(
    callService(
      "select * from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,true,$4::text[])",
      [manager, propertyVideo.assetId, enabledAt, ["https://embed.partner.example.com:99999"]],
    ),
    /VIDEO_EXTERNAL_EMBED_INVALID_ORIGIN/,
    "SQL rejects ports outside the TCP range.",
  );
  await assert.rejects(
    callService(
      "select * from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,true,$4::text[])",
      [manager, propertyVideo.assetId, enabledAt, ["https://embed.partner.example.com:443"]],
    ),
    /VIDEO_EXTERNAL_EMBED_INVALID_ORIGIN/,
    "SQL rejects non-canonical explicit HTTPS port 443.",
  );
  await assert.rejects(
    callService(
      "select * from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,true,$4::text[])",
      [manager, propertyVideo.assetId, enabledAt, []],
    ),
    /VIDEO_EXTERNAL_EMBED_DOMAIN_REQUIRED/,
    "Enabling external embedding requires at least one exact origin.",
  );
  await assert.rejects(
    callService(
      "select * from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,true,$4::text[])",
      [stranger, propertyVideo.assetId, enabledAt, [origin]],
    ),
    /VIDEO_EXTERNAL_EMBED_SCOPE_DENIED/,
    "An unrelated identity cannot change another property's embed settings.",
  );
  await assert.rejects(
    callService(
      "select * from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,false,$4::text[])",
      [manager, propertyVideo.assetId, propertyVideo.publishedAt, []],
    ),
    /VIDEO_EXTERNAL_EMBED_VERSION_CONFLICT/,
    "A stale asset version cannot overwrite concurrent settings.",
  );

  const unitEnabled = await callService(
    "select updated_at::text from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,true,$4::text[])",
    [manager, unitVideo.assetId, unitVideo.publishedAt, [origin]],
  );
  await db.unsafe("update public.units set is_active=false where id=$1", [unit]);
  assert.equal(
    (
      await db.unsafe(
        "select count(*)::int as count from public.media_video_public_embed_config($1::uuid)",
        [unitVideo.assetId],
      )
    )[0].count,
    0,
    "Unit deactivation immediately revokes the embed configuration.",
  );
  await db.unsafe("update public.units set is_active=true where id=$1", [unit]);
  await db.unsafe("update public.properties set status='draft' where id=$1", [property]);
  assert.equal(
    (
      await db.unsafe(
        "select count(*)::int as count from public.media_video_public_embed_config($1::uuid)",
        [unitVideo.assetId],
      )
    )[0].count,
    0,
    "Property unpublication immediately revokes new embed document responses.",
  );
  await db.unsafe("update public.properties set status='published' where id=$1", [property]);
  const [currentUnitVersion] = await db.unsafe(
    "select updated_at::text from public.media_assets where id=$1",
    [unitVideo.assetId],
  );
  const disabledRows = await callService(
    "select updated_at::text from public.media_video_embedding_update($1::uuid,$2::uuid,$3::timestamptz,false,$4::text[])",
    [manager, unitVideo.assetId, currentUnitVersion.updated_at, []],
  );
  assert.equal(
    (
      await db.unsafe(
        "select count(*)::int as count from public.media_video_public_embed_config($1::uuid)",
        [unitVideo.assetId],
      )
    )[0].count,
    0,
    "Disabling external embedding immediately revokes new embed document responses.",
  );
  assert.ok(disabledRows[0].updated_at);
  const [currentPropertyVersion] = await db.unsafe(
    "select updated_at::text from public.media_assets where id=$1",
    [propertyVideo.assetId],
  );
  await db.unsafe("select public.media_video_unpublish($1::uuid,$2::uuid,$3::timestamptz,false)", [
    manager,
    propertyVideo.assetId,
    currentPropertyVersion.updated_at,
  ]);
  assert.equal(
    (
      await db.unsafe(
        "select count(*)::int as count from public.media_video_public_embed_config($1::uuid)",
        [propertyVideo.assetId],
      )
    )[0].count,
    0,
    "Unpublication immediately revokes new embed document responses.",
  );

  const controls = (
    await db.unsafe(
      "select (select relrowsecurity and relforcerowsecurity from pg_catalog.pg_class where oid='public.media_video_embed_domains'::regclass) as forced_rls,has_table_privilege('anon','public.media_video_embed_domains','select') as anon_table_read,has_table_privilege('authenticated','public.media_video_embed_domains','select') as user_table_read,has_table_privilege('service_role','public.media_video_embed_domains','select') as service_table_read,has_function_privilege('anon','public.media_video_embedding_update(uuid,uuid,timestamp with time zone,boolean,text[])','execute') as anon_write,has_function_privilege('authenticated','public.media_video_embedding_update(uuid,uuid,timestamp with time zone,boolean,text[])','execute') as user_write,has_function_privilege('anon','public.media_video_embedding_staff_config(uuid,uuid)','execute') as anon_staff,has_function_privilege('anon','public.media_video_public_embed_config(uuid)','execute') as public_player",
    )
  )[0];
  assert.deepEqual(controls, {
    forced_rls: true,
    anon_table_read: false,
    user_table_read: false,
    service_table_read: true,
    anon_write: false,
    user_write: false,
    anon_staff: false,
    public_player: true,
  });
  await assert.rejects(
    db.begin(async (tx) => {
      await tx.unsafe("set local role anon");
      return tx.unsafe("select asset_id from public.media_video_embed_domains limit 1");
    }),
    /permission denied/i,
    "Anonymous clients cannot enumerate approved embedding domains directly.",
  );
  assert.equal(
    (
      await db.unsafe(
        "select count(*)::int as count from public.media_audit_events where asset_id in ($1::uuid,$2::uuid) and action='video_external_embedding_updated'",
        [propertyVideo.assetId, unitVideo.assetId],
      )
    )[0].count,
    3,
    "Embed configuration mutations are audited.",
  );
  assert.ok(unitEnabled[0].updated_at);
  console.log(
    "PASS video embeds: SQL origin allowlists and port bounds, watermarked publication eligibility, property isolation, stale-version denial, unit/property/unpublish/disable revocation, forced RLS, service-only configuration ACLs, and audit history",
  );
}
