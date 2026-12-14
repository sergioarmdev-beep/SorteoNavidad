-- =============================================================================
-- Remove the development seed data created by supabase/seed.sql
-- =============================================================================
-- Destructive by design. It removes:
--   * the deterministic seed artifacts (`seed.*` users, "Familia Seed NN"
--     families, the seed event, its draw executions and related rows);
--   * the throwaway "Familia 1" / "Familia 2" families created by hand while
--     testing and their accounts (`1maria`, `2moises`), so the four new family
--     accounts can use those names.
--
-- A seed family that still has a real member (that is, a profile that is not
-- part of the seed, e.g. `jhonjs` in "Familia Seed 01") is **kept** together
-- with that member and their enrollments. Only its seed members are deleted.
--
-- Order matters because several foreign keys use ON DELETE RESTRICT:
--   assignments/presentations -> event_members -> profiles -> auth.users.
-- Profiles are removed through the `auth.users` cascade, so every profile
-- reference (enrollments, draw executions) is deleted first.
--
-- No temporary tables: the Supabase SQL Editor may run statements on different
-- sessions, so each statement is self-contained. Safe to re-run.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Audit trail entries authored by or pointing at removed entities.
-- ---------------------------------------------------------------------------
delete from public.audit_log
where actor_id in (
    select id from public.profiles
    where username like 'seed.%'
       or family_id in (
         '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
         'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
       )
  )
   or entity_id in (
    select id from public.profiles
    where username like 'seed.%'
       or family_id in (
         '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
         'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
       )
  )
   or entity_id = '5eed3000-0000-4000-8000-000000000001'::uuid
   or entity_id in (
     '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
     'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
   );

-- ---------------------------------------------------------------------------
-- 2. Assignments that belong to a removed execution or touch a removed member.
-- ---------------------------------------------------------------------------
delete from public.assignments
where execution_id in (
    select d.id
    from public.draw_executions d
    where d.event_id = '5eed3000-0000-4000-8000-000000000001'::uuid
       or d.created_by in (
         select id from public.profiles
         where username like 'seed.%'
            or family_id in (
              '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
              'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
            )
       )
  )
   or giver_member_id in (
    select m.id
    from public.event_members m
    where m.event_id = '5eed3000-0000-4000-8000-000000000001'::uuid
       or m.user_id in (
         select id from public.profiles
         where username like 'seed.%'
            or family_id in (
              '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
              'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
            )
       )
  )
   or receiver_member_id in (
    select m.id
    from public.event_members m
    where m.event_id = '5eed3000-0000-4000-8000-000000000001'::uuid
       or m.user_id in (
         select id from public.profiles
         where username like 'seed.%'
            or family_id in (
              '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
              'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
            )
       )
  );

-- ---------------------------------------------------------------------------
-- 3. Presentations of the same executions / participants.
-- ---------------------------------------------------------------------------
delete from public.draw_presentations
where execution_id in (
    select d.id
    from public.draw_executions d
    where d.event_id = '5eed3000-0000-4000-8000-000000000001'::uuid
       or d.created_by in (
         select id from public.profiles
         where username like 'seed.%'
            or family_id in (
              '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
              'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
            )
       )
  )
   or participant_id in (
    select m.id
    from public.event_members m
    where m.event_id = '5eed3000-0000-4000-8000-000000000001'::uuid
       or m.user_id in (
         select id from public.profiles
         where username like 'seed.%'
            or family_id in (
              '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
              'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
            )
       )
  );

-- ---------------------------------------------------------------------------
-- 4. Draw executions (seed event history and executions by removed accounts).
-- ---------------------------------------------------------------------------
delete from public.draw_executions
where event_id = '5eed3000-0000-4000-8000-000000000001'::uuid
   or created_by in (
     select id from public.profiles
     where username like 'seed.%'
        or family_id in (
          '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
          'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
        )
   );

-- ---------------------------------------------------------------------------
-- 5. Enrollments of the removed accounts and of the seed event.
-- ---------------------------------------------------------------------------
delete from public.event_members
where event_id = '5eed3000-0000-4000-8000-000000000001'::uuid
   or user_id in (
     select id from public.profiles
     where username like 'seed.%'
        or family_id in (
          '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
          'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
        )
   );

-- ---------------------------------------------------------------------------
-- 6. The seed event itself.
-- ---------------------------------------------------------------------------
delete from public.events
where id = '5eed3000-0000-4000-8000-000000000001'::uuid
   or name like '%(seed)';

-- ---------------------------------------------------------------------------
-- 7. Family credentials may reference a removed admin through updated_by
--    (FK to auth.users, NO ACTION): clear it before deleting auth identities.
-- ---------------------------------------------------------------------------
update public.family_credentials
set updated_by = null
where updated_by in (
    select id from public.profiles
    where username like 'seed.%'
       or family_id in (
         '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
         'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
       )
  )
   or updated_by in (
    select id from auth.users
    where email like 'seed.%@users.sorteonavidad.local'
  );

-- ---------------------------------------------------------------------------
-- 8. Auth identities of the throwaway test families (`profiles` cascade).
-- ---------------------------------------------------------------------------
delete from auth.users
where id in (
  select id from public.profiles
  where family_id in (
    '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
    'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
  )
);

-- ---------------------------------------------------------------------------
-- 9. Seed auth identities (`profiles` cascade).
-- ---------------------------------------------------------------------------
delete from auth.users
where email like 'seed.%@users.sorteonavidad.local';

-- ---------------------------------------------------------------------------
-- 10. Families: every seed family without remaining members (a seed family
--     that still hosts a real participant is kept) plus the throwaway
--     "Familia 1" / "Familia 2". Their credentials cascade.
-- ---------------------------------------------------------------------------
delete from public.families
where (
    id::text like '5eed1000-%'
    or name like 'Familia Seed %'
    or id in (
      '4942735b-b89d-4f7d-909a-0a9eea0d53f4'::uuid,
      'fc471697-9cce-4f27-bc2b-3a2cb4ff3568'::uuid
    )
  )
  and not exists (
    select 1 from public.profiles p where p.family_id = families.id
  );

commit;
