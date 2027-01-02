-- PROPOSAL ONLY. Apply as step 5, after proposal 003 creates its notification
-- table and proposal 005 installs the member-scoped conversation SELECT policy
-- and private Broadcast policies.
-- Adds only public.conversations to the existing Supabase-owned publication.
-- Never alters realtime.messages, publication ownership, or public-access mode.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     OR to_regclass('public.conversations') IS NULL
     OR to_regclass('public.messages') IS NULL
     OR to_regclass('public.support_assignment_notifications') IS NULL
     OR NOT (SELECT relrowsecurity FROM pg_class
       WHERE oid = 'public.conversations'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class
       WHERE oid = 'public.support_assignment_notifications'::regclass) THEN
    RAISE EXCEPTION 'REALTIME_PUBLICATION_BASELINE_MISMATCH';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
       WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='messages')
     OR NOT EXISTS (SELECT 1 FROM pg_publication_tables
       WHERE pubname='supabase_realtime' AND schemaname='public'
         AND tablename='support_assignment_notifications') THEN
    RAISE EXCEPTION 'REALTIME_REQUIRED_EXISTING_PUBLICATION_MEMBERSHIP_MISSING';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
       WHERE schemaname='public' AND tablename='conversations'
         AND policyname='Read member conversations'
         AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]
         AND permissive='PERMISSIVE' AND with_check IS NULL
         AND regexp_replace(lower(coalesce(qual,'')),
           '[[:space:]]','','g') IN (
             '(selectpublic.access_thread(conversations.id)asaccess_thread)',
             '(selectaccess_thread(conversations.id)asaccess_thread)',
             '(selectpublic.access_thread(conversations.id))',
             '(selectaccess_thread(conversations.id))'
           ))
     OR EXISTS (SELECT 1 FROM pg_policies
       WHERE schemaname='public' AND tablename='conversations'
         AND cmd IN ('ALL','SELECT')
         AND (roles @> ARRAY['authenticated']::name[] OR roles @> ARRAY['public']::name[])
         AND policyname <> 'Read member conversations') THEN
    RAISE EXCEPTION 'CONVERSATION_PUBLICATION_WITHOUT_MEMBER_SELECT_POLICY';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
    WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='conversations') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;
  END IF;
END $$;

COMMIT;
