import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const watermarkSha = "65b2deabc2027c3f5c6e95c64c43ef3b712174ffeb7829197c3a0e4c75dd701c";
const caption = "WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nA quiet synthetic room tour.\n";

export async function runVideoPublicationDatabaseCheck(
  db,
  { asUser, destination, property, unit },
) {
  const manager = randomUUID();
  const unauthorized = randomUUID();
  await db`insert into auth.users(id,email,email_confirmed_at) values
    (${manager},${`${manager}@example.invalid`},clock_timestamp()),
    (${unauthorized},${`${unauthorized}@example.invalid`},clock_timestamp())`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values
    (${manager},'verified','totp'),(${unauthorized},'verified','totp')`;
  await db`insert into public.user_roles(user_id,role,property_id)
    values(${manager},'staff',${property})`;
  await db`update public.properties set status='published' where id=${property}`;

  const galleryImageSessionId = randomUUID();
  const galleryImageAssetId = randomUUID();
  const galleryImageObjectPath = `${property}/${galleryImageAssetId}.png`;
  const galleryImageTicketHash = createHash("sha256")
    .update(`video-publication-gallery-image:${galleryImageSessionId}`)
    .digest("hex");
  await db`insert into public.media_upload_sessions(
    id,actor_user_id,purpose,property_id,bucket,object_path,original_filename,mime_type,
    expected_size_bytes,token_sha256_hex,status,expires_at
  ) values (
    ${galleryImageSessionId},${manager},'property-image',${property},'property-images',
    ${galleryImageObjectPath},'synthetic-post-proposal-041.png','image/png',
    128,${galleryImageTicketHash},'uploaded',clock_timestamp()+interval '10 minutes'
  )`;
  const galleryImageExpectedVersion = (
    await db`select updated_at::text as updated_at from public.properties where id=${property}`
  )[0].updated_at;
  const finalizedGalleryImage = await db.begin(async (tx) => {
    await tx`set local role service_role`;
    await tx`select set_config('request.jwt.claim.role','service_role',true)`;
    return tx`select public.property_gallery_finalize_upload(
      ${manager}::uuid,${galleryImageSessionId}::uuid,${galleryImageTicketHash}::text,
      128::bigint,96::bigint,${"d".repeat(64)}::text,1::integer,1::integer,
      ${galleryImageExpectedVersion}::timestamptz,'Synthetic gallery image'::text,
      'Synthetic gallery image'::text,'Post-publication proposal regression'::text,
      'interior'::text,0::integer,null::uuid
    ) as result`;
  });
  const galleryImageId = finalizedGalleryImage[0].result.image_id;
  assert.ok(
    galleryImageId,
    "A verified property image must finalize after video publication narrows its slot index.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count
        from public.property_images i
        join public.media_usage_references r on r.asset_id=i.media_asset_id
        where i.id=${galleryImageId} and r.target_kind='property'
          and r.property_id=${property} and r.slot_key='property-image:'||i.id::text`
    )[0].count,
    1,
    "Property image finalization maintains its canonical media reference after Proposal 041 changes the partial unique index.",
  );

  assert.equal(
    (
      await db`select c.relrowsecurity as enabled from pg_catalog.pg_class c
        where c.oid='public.media_video_caption_tracks'::regclass`
    )[0].enabled,
    true,
    "Caption contents remain behind row-level security.",
  );
  const privileges = (
    await db`select
      has_table_privilege('anon','public.media_video_caption_tracks','select') as anon_read,
      has_table_privilege('authenticated','public.media_video_caption_tracks','select') as user_read,
      has_function_privilege('anon','public.media_video_publish(uuid,uuid,timestamp with time zone,boolean)','execute') as anon_publish,
      has_function_privilege('authenticated','public.media_video_publish(uuid,uuid,timestamp with time zone,boolean)','execute') as user_publish,
      has_function_privilege('anon','public.media_video_public_gallery(uuid,uuid)','execute') as public_gallery,
      has_function_privilege('anon','public.media_video_public_gallery_all(uuid)','execute') as public_gallery_all,
      has_function_privilege('service_role','public.media_video_publish(uuid,uuid,timestamp with time zone,boolean)','execute') as service_publish,
      has_function_privilege('anon','public.media_video_save_caption(uuid,uuid,uuid,integer,text,text,boolean,text,text,integer)','execute') as anon_caption_write,
      has_function_privilege('authenticated','public.media_video_save_caption(uuid,uuid,uuid,integer,text,text,boolean,text,text,integer)','execute') as user_caption_write,
      has_function_privilege('anon','public.media_video_public_delivery(uuid,text)','execute') as direct_delivery`
  )[0];
  assert.deepEqual(privileges, {
    anon_read: false,
    user_read: false,
    anon_publish: false,
    user_publish: false,
    public_gallery: true,
    public_gallery_all: true,
    service_publish: true,
    anon_caption_write: false,
    user_caption_write: false,
    direct_delivery: false,
  });
  await assert.rejects(
    asUser(manager, (sql) => sql`select id from public.media_video_caption_tracks`),
    /permission denied/i,
    "Authenticated users cannot read private caption records directly.",
  );

  async function createReadyAsset({
    unitId = null,
    title,
    propertyId = property,
    ownerId = manager,
  }) {
    const assetId = randomUUID();
    const sourceHash = createHash("sha256").update(assetId).digest("hex");
    const path = `${propertyId}${unitId ? `/units/${unitId}` : ""}/${assetId}.webm`;
    await db`insert into public.media_assets(
      id,owner_user_id,property_id,unit_id,bucket,object_path,original_filename,mime_type,
      file_size_bytes,sha256_hex,width,height,duration_ms,title,processing_status,publication_status,visibility
    ) values (
      ${assetId},${ownerId},${propertyId},${unitId},'property-images',${path},${`${assetId}.webm`},
      'video/webm',128,${sourceHash},320,180,2000,${title},'ready','draft','private'
    )`;
    const jobId = randomUUID();
    await db`insert into public.media_processing_jobs(
      id,asset_id,job_type,status,idempotency_key,attempts,result_metadata
    ) values (
      ${jobId},${assetId},'inspect','complete',${`video-inspect:${assetId}`},1,
      ${db.json({
        watermark: {
          profile: "my-urban-staycation-favicon-v1",
          asset_sha256_hex: watermarkSha,
          position: "bottom-right",
          opacity: "0.84",
          size_ratio: "0.2",
          safe_margin_ratio: "0.035",
        },
        processing_profile: "v2-watermarked-favicon",
      })}::jsonb
    )`;
    await db`insert into public.media_usage_references(
      asset_id,target_kind,property_id,unit_id,slot_key,created_by
    ) values (
      ${assetId},${unitId ? "unit" : "property"},${propertyId},${unitId},
      ${unitId ? "unit-video" : "property-video"},${ownerId}
    )`;
    const prefix = `${property}/${unitId ? `units/${unitId}/` : ""}video-derivatives/v2/${assetId}/${sourceHash}/`;
    for (const [variant, filename, mimeType] of [
      ["video-stream", "video.webm", "video/webm"],
      ["video-poster", "poster.jpg", "image/jpeg"],
      ["thumbnail", "thumbnail.jpg", "image/jpeg"],
    ]) {
      await db`insert into public.media_derivatives(
        asset_id,variant,bucket,object_path,mime_type,file_size_bytes,sha256_hex,width,height,duration_ms
      ) values (
        ${assetId},${variant},'property-images',${prefix + filename},${mimeType},128,
        ${"b".repeat(64)},${variant === "video-stream" ? 320 : 128},
        ${variant === "video-stream" ? 180 : 72},${variant === "video-stream" ? 2000 : null}
      )`;
    }
    return { assetId, sourceHash };
  }

  const { assetId } = await createReadyAsset({ title: "Synthetic publication fixture" });
  const invalidWatermarkAsset = await createReadyAsset({
    title: "Synthetic invalid watermark publication fixture",
  });
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_usage_references
        where property_id=${property} and target_kind='property' and slot_key='property-video'
          and asset_id in (${assetId}::uuid,${invalidWatermarkAsset.assetId}::uuid)`
    )[0].count,
    2,
    "A property video gallery supports multiple assets in its stable video slot.",
  );
  await assert.rejects(
    db.begin(async (tx) => {
      await tx`insert into public.media_usage_references(
        asset_id,target_kind,property_id,unit_id,slot_key,created_by
      ) values(${assetId},'property',${property},null,'qa-singleton-slot',${manager})`;
      await tx`insert into public.media_usage_references(
        asset_id,target_kind,property_id,unit_id,slot_key,created_by
      ) values(${invalidWatermarkAsset.assetId},'property',${property},null,'qa-singleton-slot',${manager})`;
    }),
    /unique constraint/i,
    "Property media slots other than property-video remain unique.",
  );
  await db`update public.media_processing_jobs set result_metadata=jsonb_set(
      result_metadata,'{watermark,asset_sha256_hex}',${db.json("0".repeat(64))}::jsonb)
    where asset_id=${invalidWatermarkAsset.assetId} and job_type='inspect'`;
  assert.equal(
    (
      await db`select public.media_video_asset_has_verified_derivatives(
        ${invalidWatermarkAsset.assetId}::uuid) as verified`
    )[0].verified,
    false,
    "A derivative whose recorded brand asset digest differs from the approved watermark is not publishable.",
  );
  await assert.rejects(
    db`select public.media_video_publish(
      ${manager}::uuid,${invalidWatermarkAsset.assetId}::uuid,
      (select updated_at from public.media_assets where id=${invalidWatermarkAsset.assetId}),false)`,
    /VIDEO_PUBLICATION_WATERMARKED_DERIVATIVE_REQUIRED/,
    "Publication rejects a ready asset when the persisted watermark verification metadata is invalid.",
  );
  await db`update public.media_processing_jobs set result_metadata=jsonb_set(
      result_metadata,'{watermark,asset_sha256_hex}',${db.json(watermarkSha)}::jsonb)
    where asset_id=${invalidWatermarkAsset.assetId} and job_type='inspect'`;
  await db`update public.media_usage_references set position=1
    where asset_id=${invalidWatermarkAsset.assetId} and slot_key='property-video'`;
  const [{ updated_at: firstPropertyVideoAt }] = await db`select public.media_video_publish(
    ${manager}::uuid,${assetId}::uuid,
    (select updated_at from public.media_assets where id=${assetId}),false
  )::text as updated_at`;
  const [{ updated_at: secondPropertyVideoAt }] = await db`select public.media_video_publish(
    ${manager}::uuid,${invalidWatermarkAsset.assetId}::uuid,
    (select updated_at from public.media_assets where id=${invalidWatermarkAsset.assetId}),false
  )::text as updated_at`;
  const multiplePropertyVideos = await db`select asset_id,"position"
    from public.media_video_public_gallery(${property}::uuid,null::uuid)`;
  assert.deepEqual(
    multiplePropertyVideos.map((row) => [row.asset_id, row.position]),
    [
      [assetId, 0],
      [invalidWatermarkAsset.assetId, 1],
    ],
    "The published property video gallery returns multiple assets in saved order.",
  );
  await db`select public.media_video_unpublish(
    ${manager}::uuid,${invalidWatermarkAsset.assetId}::uuid,${secondPropertyVideoAt},false)`;
  await db`select public.media_video_unpublish(
    ${manager}::uuid,${assetId}::uuid,${firstPropertyVideoAt},false)`;
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_public_delivery(
        ${assetId}::uuid,'video-stream')`
    )[0].count,
    0,
    "A draft video has no public delivery record.",
  );
  await assert.rejects(
    db`select public.media_video_publish(
      ${unauthorized}::uuid,${assetId}::uuid,
      (select updated_at from public.media_assets where id=${assetId}),false)`,
    /VIDEO_PUBLICATION_FORBIDDEN/,
    "An unrelated authenticated identity cannot publish another property's video.",
  );
  const otherProperty = randomUUID();
  const otherPropertyManager = randomUUID();
  await db`insert into auth.users(id,email_confirmed_at) values
    (${otherPropertyManager},clock_timestamp())`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values
    (${otherPropertyManager},'verified','totp')`;
  await db`insert into public.user_roles(user_id,role,property_id)
    values(${otherPropertyManager},'admin',${otherProperty})`;
  await db`insert into public.properties(id,name,slug,property_type,destination_id,timezone,currency)
    values(${otherProperty},'Video publication isolation fixture',
      ${`video-pub-${otherProperty.slice(0, 8)}`},'loft',${destination},'UTC','PHP')`;
  await assert.rejects(
    db`select public.media_video_publish(
      ${otherPropertyManager}::uuid,${assetId}::uuid,
      (select updated_at from public.media_assets where id=${assetId}),false)`,
    /VIDEO_PUBLICATION_FORBIDDEN/,
    "A manager from another property cannot publish this property's video.",
  );
  const validCaption = (
    await db`select track_id,version from public.media_video_save_caption(
      ${manager}::uuid,${assetId}::uuid,null::uuid,0,'en','English',true,
      ${caption},${createHash("sha256").update(caption).digest("hex")},1)`
  )[0];
  assert.equal(validCaption.version, 1);
  const replacementCaption = "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nA calm room overview.\n";
  const replacedCaption = (
    await db`select track_id,version from public.media_video_save_caption(
      ${manager}::uuid,${assetId}::uuid,${validCaption.track_id}::uuid,1,'en','English captions',true,
      ${replacementCaption},${createHash("sha256").update(replacementCaption).digest("hex")},1)`
  )[0];
  assert.deepEqual(replacedCaption, { track_id: validCaption.track_id, version: 2 });
  const secondaryCaption = "WEBVTT\n\n00:00:00.000 --> 00:00:01.250\nUne chambre paisible.\n";
  const secondaryTrack = (
    await db`select track_id,version from public.media_video_save_caption(
      ${manager}::uuid,${assetId}::uuid,null::uuid,0,'fr','Français',false,
      ${secondaryCaption},${createHash("sha256").update(secondaryCaption).digest("hex")},1)`
  )[0];
  assert.equal(secondaryTrack.version, 1);
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_caption_tracks
        where asset_id=${assetId} and is_default`
    )[0].count,
    1,
    "Only one language track may be the default caption.",
  );
  await assert.rejects(
    db`select public.media_video_save_caption(
      ${manager}::uuid,${assetId}::uuid,${validCaption.track_id}::uuid,0,'en','English',true,
      ${caption},${createHash("sha256").update(caption).digest("hex")},1)`,
    /VIDEO_CAPTION_STALE_VERSION/,
    "Caption replacement rejects stale versions.",
  );
  await assert.rejects(
    db`insert into public.media_video_caption_tracks(
      asset_id,language_tag,label,webvtt_content,sha256_hex,cue_count,created_by
      ) values (${assetId},'fr','French',${caption.replace("quiet", "<script>bad()</script>")},${"c".repeat(64)},1,${manager})`,
    /check constraint/i,
    "Caption table checks reject unsupported WebVTT blocks even on direct inserts.",
  );
  const unsafeAngleCaption = "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nRaw > marker.\n";
  await assert.rejects(
    db`select public.media_video_save_caption(
      ${manager}::uuid,${assetId}::uuid,null::uuid,0,'de','Deutsch',false,
      ${unsafeAngleCaption},${createHash("sha256").update(unsafeAngleCaption).digest("hex")},1)`,
    /VIDEO_CAPTION_CONTENT_INVALID/,
    "Caption RPC rejects a raw angle bracket while accepting the WebVTT timing delimiter.",
  );
  const removedTrack = await db`select public.media_video_remove_caption(
    ${manager}::uuid,${assetId}::uuid,${secondaryTrack.track_id}::uuid,1) as removed`;
  assert.equal(removedTrack[0].removed, true);
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_caption_tracks
        where asset_id=${assetId} and language_tag='fr'`
    )[0].count,
    0,
    "Authorized removal deletes only the selected versioned caption track.",
  );

  const [{ updated_at: publishedAt }] = await db`select public.media_video_publish(
    ${manager}::uuid,${assetId}::uuid,
    (select updated_at from public.media_assets where id=${assetId}),true)::text as updated_at`;
  const publicDelivery = await db`select bucket,object_path,mime_type
    from public.media_video_public_delivery(${assetId}::uuid,'video-stream')`;
  assert.equal(publicDelivery.length, 1);
  assert.match(publicDelivery[0].object_path, /video-derivatives\/v2\//);
  const unitAsset = await createReadyAsset({
    unitId: unit,
    title: "Synthetic unit publication fixture",
  });
  const [{ updated_at: unitPublishedAt }] = await db`select public.media_video_publish(
    ${manager}::uuid,${unitAsset.assetId}::uuid,
    (select updated_at from public.media_assets where id=${unitAsset.assetId}),false
  )::text as updated_at`;
  const allPublicVideos = await db`select asset_id,property_id,unit_id
    from public.media_video_public_gallery_all(${property}::uuid)`;
  assert.deepEqual(
    allPublicVideos.map((row) => [row.asset_id, row.property_id, row.unit_id]),
    [
      [assetId, property, null],
      [unitAsset.assetId, property, unit],
    ],
    "One property-scoped query returns published property and active-unit videos only.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_public_gallery_all(
        ${otherProperty}::uuid)`
    )[0].count,
    0,
    "A different property identifier cannot enumerate this property's published videos.",
  );
  const publicGallery = await db`select asset_id,muted_autoplay,caption_tracks
    from public.media_video_public_gallery(${property}::uuid,null::uuid)`;
  assert.equal(publicGallery.length, 1);
  assert.equal(publicGallery[0].asset_id, assetId);
  assert.equal(publicGallery[0].muted_autoplay, true);
  const scopedUnitGallery = await db`select asset_id
    from public.media_video_public_gallery(${property}::uuid,${unit}::uuid)`;
  assert.deepEqual(
    scopedUnitGallery.map((row) => row.asset_id),
    [unitAsset.assetId],
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_public_gallery(
        ${property}::uuid,${randomUUID()}::uuid)`
    )[0].count,
    0,
    "A unit-scoped gallery cannot enumerate videos assigned to another unit.",
  );
  await db`select public.media_video_unpublish(
    ${manager}::uuid,${unitAsset.assetId}::uuid,${unitPublishedAt},false)`;
  assert.equal(
    (
      await db`select count(*)::int as count
        from public.media_video_public_gallery_all(${property}::uuid)`
    )[0].count,
    1,
    "Unpublished unit videos are immediately removed from the public property catalog.",
  );
  assert.equal(publicGallery[0].caption_tracks[0].track_id, validCaption.track_id);
  const publicCaption = await db`select webvtt_content
    from public.media_video_public_caption_content(${assetId}::uuid,${validCaption.track_id}::uuid)`;
  assert.equal(publicCaption[0].webvtt_content, replacementCaption);
  const replacementAsset = await createReadyAsset({ title: "Synthetic replacement video" });
  const foreignPropertyAsset = await createReadyAsset({
    title: "Synthetic cross-property replacement fixture",
    propertyId: otherProperty,
    ownerId: otherPropertyManager,
  });
  await assert.rejects(
    db`select * from public.media_video_replace(
      ${manager}::uuid,${assetId}::uuid,${publishedAt},${foreignPropertyAsset.assetId}::uuid,
      (select updated_at from public.media_assets where id=${foreignPropertyAsset.assetId}),false)`,
    /VIDEO_REPLACEMENT_FORBIDDEN/,
    "A replacement asset from another property cannot cross the tenant boundary.",
  );
  await assert.rejects(
    db`select * from public.media_video_replace(
      ${manager}::uuid,${assetId}::uuid,${new Date(0).toISOString()}::timestamptz,${replacementAsset.assetId}::uuid,
      (select updated_at from public.media_assets where id=${replacementAsset.assetId}),false)`,
    /VIDEO_REPLACEMENT_STALE_VERSION/,
    "An incorrect expected version cannot replace the published video.",
  );
  const replacementResult = (
    await db`select old_updated_at::text,new_updated_at::text from public.media_video_replace(
      ${manager}::uuid,${assetId}::uuid,${publishedAt},${replacementAsset.assetId}::uuid,
      (select updated_at from public.media_assets where id=${replacementAsset.assetId}),true)`
  )[0];
  assert.notEqual(replacementResult.old_updated_at, publishedAt);
  await assert.rejects(
    db`select * from public.media_video_replace(
      ${manager}::uuid,${assetId}::uuid,${publishedAt},${replacementAsset.assetId}::uuid,
      ${replacementResult.new_updated_at}::timestamptz,true)`,
    /VIDEO_REPLACEMENT_STALE_VERSION/,
    "Replaying an already completed atomic replacement with its prior version cannot switch publication twice.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_public_delivery(
        ${assetId}::uuid,'video-stream')`
    )[0].count,
    0,
    "Atomic replacement immediately stops new public delivery of the previous video.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_public_delivery(
        ${replacementAsset.assetId}::uuid,'video-stream')`
    )[0].count,
    1,
    "Atomic replacement makes the verified new derivative available in the same committed transaction.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_staff_list(
        ${manager}::uuid,${property}::uuid,null::uuid)
        where asset_id=${assetId} and watermark_verified`
    )[0].count,
    1,
    "Staff catalog reads expose only the verified publication metadata for the authorized property.",
  );
  const usageReferences = (
    await db`select usage_references from public.media_video_staff_list(
      ${manager}::uuid,${property}::uuid,null::uuid) where asset_id=${replacementAsset.assetId}`
  )[0].usage_references;
  assert.deepEqual(usageReferences, [
    { target_kind: "property", unit_id: null, slot_key: "property-video", position: 0 },
  ]);
  await assert.rejects(
    db`select public.media_video_unpublish(
      ${manager}::uuid,${assetId}::uuid,${publishedAt},false)`,
    /VIDEO_UNPUBLICATION_STALE_VERSION/,
    "A stale action against the previous replacement version is rejected.",
  );
  await assert.rejects(
    db`select public.media_video_unpublish(${unauthorized}::uuid,${assetId}::uuid,${publishedAt},false)`,
    /VIDEO_UNPUBLICATION_FORBIDDEN/,
    "An unrelated authenticated identity cannot revoke or mutate another property's publication.",
  );
  const [{ updated_at: unpublishedAt }] = await db`select public.media_video_unpublish(
    ${manager}::uuid,${replacementAsset.assetId}::uuid,${replacementResult.new_updated_at},false
  )::text as updated_at`;
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_public_delivery(
        ${replacementAsset.assetId}::uuid,'video-stream')`
    )[0].count,
    0,
    "Unpublishing revokes subsequent public media authorization.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_public_caption_content(
        ${assetId}::uuid,${validCaption.track_id}::uuid)`
    )[0].count,
    0,
    "Caption content is no longer public after unpublication.",
  );
  assert.notEqual(unpublishedAt, publishedAt);

  await db`update public.properties set status='draft' where id=${property}`;
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_video_public_gallery_all(
        ${property}::uuid)`
    )[0].count,
    0,
    "Unpublishing a property immediately removes all of its videos from new public authorization.",
  );
  await db`update public.properties set status='published' where id=${property}`;

  const inactiveAsset = await createReadyAsset({ unitId: unit, title: "Inactive unit fixture" });
  await db`update public.units set is_active=false where id=${unit}`;
  await assert.rejects(
    db`select public.media_video_publish(${manager}::uuid,${inactiveAsset.assetId}::uuid,
      (select updated_at from public.media_assets where id=${inactiveAsset.assetId}),false)`,
    /VIDEO_PUBLICATION_UNIT_INACTIVE/,
    "Inactive units cannot expose new video playback.",
  );
  await db`update public.units set is_active=true where id=${unit}`;
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_audit_events
        where asset_id=${assetId} and action in (
          'video_published','video_unpublished','video_replaced',
          'video_caption_saved','video_caption_removed')`
    )[0].count,
    8,
    "Caption creation, replacement, removal, publication and unpublication are audited without caption text.",
  );
  console.log(
    "PASS video publication: watermark gate, draft privacy, property authorization, stale-state rejection, AAL2-facing service-only ACLs, caption validation and persistence, public listing, unpublish revocation, inactive-unit denial, and audit history",
  );
}
