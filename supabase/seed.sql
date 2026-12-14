-- =============================================================================
-- DEVELOPMENT SEED — ~70 fictional participants
-- =============================================================================
-- WARNING: development/demo data only. It creates deterministic Supabase Auth
-- users with known passwords. Never run this against production.
--
-- Prerequisites: migrations 202612110001 .. 202612110004 and
-- 202612120003_profile_gender_and_username_spaces applied.
-- Safe to re-run: every insert is idempotent (ON CONFLICT DO NOTHING).
-- To remove this seed data again, apply 202612120002_remove_seed_data.sql.
--
-- Accounts (internal email domain users.sorteonavidad.local):
--   seed.admin        / Seed-Admin-2026!
--   seed.p01..seed.p70 (10 families of 7; password = Familia-01 .. Familia-10)
--
-- The gender category belongs to the account (profiles.gender_category); the
-- enrollment snapshot is filled by the database trigger from the profile.
--
-- Event: "Sorteo Navidad 2026 (seed)", status = drawn, with one current
-- draw execution, a full one-to-one ring of assignments and one presentation
-- row per participant.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Auth identities (deterministic UUID prefixes)
--    admin:  5eed0000-…
--    family: 5eed1000-…001 .. 010
--    user:   5eed2000-…001 .. 046 (70 decimal)
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000'::uuid,
  ('5eed2000-0000-4000-8000-' || lpad(to_hex(i), 12, '0'))::uuid,
  'authenticated',
  'authenticated',
  'seed.p' || lpad(i::text, 2, '0') || '@users.sorteonavidad.local',
  crypt('Familia-' || lpad((((i - 1) / 7) + 1)::text, 2, '0'), gen_salt('bf')),
  now(),
  now(),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('username', 'seed.p' || lpad(i::text, 2, '0')),
  '', '', '', ''
from generate_series(1, 70) as i
on conflict (id) do nothing;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
values (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '5eed0000-0000-4000-8000-000000000001'::uuid,
  'authenticated',
  'authenticated',
  'seed.admin@users.sorteonavidad.local',
  crypt('Seed-Admin-2026!', gen_salt('bf')),
  now(), now(), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"username":"seed.admin"}'::jsonb,
  '', '', '', ''
)
on conflict (id) do nothing;

insert into auth.identities (
  id, user_id, identity_data, provider, provider_id,
  last_sign_in_at, created_at, updated_at
)
select
  gen_random_uuid(),
  u.id,
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
  'email',
  u.id::text,
  now(), now(), now()
from auth.users u
where u.email like 'seed.%@users.sorteonavidad.local'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Families (10 families × 7 participants)
-- ---------------------------------------------------------------------------
insert into public.families (id, name, description)
select
  ('5eed1000-0000-4000-8000-' || lpad(to_hex(i), 12, '0'))::uuid,
  'Familia Seed ' || lpad(i::text, 2, '0'),
  'Familia ficticia para desarrollo'
from generate_series(1, 10) as i
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Profiles
-- ---------------------------------------------------------------------------
insert into public.profiles (id, username, display_name, account_type, status, family_id, gender_category)
select
  ('5eed2000-0000-4000-8000-' || lpad(to_hex(i), 12, '0'))::uuid,
  'seed.p' || lpad(i::text, 2, '0'),
  'Participante Seed ' || lpad(i::text, 2, '0'),
  'participant',
  'active',
  ('5eed1000-0000-4000-8000-' || lpad(to_hex(((i - 1) / 7) + 1), 12, '0'))::uuid,
  case
    when mod(i, 10) = 0 then 'neutral'
    when mod(i, 2) = 0 then 'female'
    else 'male'
  end::public.gender_category
from generate_series(1, 70) as i
on conflict (id) do nothing;

insert into public.profiles (id, username, display_name, account_type, status, family_id)
values (
  '5eed0000-0000-4000-8000-000000000001'::uuid,
  'seed.admin',
  'Administrador Seed',
  'admin',
  'active',
  null
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 4. Event and enrollment snapshot
-- ---------------------------------------------------------------------------
insert into public.events (id, name, year, event_date, budget, status)
values (
  '5eed3000-0000-4000-8000-000000000001'::uuid,
  'Sorteo Navidad 2026 (seed)',
  2026,
  '2026-12-24',
  5000.00,
  'drawn'
)
on conflict (id) do nothing;

with participants as (
  select
    p.id,
    p.family_id,
    p.display_name,
    substring(p.username from 7)::int as idx
  from public.profiles p
  where p.username like 'seed.p%'
)
insert into public.event_members (
  event_id, user_id, family_id, display_name_snapshot, membership_status
)
select
  '5eed3000-0000-4000-8000-000000000001'::uuid,
  p.id,
  p.family_id,
  p.display_name,
  'active'
from participants p
on conflict (event_id, user_id) do nothing;

-- ---------------------------------------------------------------------------
-- 5. Current draw execution
-- ---------------------------------------------------------------------------
insert into public.draw_executions (
  id, event_id, execution_number, algorithm_version, status,
  idempotency_key, is_current, started_at, completed_at, created_by
)
values (
  '5eed5000-0000-4000-8000-000000000001'::uuid,
  '5eed3000-0000-4000-8000-000000000001'::uuid,
  1,
  'seed-v1',
  'completed',
  'seed-initial',
  true,
  now(),
  now(),
  '5eed0000-0000-4000-8000-000000000001'::uuid
)
on conflict (event_id, execution_number) do nothing;

-- ---------------------------------------------------------------------------
-- 6. One-to-one ring assignment (each member gives to the next one)
-- ---------------------------------------------------------------------------
with members as (
  select
    em.id,
    row_number() over (order by em.id) as rn,
    count(*) over () as total
  from public.event_members em
  where em.event_id = '5eed3000-0000-4000-8000-000000000001'::uuid
)
insert into public.assignments (execution_id, giver_member_id, receiver_member_id)
select
  '5eed5000-0000-4000-8000-000000000001'::uuid,
  m.id,
  (select m2.id from members m2 where m2.rn = (m.rn % m.total) + 1)
from members m
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 7. Individual presentations (stored durations, pending reveal)
-- ---------------------------------------------------------------------------
with members as (
  select
    em.id,
    row_number() over (order by em.id) as rn
  from public.event_members em
  where em.event_id = '5eed3000-0000-4000-8000-000000000001'::uuid
)
insert into public.draw_presentations (
  execution_id, participant_id, animation_duration_ms, reveal_at, presentation_status
)
select
  '5eed5000-0000-4000-8000-000000000001'::uuid,
  m.id,
  4000 + ((m.rn * 137) % 8000),
  null,
  'pending'
from members m
on conflict (execution_id, participant_id) do nothing;

commit;



--no hagas esto es solo para preubas
