import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";

const runQuery = (sql, statement, parameters = []) => sql.unsafe(statement, parameters);

export async function runVendorApplicationFoundationCheck({ port, password }) {
  const admin = postgres({
    host: "127.0.0.1",
    port,
    username: "urban_qa",
    password,
    database: "postgres",
    ssl: false,
    max: 2,
  });
  const proposal = readFileSync(
    new URL("../docs/managed-proposals/014_vendor_application_foundation.sql", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    proposal,
    /\balter\s+table\s+storage\.objects\b/i,
    "vendor proposal must not alter the Supabase-managed Storage table",
  );
  assert.doesNotMatch(
    proposal,
    /\bcreate\s+policy\s+[\w"]+\s+on\s+storage\.objects\b/i,
    "vendor proposal must not add direct browser Storage policies",
  );
  const dbName = "vendor_foundation_" + randomUUID().replaceAll("-", "").slice(0, 12);
  let db;
  try {
    await admin.unsafe('create database "' + dbName + '"');
    db = postgres({
      host: "127.0.0.1",
      port,
      username: "urban_qa",
      password,
      database: dbName,
      ssl: false,
      max: 8,
    });
    await db.unsafe(`
      create schema auth;
      create table auth.users(
        id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}'::jsonb,
        email_confirmed_at timestamptz, is_anonymous boolean not null default false, banned_until timestamptz
      );
      create table auth.mfa_factors(user_id uuid references auth.users(id),factor_type text,status text);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select jsonb_build_object('aal',current_setting('request.jwt.claim.aal',true))
      $$;
      grant usage on schema auth to authenticated,anon;
      grant execute on function auth.uid(),auth.jwt() to authenticated,anon;
      create publication supabase_realtime;
    `);
    await db.unsafe(
      readFileSync(
        new URL("../drizzle/migrations/0000_core_booking_platform.sql", import.meta.url),
        "utf8",
      ),
    );
    await db.unsafe(`
      create schema storage;
      create table storage.buckets(
        id text primary key,name text not null,public boolean not null default false,
        file_size_limit bigint,allowed_mime_types text[]
      );
      create table storage.objects(
        id uuid primary key default gen_random_uuid(),bucket_id text not null references storage.buckets(id),
        name text not null,unique(bucket_id,name)
      );
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated,anon;
      grant select,insert,delete on storage.objects to authenticated;
      grant all on storage.buckets,storage.objects to service_role;
      create function public.access_verified_staff_identity()
      returns boolean language sql stable security definer set search_path='' as $$
        select auth.uid() is not null and (auth.jwt()->>'aal')='aal2'
          and exists(select 1 from auth.users u where u.id=auth.uid()
            and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
            and (u.banned_until is null or u.banned_until<=statement_timestamp()))
          and exists(select 1 from auth.mfa_factors f where f.user_id=auth.uid()
            and f.factor_type='totp' and f.status='verified')
      $$;
      create function public.access_global_manager()
      returns boolean language sql stable security definer set search_path='' as $$
        select public.access_verified_staff_identity() and exists(
          select 1 from public.user_roles r where r.user_id=auth.uid()
            and r.property_id is null and r.role in ('owner','admin'))
      $$;
      revoke all on function public.access_verified_staff_identity(),public.access_global_manager() from public,anon;
      grant execute on function public.access_verified_staff_identity(),public.access_global_manager() to authenticated,service_role;
    `);
    await db.unsafe(proposal);

    const applicantA = randomUUID(),
      applicantB = randomUUID();
    const managerA = randomUUID(),
      managerB = randomUUID(),
      noMfaManager = randomUUID(),
      unconfirmed = randomUUID();
    await db.unsafe(
      "insert into auth.users(id,email,email_confirmed_at,is_anonymous) values " +
        "($1,'applicant-a@example.invalid',now(),false),($2,'applicant-b@example.invalid',now(),false)," +
        "($3,'manager-a@example.invalid',now(),false),($4,'manager-b@example.invalid',now(),false)," +
        "($5,'manager-no-mfa@example.invalid',now(),false),($6,'unconfirmed@example.invalid',null,false)",
      [applicantA, applicantB, managerA, managerB, noMfaManager, unconfirmed],
    );
    await db.unsafe(
      "insert into auth.mfa_factors(user_id,factor_type,status) values " +
        "($1,'totp','verified'),($2,'totp','verified'),($3,'totp','unverified')",
      [managerA, managerB, noMfaManager],
    );
    await db.unsafe(
      "insert into public.user_roles(user_id,role) values ($1,'owner'),($2,'admin'),($3,'admin')",
      [managerA, managerB, noMfaManager],
    );
    const asUser = (id, aal, action) =>
      db.begin(async (tx) => {
        await tx.unsafe("set local role authenticated");
        await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)", [id]);
        await tx.unsafe("select set_config('request.jwt.claim.aal',$1,true)", [aal]);
        return action(tx);
      });
    const submit = (id, key = randomUUID()) =>
      asUser(id, "aal1", (tx) =>
        runQuery(
          tx,
          "select public.submit_vendor_application($1,'Example Lodging LLC','Example Lodging','PH'," +
            "'A small locally operated stay with verified staff and guest support.') as id",
          [key],
        ),
      );
    const keyA = randomUUID();
    const appA = (await submit(applicantA, keyA))[0].id;
    assert.equal(
      (await submit(applicantA, keyA))[0].id,
      appA,
      "submission retry must be idempotent",
    );
    const appB = (await submit(applicantB))[0].id;
    await assert.rejects(submit(unconfirmed), /VENDOR_CONFIRMED_IDENTITY_REQUIRED/);
    await assert.rejects(
      asUser(applicantA, "aal1", (tx) =>
        runQuery(tx, "select public.submit_vendor_application($1,'Bad','Bad','PH','Too short')", [
          randomUUID(),
        ]),
      ),
      /VENDOR_APPLICATION_INPUT_INVALID/,
    );
    await assert.rejects(submit(applicantA), /VENDOR_APPLICATION_ALREADY_OPEN/);
    assert.equal(
      (
        await asUser(applicantA, "aal1", (tx) =>
          runQuery(tx, "select id from public.vendor_applications where id=$1", [appB]),
        )
      ).length,
      0,
    );
    await assert.rejects(
      asUser(applicantA, "aal1", (tx) =>
        runQuery(tx, "update public.vendor_applications set status='approved' where id=$1", [appA]),
      ),
      /permission denied/,
    );
    await assert.rejects(
      asUser(applicantA, "aal1", (tx) =>
        runQuery(
          tx,
          "insert into public.vendor_memberships(vendor_id,user_id,membership_role,granted_by) values($1,$2,'owner',$2)",
          [randomUUID(), applicantA],
        ),
      ),
      /permission denied/,
    );

    const infoText =
      "Please provide a current business registration document and operating address.";
    await assert.rejects(
      asUser(managerA, "aal1", (tx) =>
        runQuery(tx, "select public.request_vendor_application_information($1,1,$2)", [
          appA,
          infoText,
        ]),
      ),
      /VENDOR_MANAGER_AAL2_REQUIRED/,
    );
    await assert.rejects(
      asUser(noMfaManager, "aal2", (tx) =>
        runQuery(tx, "select public.request_vendor_application_information($1,1,$2)", [
          appA,
          infoText,
        ]),
      ),
      /VENDOR_MANAGER_AAL2_REQUIRED/,
    );
    await assert.rejects(
      asUser(applicantB, "aal2", (tx) =>
        runQuery(tx, "select public.request_vendor_application_information($1,1,$2)", [
          appA,
          infoText,
        ]),
      ),
      /VENDOR_MANAGER_AAL2_REQUIRED/,
    );
    assert.equal(
      (
        await asUser(managerA, "aal2", (tx) =>
          runQuery(tx, "select public.request_vendor_application_information($1,1,$2) as version", [
            appA,
            infoText,
          ]),
        )
      )[0].version,
      2,
    );
    await assert.rejects(
      asUser(applicantA, "aal1", (tx) =>
        runQuery(tx, "select public.respond_vendor_application($1,1,$2)", [
          appA,
          "Here is the requested information.",
        ]),
      ),
      /VENDOR_APPLICATION_VERSION_CONFLICT/,
    );
    assert.equal(
      (
        await asUser(applicantA, "aal1", (tx) =>
          runQuery(tx, "select public.respond_vendor_application($1,2,$2) as version", [
            appA,
            "Here is the requested information.",
          ]),
        )
      )[0].version,
      3,
    );
    await assert.rejects(
      asUser(applicantA, "aal1", (tx) =>
        runQuery(tx, "select public.withdraw_vendor_application($1,1)", [appB]),
      ),
      /VENDOR_APPLICATION_NOT_FOUND/,
    );

    const documentId = randomUUID();
    const documentPath = appA + "/" + documentId + "/registration.pdf";
    await db.unsafe(
      "insert into storage.objects(bucket_id,name) values('vendor-application-documents',$1)",
      [documentPath],
    );
    const document = (
      await asUser(applicantA, "aal1", (tx) =>
        runQuery(
          tx,
          "select public.register_vendor_application_document($1,$2,'registration.pdf','application/pdf',12345,$3) as id",
          [appA, documentPath, "a".repeat(64)],
        ),
      )
    )[0].id;
    assert.equal(
      (
        await asUser(applicantA, "aal1", (tx) =>
          runQuery(tx, "select id from public.vendor_application_documents where id=$1", [
            document,
          ]),
        )
      ).length,
      1,
    );
    assert.equal(
      (
        await asUser(applicantB, "aal1", (tx) =>
          runQuery(tx, "select id from public.vendor_application_documents where id=$1", [
            document,
          ]),
        )
      ).length,
      0,
    );
    assert.equal(
      (
        await asUser(applicantA, "aal1", (tx) =>
          runQuery(tx, "select name from storage.objects where name=$1", [documentPath]),
        )
      ).length,
      0,
      "document objects remain unavailable through direct applicant Storage reads",
    );
    await assert.rejects(
      asUser(applicantA, "aal1", (tx) =>
        runQuery(
          tx,
          "insert into storage.objects(bucket_id,name) values('vendor-application-documents',$1)",
          [appA + "/" + randomUUID() + "/direct-upload-denied.pdf"],
        ),
      ),
      /row-level security|policy/i,
      "vendor applicants must use the private attachment service instead of direct Storage writes",
    );
    const unregisteredPath = appA + "/" + randomUUID() + "/temporary.pdf";
    await db.unsafe(
      "insert into storage.objects(bucket_id,name) values('vendor-application-documents',$1)",
      [unregisteredPath],
    );
    await asUser(applicantA, "aal1", (tx) =>
      runQuery(
        tx,
        "delete from storage.objects where bucket_id='vendor-application-documents' and name=$1",
        [unregisteredPath],
      ),
    );
    assert.equal(
      (
        await db.unsafe("select count(*)::int as n from storage.objects where name=$1", [
          unregisteredPath,
        ])
      )[0].n,
      1,
      "vendor applicants cannot directly delete Storage objects",
    );
    await db.unsafe("delete from storage.objects where name=$1", [unregisteredPath]);
    await assert.rejects(
      asUser(applicantA, "aal1", (tx) =>
        runQuery(
          tx,
          "select public.register_vendor_application_document($1,$2,'escape.pdf','application/pdf',100,$3)",
          [appA, appA + "/../escape.pdf", "b".repeat(64)],
        ),
      ),
      /VENDOR_DOCUMENT_METADATA_INVALID/,
    );

    const triggerSuffix = randomUUID().replaceAll("-", "");
    const failTrigger = "vendor_membership_fail_" + triggerSuffix;
    const failFunction = "vendor_membership_fail_fn_" + triggerSuffix;
    await db.unsafe(
      "create function public." +
        failFunction +
        "() returns trigger language plpgsql as $$ " +
        "begin raise exception 'SYNTHETIC_MEMBERSHIP_FAILURE'; end $$; create trigger " +
        failTrigger +
        " before insert on public.vendor_memberships for each row execute function public." +
        failFunction +
        "()",
    );
    await assert.rejects(
      asUser(managerA, "aal2", (tx) =>
        runQuery(
          tx,
          "select public.review_vendor_application($1,1,'approved','Approved after synthetic review.')",
          [appB],
        ),
      ),
      /SYNTHETIC_MEMBERSHIP_FAILURE/,
    );
    assert.equal(
      (await db.unsafe("select status from public.vendor_applications where id=$1", [appB]))[0]
        .status,
      "under_review",
    );
    assert.equal(
      (
        await db.unsafe(
          "select count(*)::int as n from public.vendors where source_application_id=$1",
          [appB],
        )
      )[0].n,
      0,
    );
    await db.unsafe(
      "drop trigger " +
        failTrigger +
        " on public.vendor_memberships; drop function public." +
        failFunction +
        "()",
    );

    const reviews = await Promise.allSettled([
      asUser(managerA, "aal2", (tx) =>
        runQuery(
          tx,
          "select public.review_vendor_application($1,1,'approved','Approved after synthetic review.') as id",
          [appB],
        ),
      ),
      asUser(managerB, "aal2", (tx) =>
        runQuery(
          tx,
          "select public.review_vendor_application($1,1,'approved','Approved after synthetic review.') as id",
          [appB],
        ),
      ),
    ]);
    assert.equal(
      reviews.filter((x) => x.status === "fulfilled").length,
      1,
      "only one concurrent approval may succeed",
    );
    assert.match(
      reviews.find((x) => x.status === "rejected").reason.message,
      /VENDOR_APPLICATION_VERSION_CONFLICT|VENDOR_APPLICATION_NOT_REVIEWABLE/,
    );
    const vendor = (
      await db.unsafe("select id from public.vendors where source_application_id=$1", [appB])
    )[0].id;
    assert.equal(
      (
        await db.unsafe(
          "select count(*)::int as n from public.vendor_memberships where vendor_id=$1 and user_id=$2 and state='active'",
          [vendor, applicantB],
        )
      )[0].n,
      1,
    );
    assert.equal(
      (
        await db.unsafe(
          "select count(*)::int as n from public.vendor_application_events where application_id=$1 and operation='application_approved'",
          [appB],
        )
      )[0].n,
      1,
    );
    assert.equal(
      (
        await asUser(applicantA, "aal1", (tx) =>
          runQuery(tx, "select id from public.vendors where owner_user_id=$1", [applicantB]),
        )
      ).length,
      0,
    );
    assert.equal(
      (
        await asUser(applicantB, "aal1", (tx) =>
          runQuery(tx, "select id from public.vendors where id=$1", [vendor]),
        )
      ).length,
      1,
    );
    assert.equal(
      (
        await asUser(managerA, "aal2", (tx) =>
          runQuery(tx, "select id from public.vendor_applications"),
        )
      ).length,
      2,
    );
    assert.equal(
      (
        await asUser(managerA, "aal2", (tx) =>
          runQuery(tx, "select name from storage.objects where name=$1", [documentPath]),
        )
      ).length,
      0,
      "reviewers must use the authorized private attachment delivery path",
    );
    assert.equal(
      (
        await asUser(managerA, "aal2", (tx) =>
          runQuery(tx, "select id from public.vendor_application_documents where id=$1", [
            document,
          ]),
        )
      ).length,
      1,
    );
    await assert.rejects(
      asUser(managerA, "aal2", (tx) =>
        runQuery(
          tx,
          "select public.revoke_vendor_membership($1,$2,2,'Policy concern requiring review.')",
          [vendor, applicantB],
        ),
      ),
      /VENDOR_MEMBERSHIP_VERSION_CONFLICT/,
    );
    assert.equal(
      (
        await asUser(managerA, "aal2", (tx) =>
          runQuery(
            tx,
            "select public.revoke_vendor_membership($1,$2,1,'Policy concern requiring review.') as version",
            [vendor, applicantB],
          ),
        )
      )[0].version,
      2,
    );
    assert.equal(
      (
        await asUser(applicantB, "aal1", (tx) =>
          runQuery(tx, "select id from public.vendors where id=$1", [vendor]),
        )
      ).length,
      0,
    );
    assert.equal(
      (
        await asUser(applicantB, "aal1", (tx) =>
          runQuery(
            tx,
            "select id from public.vendor_memberships where vendor_id=$1 and state='active'",
            [vendor],
          ),
        )
      ).length,
      0,
    );
    assert.equal(
      (
        await asUser(applicantA, "aal1", (tx) =>
          runQuery(tx, "select public.withdraw_vendor_application($1,3) as version", [appA]),
        )
      )[0].version,
      4,
    );
    assert.equal(
      (await db.unsafe("select status from public.vendor_applications where id=$1", [appA]))[0]
        .status,
      "withdrawn",
    );
    assert.equal(
      (
        await db.unsafe(
          "select count(*)::int as n from public.vendor_foundation_schema_versions where version=1",
        )
      )[0].n,
      1,
    );
    assert.equal(
      (
        await db.unsafe(
          "select count(*)::int as n from pg_policies where schemaname='public' and tablename in " +
            "('vendor_applications','vendors','vendor_memberships','vendor_application_documents','vendor_application_events')",
        )
      )[0].n,
      5,
    );
    assert.equal(
      (
        await db.unsafe(
          "select count(*)::int as n from pg_policies where schemaname='public' and " +
            "tablename='vendor_foundation_schema_versions'",
        )
      )[0].n,
      1,
    );
    assert.equal(
      (
        await db.unsafe(
          "select count(*)::int as n from pg_policies where schemaname='storage' and " +
            "tablename='objects' and policyname like 'vendor_application_documents_%'",
        )
      )[0].n,
      0,
    );
    assert.equal(
      (
        await db.unsafe(
          "select has_function_privilege('anon','public.review_vendor_application(uuid,integer,text,text)','execute') as allowed",
        )
      )[0].allowed,
      false,
    );
    assert.equal(
      (
        await db.unsafe(
          "select has_function_privilege('authenticated','public.review_vendor_application(uuid,integer,text,text)','execute') as allowed",
        )
      )[0].allowed,
      true,
    );
    console.log(
      "PASS vendor application foundation: applicant isolation, idempotent submission, version conflicts, " +
        "AAL2 review, atomic approval, concurrent decision, private document scope, tenant isolation and membership revocation",
    );
  } finally {
    if (db) await db.end({ timeout: 5 });
    await admin.unsafe('drop database if exists "' + dbName + '"');
    await admin.end({ timeout: 5 });
  }
}
