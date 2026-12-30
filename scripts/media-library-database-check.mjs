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

  assert.equal(
    (await db`select count(*)::int as count from media_schema_versions where version=4`)[0].count,
    1,
    "Proposal 037 must record one cleanup schema version.",
  );
  for (const role of ["anon", "authenticated"]) {
    assert.equal(
      (
        await db`select has_table_privilege(${role},'public.media_cleanup_jobs','select,insert,update,delete') as allowed`
      )[0].allowed,
      false,
      `${role} must not read or mutate private media cleanup jobs.`,
    );
    assert.equal(
      (
        await db`select has_table_privilege(${role},'public.media_cleanup_objects','select,insert,update,delete') as allowed`
      )[0].allowed,
      false,
      `${role} must not read or mutate private cleanup object rows.`,
    );
  }
  assert.equal(
    (
      await db`select has_function_privilege('authenticated',
      'public.media_cleanup_request_cms(uuid,uuid,bigint)','execute') as allowed`
    )[0].allowed,
    false,
    "Authenticated clients must not invoke the service-only cleanup RPC directly.",
  );
  const makeCleanupCandidate = async (label, { archived = true, referenced = false } = {}) => {
    const id = randomUUID();
    const objectPath = `${owner}/${id}.png`;
    await db`insert into storage.objects(bucket_id,name)
      values('cms-media',${objectPath})`;
    await db`insert into site_settings(key,value) values
      (${`media:v1:${id}`},${{
        ...legacyRecord,
        id,
        objectPath,
        name: `${label}.png`,
        title: label,
        archivedAt: null,
        createdBy: owner,
      }})`;
    if (referenced) {
      const slug = `cleanup-reference-${id.slice(0, 8)}`;
      await db`insert into site_settings(key,value) values
        (${`cms:v1:page:${slug}`},${cmsRecord({
          owner,
          kind: "page",
          slug,
          url: `/api/public/cms-media/${id}`,
          status: "draft",
        })})`;
    }
    if (archived) {
      await db`update site_settings
        set value=jsonb_set(value,'{archivedAt}',to_jsonb(clock_timestamp()::text)),
            updated_at=clock_timestamp()
        where key=${`media:v1:${id}`}`;
    }
    const [asset] = await db`select catalog_version,storage_state,publication_status,visibility
      from media_assets where id=${id}`;
    assert.equal(asset.storage_state, "active");
    if (archived) {
      assert.equal(asset.publication_status, "archived");
      assert.equal(asset.visibility, "private");
    }
    return { id, objectPath, version: Number(asset.catalog_version) };
  };

  const cleanupCandidate = await makeCleanupCandidate("cleanup-source");
  const derivativePath = `${owner}/${cleanupCandidate.id}-thumb.webp`;
  await db`insert into storage.objects(bucket_id,name) values('cms-media',${derivativePath})`;
  await db`insert into media_derivatives(asset_id,variant,bucket,object_path,mime_type,file_size_bytes)
    values(${cleanupCandidate.id},'thumbnail','cms-media',${derivativePath},'image/webp',24)`;
  const referencedCleanupCandidate = await makeCleanupCandidate("cleanup-referenced", {
    referenced: true,
  });
  await assert.rejects(
    db`select media_cleanup_request_cms(${referencedCleanupCandidate.id},${owner},
      ${referencedCleanupCandidate.version})`,
    /CENTRAL_MEDIA_CLEANUP_ASSET_REFERENCED/,
    "Referenced CMS assets must not enter deletion.",
  );
  const cleanupJob = (
    await db`select media_cleanup_request_cms(${cleanupCandidate.id},${owner},${cleanupCandidate.version}) as id`
  )[0].id;
  assert.equal(
    (await db`select media_cleanup_request_cms(${cleanupCandidate.id},${owner},-1) as id`)[0].id,
    cleanupJob,
    "Repeating a cleanup request must return the existing job without creating a duplicate.",
  );
  assert.equal(
    (await db`select storage_state from media_assets where id=${cleanupCandidate.id}`)[0]
      .storage_state,
    "deletion_pending",
  );
  await assert.rejects(
    db`insert into media_usage_references(asset_id,target_kind,cms_key,slot_key,created_by)
      values(${cleanupCandidate.id},'cms','cms:v1:page:cleanup-race','featured-image',${owner})`,
    /CENTRAL_MEDIA_ASSET_NOT_ATTACHABLE/,
    "A pending cleanup must reject a concurrent new durable reference.",
  );

  const firstClaim = (await db`select media_cleanup_claim(${cleanupJob}) as result`)[0].result;
  assert.equal(firstClaim.status, "claimed");
  assert.equal(firstClaim.objects.length, 2);
  const firstObject = firstClaim.objects[0];
  await db`delete from storage.objects where bucket_id=${firstObject.bucket}
    and name=${firstObject.object_path}`;
  await db`select media_cleanup_mark_object(${cleanupJob},${firstObject.id})`;
  await db`select media_cleanup_retry(${cleanupJob},'synthetic_partial_failure')`;
  assert.equal(
    (await db`select storage_state from media_assets where id=${cleanupCandidate.id}`)[0]
      .storage_state,
    "deletion_pending",
    "Partial storage failure must retain the deletion lock and tombstone.",
  );
  const retryClaim = (await db`select media_cleanup_claim(${cleanupJob}) as result`)[0].result;
  assert.equal(retryClaim.status, "claimed");
  assert.equal(
    retryClaim.objects.length,
    1,
    "Retries must not repeat already-confirmed object deletes.",
  );
  const remainingObject = retryClaim.objects[0];
  await db`delete from storage.objects where bucket_id=${remainingObject.bucket}
    and name=${remainingObject.object_path}`;
  await db`select media_cleanup_mark_object(${cleanupJob},${remainingObject.id})`;
  assert.equal(
    (await db`select media_cleanup_complete(${cleanupJob}) as complete`)[0].complete,
    true,
  );
  assert.equal(
    (await db`select storage_state from media_assets where id=${cleanupCandidate.id}`)[0]
      .storage_state,
    "deleted",
  );
  assert.equal(
    (await db`select count(*)::int as count from media_assets where id=${cleanupCandidate.id}`)[0]
      .count,
    1,
    "Cleanup must retain the catalog tombstone and asset identity.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from media_audit_events
      where asset_id=${cleanupCandidate.id} and action in ('purge_requested','purged')`
    )[0].count,
    2,
    "Cleanup request and completion must both be audited.",
  );
  await assert.rejects(
    db`update site_settings set value=jsonb_set(value,'{archivedAt}','null'::jsonb),
      updated_at=clock_timestamp() where key=${`media:v1:${cleanupCandidate.id}`}`,
    /CENTRAL_MEDIA_OBJECT_NOT_VERIFIED/,
    "Deleted tombstones must not be restored to usable media.",
  );
  assert.equal(
    (await db`select storage_state from media_assets where id=${cleanupCandidate.id}`)[0]
      .storage_state,
    "deleted",
    "A rejected tombstone restore must leave the asset deleted.",
  );

  const attachFirst = await makeCleanupCandidate("cleanup-attach-first", { archived: false });
  let attachedLockReady;
  let releaseAttachedLock;
  const attachedReady = new Promise((resolve) => {
    attachedLockReady = resolve;
  });
  const attachedHold = new Promise((resolve) => {
    releaseAttachedLock = resolve;
  });
  const attachFirstSlug = `cleanup-attach-first-${attachFirst.id.slice(0, 8)}`;
  const attachFirstCmsKey = `cms:v1:page:${attachFirstSlug}`;
  const attachmentTransaction = db.begin(async (sql) => {
    await sql`select id from media_assets where id=${attachFirst.id} for update`;
    attachedLockReady();
    await sql`insert into site_settings(key,value) values
      (${attachFirstCmsKey},${cmsRecord({
        owner,
        kind: "page",
        slug: attachFirstSlug,
        url: `/api/public/cms-media/${attachFirst.id}`,
        status: "draft",
      })})`;
    await sql`update site_settings
      set value=jsonb_set(value,'{archivedAt}',to_jsonb(clock_timestamp()::text)),
          updated_at=clock_timestamp()
      where key=${`media:v1:${attachFirst.id}`}`;
    await attachedHold;
  });
  await attachedReady;
  const blockedCleanup = db.begin(
    (sql) =>
      sql`select media_cleanup_request_cms(${attachFirst.id},${owner},${attachFirst.version + 1})`,
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  releaseAttachedLock();
  await attachmentTransaction;
  await assert.rejects(blockedCleanup, /CENTRAL_MEDIA_CLEANUP_ASSET_REFERENCED/);
  assert.equal(
    (await db`select storage_state from media_assets where id=${attachFirst.id}`)[0].storage_state,
    "active",
    "A reference committed before cleanup must keep the stored object active.",
  );
  assert.equal(
    (await db`select publication_status from media_assets where id=${attachFirst.id}`)[0]
      .publication_status,
    "archived",
    "The reference-first race must still leave the catalog archived.",
  );

  const cleanupFirst = await makeCleanupCandidate("cleanup-request-first");
  let cleanupLockReady;
  let releaseCleanupLock;
  const cleanupReady = new Promise((resolve) => {
    cleanupLockReady = resolve;
  });
  const cleanupHold = new Promise((resolve) => {
    releaseCleanupLock = resolve;
  });
  const cleanupTransaction = db.begin(async (sql) => {
    await sql`select media_cleanup_request_cms(${cleanupFirst.id},${owner},${cleanupFirst.version})`;
    cleanupLockReady();
    await cleanupHold;
  });
  await cleanupReady;
  const blockedAttachment = db.begin(
    (sql) =>
      sql`insert into media_usage_references(asset_id,target_kind,cms_key,slot_key,created_by)
      values(${cleanupFirst.id},'cms','cms:v1:page:cleanup-request-first','featured-image',${owner})`,
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  releaseCleanupLock();
  await cleanupTransaction;
  await assert.rejects(blockedAttachment, /CENTRAL_MEDIA_ASSET_NOT_ATTACHABLE/);
  assert.equal(
    (await db`select storage_state from media_assets where id=${cleanupFirst.id}`)[0].storage_state,
    "deletion_pending",
    "Cleanup committed first must prevent a racing attachment.",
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
    (await db`select count(*)::int as count from media_assets where id=${propertyAssetId}`)[0]
      .count,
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
    "PASS Proposals 036/037 disposable PostgreSQL: CMS/property reference persistence and reuse, metadata versions, archive denial, reference-safe cleanup, attachment/cleanup serialization, derivative-object retries, retained tombstones, and private catalog access",
  );
}
