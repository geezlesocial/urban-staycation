import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

function cmsRecord({ owner, kind, slug, url, status = "published" }) {
  const now = new Date().toISOString();
  return {
    kind,
    title: `Synthetic ${kind}`,
    slug,
    excerpt: "Synthetic media catalog acceptance.",
    body: "Disposable fixture only.",
    imageUrl: url,
    imageAlt: "Synthetic featured image",
    gallery: [{ url, alt: "Synthetic gallery image" }],
    blocks: [{ type: "image", url, alt: "Synthetic block image", caption: "Synthetic" }],
    categorySlug: "",
    seoTitle: "",
    seoDescription: "",
    status,
    scheduledAt: null,
    createdAt: now,
    createdBy: owner,
    updatedAt: now,
    updatedBy: owner,
    publishedAt: status === "published" ? now : null,
    history: [],
  };
}

export async function runMediaLibraryDatabaseCheck(db, { owner, destination, applyMigration }) {
  const legacyId = randomUUID();
  const legacyPath = `${owner}/${legacyId}.png`;
  const legacyUrl = `/api/public/cms-media/${legacyId}`;
  const legacyRecord = {
    id: legacyId,
    objectPath: legacyPath,
    name: "legacy-cover.png",
    type: "image/png",
    size: 68,
    alt: "Legacy synthetic cover",
    caption: "Backfilled caption",
    title: "Legacy synthetic title",
    category: "editorial",
    tags: ["synthetic", "legacy"],
    archivedAt: null,
    createdBy: owner,
    createdAt: new Date().toISOString(),
  };

  await db.unsafe(`CREATE SCHEMA IF NOT EXISTS storage;
    CREATE TABLE IF NOT EXISTS storage.objects(
      bucket_id text NOT NULL,name text NOT NULL,PRIMARY KEY(bucket_id,name)
    );`);
  await db`insert into storage.objects(bucket_id,name) values('cms-media',${legacyPath})`;
  await db`insert into site_settings(key,value) values
    (${`media:v1:${legacyId}`},${legacyRecord}),
    (${`cms:v1:category:media-bridge-${legacyId.slice(0, 8)}`},
      ${cmsRecord({
        owner,
        kind: "category",
        slug: `media-bridge-${legacyId.slice(0, 8)}`,
        url: legacyUrl,
      })})`;
  const preflight = await db`select
      key,substring(key from 10) as key_id,value->>'id' as record_id,
      jsonb_typeof(value) as value_type,value->>'type' as mime_type,
      value->>'size' as size_text,length(value->>'name') as name_length,
      value->>'createdBy' as owner_id,value->>'objectPath' as object_path
    from site_settings where key=${`media:v1:${legacyId}`}`;
  assert.equal(preflight.length, 1);
  assert.equal(preflight[0].value_type, "object");
  assert.equal(preflight[0].key_id, legacyId);
  assert.equal(preflight[0].record_id, legacyId);
  assert.equal(preflight[0].mime_type, "image/png");
  assert.equal(preflight[0].size_text, "68");
  assert.equal(preflight[0].name_length, 16);
  assert.equal(preflight[0].owner_id, owner);
  assert.equal(preflight[0].object_path, legacyPath);

  await applyMigration();
  const version = await db`select version from media_schema_versions where version=3`;
  assert.equal(version.length, 1, "Proposal 036 must record one schema version.");
  const legacyAsset = await db`select owner_user_id,bucket,object_path,original_filename,mime_type,
      file_size_bytes,title,category,tags,file_extension,processing_status,publication_status,visibility,catalog_version
    from media_assets where id=${legacyId}`;
  assert.deepEqual(legacyAsset[0], {
    owner_user_id: owner,
    bucket: "cms-media",
    object_path: legacyPath,
    original_filename: "legacy-cover.png",
    mime_type: "image/png",
    file_size_bytes: "68",
    title: "Legacy synthetic title",
    category: "editorial",
    tags: ["synthetic", "legacy"],
    file_extension: "png",
    processing_status: "ready",
    publication_status: "published",
    visibility: "published",
    catalog_version: "1",
  });
  const legacyRefs = await db`select slot_key,alt_text from media_usage_references
    where target_kind='cms' and asset_id=${legacyId} order by slot_key`;
  assert.deepEqual(
    legacyRefs.map((row) => row.slot_key),
    ["block:0", "featured-image", "gallery:0"],
  );
  assert.equal(legacyRefs.length, 3, "Every compatible CMS slot should have a durable reference.");

  await applyMigration();
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references
        where target_kind='cms' and asset_id=${legacyId}`
    )[0].count,
    3,
    "Reapplying the proposal must not duplicate CMS references.",
  );

  const secondSlug = `media-reuse-${legacyId.slice(0, 8)}`;
  await db`insert into site_settings(key,value) values
    (${`cms:v1:post:${secondSlug}`},
      ${cmsRecord({
        owner,
        kind: "post",
        slug: secondSlug,
        url: legacyUrl,
        status: "draft",
      })})`;
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references where asset_id=${legacyId}`
    )[0].count,
    6,
    "One CMS asset may be referenced from multiple compatible slots and records.",
  );
  await db`update site_settings set value=jsonb_set(value,'{title}','"Edited synthetic title"'::jsonb),
      updated_at=clock_timestamp() where key=${`media:v1:${legacyId}`}`;
  const edited = await db`select title,catalog_version from media_assets where id=${legacyId}`;
  assert.equal(edited[0].title, "Edited synthetic title");
  assert.equal(
    edited[0].catalog_version,
    "2",
    "Metadata changes must advance the catalog version.",
  );

  const secondRecord = cmsRecord({
    owner,
    kind: "post",
    slug: secondSlug,
    url: legacyUrl,
    status: "draft",
  });
  secondRecord.imageUrl = "";
  secondRecord.gallery = [];
  secondRecord.blocks = [];
  await db`update site_settings set value=${secondRecord},
      updated_at=clock_timestamp() where key=${`cms:v1:post:${secondSlug}`}`;
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references
        where target_kind='cms' and cms_key=${`cms:v1:post:${secondSlug}`}`
    )[0].count,
    0,
    "Removing CMS content must detach its references in the same transaction.",
  );
  const remainingPublication =
    await db`select publication_status from media_assets where id=${legacyId}`;
  assert.equal(
    remainingPublication[0].publication_status,
    "published",
    "The remaining published CMS references must keep the asset publishable.",
  );

  const draftId = randomUUID();
  const draftPath = `${owner}/${draftId}.webp`;
  const draftUrl = `/api/public/cms-media/${draftId}`;
  const draftMeta = {
    ...legacyRecord,
    id: draftId,
    objectPath: draftPath,
    name: "new-draft.webp",
    type: "image/webp",
    size: 70,
    title: "New synthetic draft",
    category: "general",
    tags: [],
    alt: "New synthetic draft",
    createdAt: new Date().toISOString(),
  };
  await db`insert into storage.objects(bucket_id,name) values('cms-media',${draftPath})`;
  await db`insert into site_settings(key,value) values
    (${`media:v1:${draftId}`},${draftMeta}),
    (${`cms:v1:page:media-draft-${draftId.slice(0, 8)}`},
      ${cmsRecord({
        owner,
        kind: "page",
        slug: `media-draft-${draftId.slice(0, 8)}`,
        url: draftUrl,
        status: "draft",
      })})`;
  assert.equal(
    (await db`select visibility from media_assets where id=${draftId}`)[0].visibility,
    "private",
    "Draft-only media must remain private.",
  );
  await db`update site_settings set value=jsonb_set(value,'{archivedAt}',to_jsonb(clock_timestamp()::text)),
      updated_at=clock_timestamp() where key=${`media:v1:${draftId}`}`;
  const blockedSlug = `media-archived-${draftId.slice(0, 8)}`;
  await assert.rejects(
    db`insert into site_settings(key,value) values
      (${`cms:v1:page:${blockedSlug}`},
       ${cmsRecord({
         owner,
         kind: "page",
         slug: blockedSlug,
         url: draftUrl,
         status: "draft",
       })})`,
    /CENTRAL_MEDIA_ARCHIVED_ASSET_CANNOT_BE_ATTACHED/,
    "An archived asset must not acquire a new CMS reference.",
  );
  await db`update site_settings set value=jsonb_set(value,'{archivedAt}','null'::jsonb),
      updated_at=clock_timestamp() where key=${`media:v1:${draftId}`}`;
  await db`delete from site_settings where key=${`cms:v1:page:media-draft-${draftId.slice(0, 8)}`}`;
  assert.equal(
    (await db`select count(*)::int as count from media_assets where id=${draftId}`)[0].count,
    1,
    "Reference removal must never delete the underlying asset or bytes.",
  );
  await assert.rejects(
    db`delete from site_settings where key=${`media:v1:${draftId}`}`,
    /CENTRAL_MEDIA_CATALOG_DELETE_REQUIRES_ARCHIVE/,
    "A catalog record cannot be hard-deleted through the metadata store.",
  );

  const raceSlug = `media-race-${legacyId.slice(0, 8)}`;
  const raceKey = `cms:v1:post:${raceSlug}`;
  const makeRaceRecord = (title) => ({
    ...cmsRecord({
      owner,
      kind: "post",
      slug: raceSlug,
      url: legacyUrl,
      status: "draft",
    }),
    title,
  });
  const race = await Promise.allSettled([
    db.begin(async (sql) => {
      await sql`insert into site_settings(key,value) values(${raceKey},${makeRaceRecord("Race A")})`;
    }),
    db.begin(async (sql) => {
      await sql`insert into site_settings(key,value) values(${raceKey},${makeRaceRecord("Race B")})`;
    }),
  ]);
  assert.equal(race.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references where cms_key=${raceKey}`
    )[0].count,
    3,
    "Concurrent duplicate content creation must leave one row and exactly its three references.",
  );
  await db`delete from site_settings where key=${raceKey}`;

  const propertyId = randomUUID();
  const propertyAssetId = randomUUID();
  const propertyPath = `${propertyId}/${propertyAssetId}.webp`;
  const propertySlug = `media-reference-${propertyId.slice(0, 8)}`;
  await db`insert into properties(id,name,slug,property_type,destination_id,timezone,currency)
    values(${propertyId}::uuid,'Media reference fixture',${propertySlug},'loft',${destination}::uuid,'UTC','PHP')`;
  await db`insert into media_assets(id,owner_user_id,property_id,bucket,object_path,original_filename,
      mime_type,file_size_bytes,processing_status)
    values(${propertyAssetId},${owner},${propertyId},'property-images',${propertyPath},'unit.webp',
      'image/webp',72,'ready')`;
  const imageId = (
    await db`insert into property_images(property_id,url,alt,sort_order,title,caption,category,media_kind,media_asset_id)
      values(${propertyId},${`/api/public/photos/${propertyId}/${propertyAssetId}.webp`},'Synthetic property photo',0,
        'Synthetic property photo','Fixture','interior','image',${propertyAssetId}) returning id`
  )[0].id;
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references
        where target_kind='property' and property_id=${propertyId} and slot_key=${`property-image:${imageId}`}`
    )[0].count,
    1,
    "Property gallery rows must create canonical references.",
  );
  await db`update property_images set sort_order=4 where id=${imageId}`;
  assert.equal(
    (
      await db`select position from media_usage_references where target_kind='property' and property_id=${propertyId}`
    )[0].position,
    4,
  );
  await db`delete from property_images where id=${imageId}`;
  assert.equal(
    (
      await db`select count(*)::int as count from media_usage_references
        where target_kind='property' and property_id=${propertyId}`
    )[0].count,
    0,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from media_assets where id=${propertyAssetId}`
    )[0].count,
    1,
    "Detaching a gallery reference must preserve the media asset.",
  );

  for (const role of ["anon", "authenticated"]) {
    await assert.rejects(
      db.begin(async (sql) => {
        await sql`set local role ${sql(role)}`;
        return sql`select id from public.media_assets`;
      }),
      /permission denied/,
      `${role} must not read the private canonical catalog directly.`,
    );
  }
  assert.equal(
    (
      await db`select has_table_privilege('service_role','public.media_assets','select') as allowed`
    )[0].allowed,
    true,
    "The pre-existing server role retains catalog access for server-mediated operations.",
  );

  console.log(
    "PASS Proposal 036 disposable PostgreSQL: legacy metadata backfill, stable IDs and paths, durable CMS/property references, shared CMS assets, metadata versions, archive denial, private draft state, reference-safe detach, duplicate concurrency, and direct-access denial",
  );
}
