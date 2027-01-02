import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

async function asIdentity(db, userId, aal, action) {
  return db.begin(async (sql) => {
    await sql`set local role authenticated`;
    await sql`select set_config('request.jwt.claim.sub',${userId},true)`;
    await sql`select set_config('request.jwt.claim.aal',${aal},true)`;
    return action(sql);
  });
}

async function asMediaService(db, action) {
  return db.begin(async (sql) => {
    await sql`set local role service_role`;
    await sql`select set_config('request.jwt.claim.role','service_role',true)`;
    return action(sql);
  });
}

export async function runPropertyGalleryDatabaseCheck(
  db,
  { asUser, guest, destination, property },
) {
  const galleryManager = randomUUID();
  const aalOneManager = randomUUID();
  const otherPropertyManager = randomUUID();
  const draftProperty = randomUUID();
  const otherDraftProperty = randomUUID();

  await db`insert into auth.users(id,email_confirmed_at) values
    (${galleryManager},now()),(${aalOneManager},now()),(${otherPropertyManager},now())`;
  await db`insert into user_roles(user_id,role,property_id) values
    (${galleryManager},'staff',${draftProperty}),
    (${aalOneManager},'staff',${draftProperty}),
    (${otherPropertyManager},'admin',${otherDraftProperty})`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values
    (${galleryManager},'verified','totp'),(${aalOneManager},'verified','totp'),
    (${otherPropertyManager},'verified','totp')`;
  await db`insert into properties(id,name,slug,property_type,destination_id,timezone,currency)
    values(${draftProperty},'Gallery draft','gallery-draft','loft',${destination},'UTC','PHP'),
      (${otherDraftProperty},'Other gallery draft','gallery-other','loft',${destination},'UTC','PHP')`;
  const publicImageUrl = `https://media.example.invalid/${randomUUID()}.webp`;
  await db`insert into property_images(property_id,url,alt,sort_order)
    values(${property},${publicImageUrl},'Public property photo',0)`;

  const policyCount = (
    await db`select count(*)::int as count from pg_catalog.pg_policies
    where schemaname='public' and tablename='property_images'`
  )[0].count;
  assert.equal(policyCount, 1, "The gallery must replace every permissive legacy image policy.");
  assert.equal(
    (
      await db`select has_table_privilege('authenticated','public.property_images','insert') as allowed`
    )[0].allowed,
    false,
    "Authenticated users must not directly insert gallery rows.",
  );
  assert.equal(
    (
      await db`select has_table_privilege('authenticated','public.property_images','update') as allowed`
    )[0].allowed,
    false,
    "Authenticated users must not directly update gallery rows.",
  );
  assert.equal(
    (
      await db`select has_table_privilege('authenticated','public.property_images','delete') as allowed`
    )[0].allowed,
    false,
    "Authenticated users must not directly delete gallery rows.",
  );
  assert.equal(
    (
      await db`select has_function_privilege('authenticated',
      'public.property_gallery_finalize_upload(uuid,uuid,text,bigint,bigint,text,integer,integer,timestamptz,text,text,text,text,integer,uuid)',
      'execute') as allowed`
    )[0].allowed,
    false,
    "Untrusted authenticated callers must not invoke byte-finalization directly.",
  );
  const anonymousPublished = await db.begin(async (sql) => {
    await sql`set local role anon`;
    return sql`select id from property_images where property_id=${property}`;
  });
  assert.equal(anonymousPublished.length, 1, "Published gallery images remain publicly readable.");
  const renterRows = await asUser(
    guest,
    (sql) => sql`select id from property_images where property_id=${draftProperty}`,
  );
  assert.equal(renterRows.length, 0, "A renter cannot read an unpublished property gallery.");
  const managerRows = await asUser(
    galleryManager,
    (sql) => sql`select id from property_images where property_id=${draftProperty}`,
  );
  assert.equal(
    managerRows.length,
    0,
    "The assigned manager sees the draft before its first image exists.",
  );
  const draftImage = (
    await db`insert into property_images(property_id,url,alt,sort_order)
    values(${draftProperty},${`https://media.example.invalid/${randomUUID()}.webp`},'Draft room',0)
    returning id`
  )[0].id;
  assert.equal(
    (
      await asUser(
        galleryManager,
        (sql) => sql`select id from property_images where property_id=${draftProperty}`,
      )
    ).length,
    1,
    "A confirmed, MFA-enrolled AAL2 property staff member can read the assigned draft gallery.",
  );
  assert.equal(
    (
      await asIdentity(
        db,
        aalOneManager,
        "aal1",
        (sql) => sql`select id from property_images where property_id=${draftProperty}`,
      )
    ).length,
    0,
    "A staff session below AAL2 cannot read an unpublished gallery.",
  );
  assert.equal(
    (
      await asUser(
        otherPropertyManager,
        (sql) => sql`select id from property_images where property_id=${draftProperty}`,
      )
    ).length,
    0,
    "A manager assigned to another property cannot read the draft gallery.",
  );
  await assert.rejects(
    asUser(
      galleryManager,
      (sql) => sql`delete from property_images where property_id=${draftProperty}`,
    ),
    /permission denied/i,
    "Gallery writes must use the audited RPC rather than direct table DML.",
  );

  const currentVersion = async (propertyId) =>
    (await db`select updated_at::text as updated_at from properties where id=${propertyId}`)[0]
      .updated_at;
  const mutate = (userId, propertyId, expected, action, options = {}) =>
    asUser(userId, async (sql) => {
      const [row] = await sql`select public.manage_property_gallery(
        ${propertyId}::uuid,${expected}::timestamptz,${action}::text,
        ${options.imageId ?? null}::uuid,${options.imageIds ?? null}::uuid[],
        ${options.orderedIds ?? null}::uuid[],${options.url ?? null}::text,
        ${options.alt ?? null}::text,${options.title ?? null}::text,
        ${options.caption ?? null}::text,${options.category ?? null}::text
      ) as result`;
      return row.result;
    });

  const unsafeVersion = await currentVersion(draftProperty);
  await assert.rejects(
    mutate(galleryManager, draftProperty, unsafeVersion, "add_external", {
      url: "https://127.0.0.1/private.webp",
      alt: "Private address",
      category: "general",
    }),
    /PROPERTY_GALLERY_EXTERNAL_MEDIA_INVALID/,
    "Private-address external media must fail closed.",
  );
  await assert.rejects(
    mutate(otherPropertyManager, draftProperty, unsafeVersion, "add_external", {
      url: "https://media.example.invalid/unauthorized.webp",
      alt: "Cross property",
      category: "general",
    }),
    /FORBIDDEN/,
    "An otherwise valid staff member cannot mutate another property's gallery.",
  );

  const add = async (alt) => {
    const result = await mutate(
      galleryManager,
      draftProperty,
      await currentVersion(draftProperty),
      "add_external",
      {
        url: `https://media.example.invalid/${randomUUID()}.webp`,
        alt,
        title: `${alt} title`,
        caption: `${alt} caption`,
        category: "bedroom",
      },
    );
    assert(result.image_id, "A successful external reference returns its image identity.");
    return result.image_id;
  };
  const firstImage = await add("First synthetic gallery image");
  const secondImage = await add("Second synthetic gallery image");
  const beforeConcurrent = await currentVersion(draftProperty);
  const firstOrder = [secondImage, firstImage, draftImage];
  const secondOrder = [firstImage, secondImage, draftImage];
  const concurrent = await Promise.allSettled([
    mutate(galleryManager, draftProperty, beforeConcurrent, "reorder", {
      orderedIds: firstOrder,
    }),
    mutate(galleryManager, draftProperty, beforeConcurrent, "reorder", {
      orderedIds: secondOrder,
    }),
  ]);
  assert.equal(
    concurrent.filter((item) => item.status === "fulfilled").length,
    1,
    "Only one concurrent edit with the same gallery version may commit.",
  );
  assert.equal(
    concurrent.filter((item) => item.status === "rejected").length,
    1,
    "The stale concurrent edit must be rejected.",
  );
  const winningOrder = concurrent[0].status === "fulfilled" ? firstOrder : secondOrder;
  const ordered =
    await db`select id,sort_order from property_images where property_id=${draftProperty}
    order by sort_order`;
  assert.deepEqual(
    ordered.map((item) => item.id),
    winningOrder,
  );

  const staleVersion = beforeConcurrent;
  await assert.rejects(
    mutate(galleryManager, draftProperty, staleVersion, "update_metadata", {
      imageId: firstImage,
      alt: "Stale edit",
      category: "bedroom",
    }),
    /PROPERTY_GALLERY_STALE_VERSION/,
    "A stale metadata edit must not overwrite a concurrent gallery update.",
  );
  const metadataResult = await mutate(
    galleryManager,
    draftProperty,
    await currentVersion(draftProperty),
    "update_metadata",
    {
      imageId: firstImage,
      alt: "Updated accessible description",
      title: "Updated room title",
      caption: "Updated room caption",
      category: "interior",
    },
  );
  assert(metadataResult.updated_at);
  await mutate(galleryManager, draftProperty, await currentVersion(draftProperty), "select_cover", {
    imageId: firstImage,
  });
  await assert.rejects(
    mutate(galleryManager, draftProperty, await currentVersion(draftProperty), "remove", {
      imageIds: [firstImage],
    }),
    /PROPERTY_GALLERY_SELECT_NEW_COVER_BEFORE_REMOVAL/,
    "A current cover cannot be removed before another image is selected.",
  );
  await mutate(galleryManager, draftProperty, await currentVersion(draftProperty), "select_cover", {
    imageId: secondImage,
  });
  await mutate(galleryManager, draftProperty, await currentVersion(draftProperty), "remove", {
    imageIds: [firstImage],
  });
  assert.equal(
    (await db`select count(*)::int as count from property_images where id=${firstImage}`)[0].count,
    0,
    "A confirmed unreferenced external image is removed from the gallery.",
  );

  const sessionId = randomUUID();
  const uploadAssetId = randomUUID();
  const objectPath = `${draftProperty}/${uploadAssetId}.webp`;
  const ticketHash = "a".repeat(64);
  const expiresAt = new Date(Date.now() + 20 * 60 * 1000).toISOString();
  const begin = (userId) =>
    asUser(
      userId,
      (sql) => sql`select public.property_gallery_begin_upload(
    ${sessionId}::uuid,${draftProperty}::uuid,${objectPath}::text,'synthetic-room.webp'::text,
    'image/webp'::text,1000::bigint,${ticketHash}::text,${expiresAt}::timestamptz
  ) as id`,
    );
  await assert.rejects(begin(guest), /FORBIDDEN/, "A renter cannot start a gallery upload.");
  await begin(galleryManager);
  const claim = () =>
    asMediaService(
      db,
      (sql) => sql`select
    public.property_gallery_claim_upload_finalization(
      ${galleryManager}::uuid,${sessionId}::uuid,${ticketHash}::text
    ) as claimed`,
    );
  const claims = await Promise.all([claim(), claim()]);
  assert.deepEqual(
    claims.map((item) => item[0].claimed).sort(),
    [false, true],
    "A concurrent retry cannot claim the same upload session twice.",
  );

  const expectedAt = await currentVersion(draftProperty);
  const outputHash = "c".repeat(64);
  const finalize = (actorId, alt = "Synthetic uploaded room") =>
    asMediaService(
      db,
      (sql) => sql`select public.property_gallery_finalize_upload(
      ${actorId}::uuid,${sessionId}::uuid,${ticketHash}::text,1000::bigint,900::bigint,${outputHash}::text,
      640::integer,480::integer,${expectedAt}::timestamptz,${alt}::text,
      'Synthetic uploaded room'::text,'Sanitized synthetic fixture'::text,'bedroom'::text,
      2::integer,null::uuid
    ) as result`,
    );
  await assert.rejects(
    finalize(guest),
    /PROPERTY_GALLERY_UPLOAD_SESSION_INVALID|FORBIDDEN/,
    "A renter cannot finalize another actor's property upload.",
  );
  const finalized = (await finalize(galleryManager))[0].result;
  assert(finalized.image_id && finalized.updated_at);
  const finalizedAgain = (
    await asUser(
      galleryManager,
      (sql) => sql`select
    public.property_gallery_get_finalized_upload(
      ${sessionId}::uuid,${ticketHash}::text,'Synthetic uploaded room'::text,
      'Synthetic uploaded room'::text,'Sanitized synthetic fixture'::text,'bedroom'::text,
      2::integer,null::uuid
    ) as result`,
    )
  )[0].result;
  assert.equal(
    finalizedAgain.image_id,
    finalized.image_id,
    "A retry returns the committed image without rewriting its stored object.",
  );
  await assert.rejects(
    asUser(
      galleryManager,
      (sql) => sql`select public.property_gallery_get_finalized_upload(
      ${sessionId}::uuid,${ticketHash}::text,'Changed description'::text,
      'Synthetic uploaded room'::text,'Sanitized synthetic fixture'::text,'bedroom'::text,
      2::integer,null::uuid
    )`,
    ),
    /PROPERTY_GALLERY_FINALIZE_IDEMPOTENCY_CONFLICT/,
    "A finalized session cannot be replayed with altered metadata.",
  );
  const storedAsset = (
    await db`select a.id,a.publication_status,a.visibility,a.processing_status
    from media_upload_sessions s
    join media_assets a on a.id=s.finalized_asset_id
    where s.id=${sessionId}`
  )[0];
  assert(storedAsset, "Finalization must persist the asset referenced by its upload session.");
  const finalizedSession = (
    await db`select finalized_asset_id from media_upload_sessions where id=${sessionId}`
  )[0];
  assert.equal(storedAsset.id, finalizedSession.finalized_asset_id);
  assert.deepEqual(
    {
      publication_status: "draft",
      visibility: "private",
      processing_status: "ready",
    },
    {
      publication_status: storedAsset.publication_status,
      visibility: storedAsset.visibility,
      processing_status: storedAsset.processing_status,
    },
  );

  const otherAssetId = randomUUID();
  const otherObjectPath = `${draftProperty}/${otherAssetId}.webp`;
  await db`insert into media_assets(
    id,owner_user_id,property_id,bucket,object_path,original_filename,mime_type,file_size_bytes,
    sha256_hex,width,height,alt_text,processing_status
  ) values(${otherAssetId},${galleryManager},${draftProperty},'property-images',${otherObjectPath},
    'referenced.webp','image/webp',900,${"d".repeat(64)},640,480,'Referenced photo','ready')`;
  const referencedUrl = `/api/public/photos/${draftProperty}/${otherAssetId}.webp`;
  await db`insert into property_images(property_id,url,alt,sort_order,media_kind,media_asset_id)
    values(${draftProperty},${referencedUrl},'Referenced photo',3,'image',${otherAssetId})`;
  await db`insert into media_usage_references(
    asset_id,target_kind,property_id,slot_key,created_by
  ) values(${otherAssetId},'property',${draftProperty},'synthetic-shared-reference',${galleryManager})`;
  const referencedRow = (
    await db`select id from property_images
    where media_asset_id=${otherAssetId}`
  )[0];
  await mutate(galleryManager, draftProperty, await currentVersion(draftProperty), "remove", {
    imageIds: [referencedRow.id],
  });
  const retainedAsset = (
    await db`select publication_status from media_assets where id=${otherAssetId}`
  )[0];
  assert.equal(
    retainedAsset.publication_status,
    "draft",
    "Gallery removal must preserve an asset referenced by another active media record.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references where asset_id=${otherAssetId}`
    )[0].count,
    1,
  );

  const purgeAssetId = randomUUID();
  const purgePath = `${draftProperty}/${purgeAssetId}.webp`;
  await db`insert into media_assets(
    id,owner_user_id,property_id,bucket,object_path,original_filename,mime_type,file_size_bytes,
    sha256_hex,width,height,alt_text,processing_status
  ) values(${purgeAssetId},${galleryManager},${draftProperty},'property-images',${purgePath},
    'unreferenced.webp','image/webp',900,${"e".repeat(64)},640,480,'Unreferenced photo','ready')`;
  const purgeUrl = `/api/public/photos/${draftProperty}/${purgeAssetId}.webp`;
  await db`insert into property_images(property_id,url,alt,sort_order,media_kind,media_asset_id)
    values(${draftProperty},${purgeUrl},'Unreferenced photo',4,'image',${purgeAssetId})`;
  const purgeRow = (
    await db`select id from property_images where media_asset_id=${purgeAssetId}`
  )[0];
  const removeResult = await mutate(
    galleryManager,
    draftProperty,
    await currentVersion(draftProperty),
    "remove",
    {
      imageIds: [purgeRow.id],
    },
  );
  assert.equal(
    removeResult.purge_job_ids.length,
    1,
    "An unreferenced asset is archived and queued for storage cleanup.",
  );
  assert.equal(
    (await db`select publication_status from media_assets where id=${purgeAssetId}`)[0]
      .publication_status,
    "archived",
  );
  await assert.rejects(
    db`insert into media_usage_references(asset_id,target_kind,property_id,slot_key,created_by)
      values(${purgeAssetId},'property',${draftProperty},'late-reference',${galleryManager})`,
    /PROPERTY_GALLERY_ASSET_UNAVAILABLE/,
    "An archived asset cannot acquire a new reference while storage cleanup is pending.",
  );

  await db`update properties set status='published' where id=${draftProperty}`;
  assert.deepEqual(
    (
      await db`select publication_status,visibility from media_assets
      where id=(select finalized_asset_id from media_upload_sessions where id=${sessionId})`
    )[0],
    { publication_status: "published", visibility: "published" },
    "Publishing a property publishes only its linked, ready gallery asset.",
  );
  assert(
    (
      await db`select count(*)::int as count from property_gallery_audit_events
    where property_id=${draftProperty}`
    )[0].count >= 8,
    "Gallery mutations and upload lifecycle steps are audited.",
  );
  console.log(
    "PASS disposable property-gallery database contract: legacy-policy removal, public/draft RLS, AAL2 and property isolation, direct-DML denial, stale/concurrent edits, upload claims/idempotency, cover/order/metadata, reference-safe purge and publication sync",
  );
}
