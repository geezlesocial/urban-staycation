import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function runUnitMediaDatabaseCheck(db, { asUser, destination, property }) {
  const manager = randomUUID();
  const otherManager = randomUUID();
  const noMfaManager = randomUUID();
  const otherProperty = randomUUID();
  const unit = randomUUID();
  const otherUnit = randomUUID();
  const draftProperty = randomUUID();
  const draftUnit = randomUUID();
  await db`insert into units(id,property_id,name,base_price_minor)
    values(${unit},${property},'Synthetic unit media fixture',10000)`;
  await db`insert into auth.users(id,email_confirmed_at) values
    (${manager},now()),(${otherManager},now()),(${noMfaManager},now())`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values
    (${manager},'verified','totp'),(${otherManager},'verified','totp')`;
  await db`insert into properties(id,name,slug,property_type,destination_id,timezone,currency,status)
    values(${otherProperty},'Unit media second property',${`unit-media-${otherProperty.slice(0, 8)}`},'loft',${destination},'UTC','PHP','published')`;
  await db`insert into units(id,property_id,name,base_price_minor) values
    (${otherUnit},${otherProperty},'Other property unit',10000)`;
  await db`insert into properties(id,name,slug,property_type,destination_id,timezone,currency,status)
    values(${draftProperty},'Unit media draft property',${`unit-draft-${draftProperty.slice(0, 8)}`},
      'loft',${destination},'UTC','PHP','draft')`;
  await db`insert into units(id,property_id,name,base_price_minor)
    values(${draftUnit},${draftProperty},'Private draft unit',10000)`;
  await db`insert into public.user_roles(user_id,role,property_id) values
    (${manager},'staff',${property}),(${otherManager},'staff',${otherProperty}),
    (${noMfaManager},'staff',${property})`;
  const assetA = randomUUID();
  const assetB = randomUUID();
  const parentAsset = randomUUID();
  const foreignAsset = randomUUID();
  const draftAsset = randomUUID();
  const operationalAsset = randomUUID();
  const assetRow = (id, propertyId, unitId, fileName, title) => db`insert into media_assets(
      id,owner_user_id,property_id,unit_id,bucket,object_path,original_filename,mime_type,file_size_bytes,
      sha256_hex,width,height,alt_text,title,category,processing_status,publication_status,visibility
    ) values(${id},${manager},${propertyId},${unitId},'property-images',${fileName},${`${title}.webp`},
      'image/webp',120,${"a".repeat(64)},120,80,${title},${title},'interior','ready','published','published')`;
  await assetRow(
    assetA,
    property,
    unit,
    `${property}/units/${unit}/${assetA}.webp`,
    "Synthetic unit one",
  );
  await assetRow(
    assetB,
    property,
    unit,
    `${property}/units/${unit}/${assetB}.webp`,
    "Synthetic unit two",
  );
  await assetRow(
    parentAsset,
    property,
    null,
    `${property}/${parentAsset}.webp`,
    "Parent property asset",
  );
  await assetRow(
    foreignAsset,
    otherProperty,
    otherUnit,
    `${otherProperty}/units/${otherUnit}/${foreignAsset}.webp`,
    "Other property asset",
  );
  await assetRow(
    draftAsset,
    draftProperty,
    draftUnit,
    `${draftProperty}/units/${draftUnit}/${draftAsset}.webp`,
    "Private draft unit image",
  );
  await assetRow(
    operationalAsset,
    property,
    unit,
    `${property}/units/${unit}/${operationalAsset}.webp`,
    "Restricted unit operations attachment",
  );
  await db`update media_assets set publication_status='draft',visibility='private' where id=${draftAsset}`;
  await db`insert into media_usage_references(
    asset_id,target_kind,property_id,unit_id,slot_key,alt_text,created_by
  ) values(${draftAsset},'unit',${draftProperty},${draftUnit},'unit-gallery','Private draft image',${manager})`;
  await db`insert into media_usage_references(
    asset_id,target_kind,property_id,unit_id,slot_key,alt_text,created_by
  ) values(${operationalAsset},'unit',${property},${unit},'unit-operations','Restricted attachment',${manager})`;

  const mutate = (userId, unitId, version, action, values = {}) =>
    asUser(
      userId,
      (sql) => sql`select public.unit_gallery_manage(
      ${unitId}::uuid,${version}::integer,${action}::text,
      ${values.assetId ?? null}::uuid,${values.assetIds ?? null}::uuid[],
      ${values.orderedAssetIds ?? null}::uuid[],${values.position ?? null}::integer,
      ${values.title ?? null}::text,${values.category ?? null}::text,
      ${values.alt ?? null}::text,${values.caption ?? null}::text) as result`,
    );
  const version = async (unitId) =>
    (await db`select media_gallery_version from units where id=${unitId}`)[0].media_gallery_version;

  assert.equal(
    (
      await db`select has_table_privilege('authenticated','public.media_usage_references','select') as allowed`
    )[0].allowed,
    false,
    "Browser roles cannot read canonical references directly.",
  );
  await assert.rejects(
    mutate(manager, unit, await version(unit), "attach", {
      assetId: foreignAsset,
      position: 0,
      alt: "Foreign asset",
      category: "general",
    }),
    /UNIT_GALLERY_ASSET_UNAVAILABLE/,
    "A unit cannot attach media owned by another property.",
  );
  await assert.rejects(
    mutate(randomUUID(), unit, await version(unit), "attach", {
      assetId: assetA,
      position: 0,
      alt: "Unauthorized",
      category: "general",
    }),
    /FORBIDDEN/,
    "A renter without scoped staff permission cannot manage unit media.",
  );
  const initialVersion = await version(unit);
  const noMfaMutation = (user, aal) =>
    asUser(
      user,
      (sql) => sql`select public.unit_gallery_manage(
      ${unit}::uuid,${initialVersion}::integer,'select_cover'::text,
      ${assetA}::uuid,null::uuid[],null::uuid[],null::integer,
      null::text,null::text,null::text,null::text)`,
      aal,
    );
  await assert.rejects(
    noMfaMutation(noMfaManager, "aal2"),
    /FORBIDDEN/,
    "A scoped staff identity without a verified MFA factor cannot manage unit media.",
  );
  await assert.rejects(
    noMfaMutation(manager, "aal1"),
    /FORBIDDEN/,
    "An enrolled staff identity without a fresh AAL2 session cannot manage unit media.",
  );
  await assert.rejects(
    asUser(
      manager,
      (sql) => sql`insert into media_usage_references(
      asset_id,target_kind,property_id,unit_id,slot_key,created_by
    ) values(${assetA},'unit',${property},${unit},'unit-gallery',${manager})`,
    ),
    /permission denied/i,
    "Unit references can only be changed through audited RPCs.",
  );

  await mutate(manager, unit, await version(unit), "attach", {
    assetId: assetA,
    position: 0,
    title: "Room A",
    category: "bedroom",
    alt: "Bedroom with window",
    caption: "North side",
  });
  await mutate(manager, unit, await version(unit), "attach", {
    assetId: assetB,
    position: 1,
    title: "Room B",
    category: "bathroom",
    alt: "Private bathroom",
  });
  await mutate(manager, unit, await version(unit), "attach", {
    assetId: parentAsset,
    position: 2,
    title: "Shared property image",
    category: "general",
    alt: "Property amenity",
  });
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references
      where target_kind='unit' and slot_key='unit-gallery' and unit_id=${unit}`
    )[0].count,
    3,
    "Unit-specific and same-property media reuse create durable references without copying assets.",
  );
  await mutate(manager, unit, await version(unit), "attach", {
    assetId: assetA,
    position: 3,
    title: "Room A",
    category: "bedroom",
    alt: "Bedroom with window",
  });
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references
      where target_kind='unit' and slot_key='unit-gallery' and unit_id=${unit} and asset_id=${assetA}`
    )[0].count,
    1,
    "Attaching the same asset twice does not duplicate a durable reference.",
  );
  const managerRows = await asUser(
    manager,
    (sql) => sql`select asset_id,position,is_cover,public_url from unit_gallery_items(${unit})`,
  );
  assert.equal(managerRows.length, 3);
  assert(
    managerRows.every((row) => row.is_cover === false),
    "Gallery items without a selected cover must return explicit false, never SQL NULL.",
  );
  assert.equal(
    managerRows.some((row) => row.asset_id === operationalAsset),
    false,
    "Unit operations references cannot leak into the guest image gallery.",
  );
  assert.equal(
    managerRows.some((row) => row.asset_id === parentAsset),
    true,
  );
  const publicRows = await db.begin(async (sql) => {
    await sql`set local role anon`;
    return sql`select asset_id,position,public_url from unit_gallery_items(${unit})`;
  });
  assert.equal(
    publicRows.length,
    3,
    "Published active unit images are publicly readable through the safe RPC.",
  );
  assert(publicRows.every((row) => typeof row.public_url === "string"));
  const draftRows = await db.begin(async (sql) => {
    await sql`set local role anon`;
    return sql`select asset_id,public_url from unit_gallery_items(${draftUnit})`;
  });
  assert.equal(draftRows.length, 0, "Unpublished unit media is hidden from anonymous callers.");
  const draftAssetRoute = await db.begin(async (sql) => {
    await sql`set local role anon`;
    return sql`select object_path from unit_gallery_public_asset(${draftUnit},${`${draftAsset}.webp`})`;
  });
  assert.equal(draftAssetRoute.length, 0, "The public unit image resolver rejects draft assets.");
  await db`update properties set status='published' where id=${draftProperty}`;
  assert.deepEqual(
    (await db`select publication_status,visibility from media_assets where id=${draftAsset}`)[0],
    { publication_status: "published", visibility: "published" },
    "Publishing a property safely publishes its ready, unarchived unit assets.",
  );
  const publishedDraftRows = await db.begin(async (sql) => {
    await sql`set local role anon`;
    return sql`select asset_id,public_url from unit_gallery_items(${draftUnit})`;
  });
  assert.equal(publishedDraftRows.length, 1);
  assert(publishedDraftRows[0].public_url);
  await db`update properties set status='draft' where id=${draftProperty}`;
  assert.deepEqual(
    (await db`select publication_status,visibility from media_assets where id=${draftAsset}`)[0],
    { publication_status: "draft", visibility: "private" },
    "Unpublishing the parent property returns unit media to private draft state.",
  );
  const publicAsset = await db.begin(async (sql) => {
    await sql`set local role anon`;
    return sql`select object_path from unit_gallery_public_asset(${unit},${`${assetA}.webp`})`;
  });
  assert.equal(publicAsset.length, 1, "The published route can resolve an attached unit image.");

  const current = await version(unit);
  const competing = await Promise.allSettled([
    mutate(manager, unit, current, "reorder", { orderedAssetIds: [assetB, assetA, parentAsset] }),
    mutate(manager, unit, current, "reorder", { orderedAssetIds: [parentAsset, assetA, assetB] }),
  ]);
  assert.equal(competing.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(competing.filter((result) => result.status === "rejected").length, 1);
  await assert.rejects(
    mutate(otherManager, unit, await version(unit), "select_cover", { assetId: assetA }),
    /FORBIDDEN/,
    "A staff identity scoped to another property cannot select this unit cover.",
  );
  await mutate(manager, unit, await version(unit), "select_cover", { assetId: assetA });
  const selectedCoverRows = await asUser(
    manager,
    (sql) => sql`select asset_id,is_cover from unit_gallery_items(${unit})`,
  );
  assert.equal(
    selectedCoverRows.filter((row) => row.is_cover === true).length,
    1,
    "Selecting a cover returns true only for the selected gallery item.",
  );
  assert(
    selectedCoverRows.every((row) => typeof row.is_cover === "boolean"),
    "Every cover flag must be a non-null boolean after selection.",
  );
  await assert.rejects(
    mutate(manager, unit, await version(unit), "remove", { assetIds: [assetA] }),
    /UNIT_GALLERY_SELECT_NEW_COVER_BEFORE_REMOVAL/,
  );
  await mutate(manager, unit, await version(unit), "select_cover", { assetId: null });
  await mutate(manager, unit, await version(unit), "remove", { assetIds: [assetA] });
  assert.deepEqual(
    Array.from(
      await db`select position from media_usage_references
      where target_kind='unit' and slot_key='unit-gallery' and unit_id=${unit} order by position`,
    ),
    [{ position: 0 }, { position: 1 }],
    "Removing a gallery reference compacts unit gallery positions.",
  );
  assert.equal(
    (await db`select count(*)::int as count from media_assets where id=${assetA}`)[0].count,
    1,
    "Detaching a unit reference retains the canonical asset and its bytes metadata.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references
      where asset_id=${assetA} and target_kind='unit' and slot_key='unit-gallery'`
    )[0].count,
    0,
  );
  await assert.rejects(
    db`delete from media_assets where id=${assetB}`,
    /foreign key|still referenced/i,
    "Referenced unit assets cannot be deleted.",
  );

  const expiredSession = randomUUID();
  await db`insert into media_upload_sessions(
    id,actor_user_id,purpose,property_id,unit_id,bucket,object_path,original_filename,mime_type,
    expected_size_bytes,token_sha256_hex,status,created_at,expires_at
  ) values(${expiredSession},${manager},'unit-image',${property},${unit},'property-images',
    ${`${property}/units/${unit}/${expiredSession}.webp`},'expired-unit.webp','image/webp',
    120,${"a".repeat(64)},'uploaded',now()-interval '3 hours',now()-interval '2 hours')`;
  const expiredRows = Array.from(
    await asUser(
      manager,
      (sql) => sql`select session_id,object_path from unit_gallery_expired_uploads(${unit})`,
    ),
  );
  assert.deepEqual(expiredRows, [
    {
      session_id: expiredSession,
      object_path: `${property}/units/${unit}/${expiredSession}.webp`,
    },
  ]);
  assert.equal(
    (
      await asUser(
        manager,
        (sql) => sql`select unit_gallery_complete_expired_upload(${expiredSession}) as complete`,
      )
    )[0].complete,
    true,
  );
  assert.equal(
    (await db`select status from media_upload_sessions where id=${expiredSession}`)[0].status,
    "expired",
    "An unreferenced expired upload is marked expired only after authorized cleanup.",
  );

  await db`update units set is_active=false where id=${unit}`;
  const inactivePublic = await db.begin(async (sql) => {
    await sql`set local role anon`;
    return sql`select asset_id from unit_gallery_items(${unit})`;
  });
  assert.equal(inactivePublic.length, 0, "Inactive units no longer expose their gallery publicly.");
  const inactivePhoto = await db.begin(async (sql) => {
    await sql`set local role anon`;
    return sql`select object_path from unit_gallery_public_asset(${unit},${`${assetB}.webp`})`;
  });
  assert.equal(inactivePhoto.length, 0, "Direct public image resolution rejects inactive units.");
  console.log(
    "PASS unit gallery proposal: scoped staff and fresh MFA/AAL2, cross-property denial, canonical reuse, duplicate prevention, CAS reorder, cover protection, reference-safe detach, expired-upload cleanup, published-only public access, private draft denial, and disabled-unit denial",
  );
}
