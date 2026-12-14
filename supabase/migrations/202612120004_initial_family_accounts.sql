-- =============================================================================
-- Initial family accounts (Christmas draw 2026)
-- =============================================================================
-- Creates the four "Familia 1..4" families and their 16 participant accounts.
--   * Login username: full name in lowercase without accents (spaces allowed).
--   * Shared family password: familia1 .. familia4.
--   * Gender is declared per account (source of truth: profiles).
--
-- Internal login email: spaces are encoded as `~20` by
-- server/utils/identity.ts (`mario quispe` -> `mario~20quispe@domain`).
--
-- Idempotent: every insert uses ON CONFLICT DO NOTHING. Apply after
-- 202612120003_profile_gender_and_username_spaces.sql.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Families
-- ---------------------------------------------------------------------------
insert into public.families (id, name, description)
values
  ('a1f00000-0000-4000-8000-000000000001'::uuid, 'Familia 1', 'Familia del sorteo de Navidad'),
  ('a1f00000-0000-4000-8000-000000000002'::uuid, 'Familia 2', 'Familia del sorteo de Navidad'),
  ('a1f00000-0000-4000-8000-000000000003'::uuid, 'Familia 3', 'Familia del sorteo de Navidad'),
  ('a1f00000-0000-4000-8000-000000000004'::uuid, 'Familia 4', 'Familia del sorteo de Navidad')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Shared family credentials (hash + plaintext copy for admin provisioning)
-- ---------------------------------------------------------------------------
insert into public.family_credentials (family_id, password_hash, password_plain)
values
  ('a1f00000-0000-4000-8000-000000000001'::uuid, crypt('familia1', gen_salt('bf')), 'familia1'),
  ('a1f00000-0000-4000-8000-000000000002'::uuid, crypt('familia2', gen_salt('bf')), 'familia2'),
  ('a1f00000-0000-4000-8000-000000000003'::uuid, crypt('familia3', gen_salt('bf')), 'familia3'),
  ('a1f00000-0000-4000-8000-000000000004'::uuid, crypt('familia4', gen_salt('bf')), 'familia4')
on conflict (family_id) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Auth identities
-- ---------------------------------------------------------------------------
with accounts(username, display_name, family_no, gender) as (
  values
    ('mario quispe',       'Mario Quispe',       1, 'male'),
    ('salome huanca',      'Salome Huanca',      1, 'female'),
    ('jhon mario quispe',  'Jhon Mario Quispe',  1, 'male'),
    ('donato quispe',      'Donato Quispe',      2, 'male'),
    ('cristina huanca',    'Cristina Huanca',    2, 'female'),
    ('cristian quispe',    'Cristian Quispe',    2, 'male'),
    ('angel quispe',       'Ángel Quispe',       2, 'male'),
    ('santiago quispe',    'Santiago Quispe',    2, 'male'),
    ('carlos tito',        'Carlos Tito',        3, 'male'),
    ('lizeth quispe',      'Lizeth Quispe',      3, 'female'),
    ('juan carlos tito',   'Juan Carlos Tito',   3, 'male'),
    ('herminia fernandez', 'Herminia Fernández', 3, 'female'),
    ('donitza camara',     'Donitza Cámara',     3, 'female'),
    ('diego gabriel tito', 'Diego Gabriel Tito', 3, 'male'),
    ('javier huanca',      'Javier Huanca',      4, 'male'),
    ('teresa condori',     'Teresa Condori',     4, 'female')
)
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000'::uuid,
  ('a1f10000-0000-4000-8000-' || lpad((row_number() over (order by a.username))::text, 12, '0'))::uuid,
  'authenticated',
  'authenticated',
  replace(a.username, ' ', '~20') || '@users.sorteonavidad.local',
  crypt('familia' || a.family_no::text, gen_salt('bf')),
  now(), now(), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('username', a.username, 'display_name', a.display_name),
  '', '', '', ''
from accounts a
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 4. Auth identity rows (required by Supabase Auth for email sign-in)
-- ---------------------------------------------------------------------------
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
where u.id::text like 'a1f10000-0000-4000-8000-%'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 5. Profiles (account + gender + family)
-- ---------------------------------------------------------------------------
with accounts(username, display_name, family_no, gender) as (
  values
    ('mario quispe',       'Mario Quispe',       1, 'male'),
    ('salome huanca',      'Salome Huanca',      1, 'female'),
    ('jhon mario quispe',  'Jhon Mario Quispe',  1, 'male'),
    ('donato quispe',      'Donato Quispe',      2, 'male'),
    ('cristina huanca',    'Cristina Huanca',    2, 'female'),
    ('cristian quispe',    'Cristian Quispe',    2, 'male'),
    ('angel quispe',       'Ángel Quispe',       2, 'male'),
    ('santiago quispe',    'Santiago Quispe',    2, 'male'),
    ('carlos tito',        'Carlos Tito',        3, 'male'),
    ('lizeth quispe',      'Lizeth Quispe',      3, 'female'),
    ('juan carlos tito',   'Juan Carlos Tito',   3, 'male'),
    ('herminia fernandez', 'Herminia Fernández', 3, 'female'),
    ('donitza camara',     'Donitza Cámara',     3, 'female'),
    ('diego gabriel tito', 'Diego Gabriel Tito', 3, 'male'),
    ('javier huanca',      'Javier Huanca',      4, 'male'),
    ('teresa condori',     'Teresa Condori',     4, 'female')
)
insert into public.profiles (
  id, username, display_name, account_type, status, family_id, gender_category
)
select
  u.id,
  a.username,
  a.display_name,
  'participant',
  'active',
  ('a1f00000-0000-4000-8000-' || lpad(a.family_no::text, 12, '0'))::uuid,
  a.gender::public.gender_category
from accounts a
join auth.users u
  on u.email = replace(a.username, ' ', '~20') || '@users.sorteonavidad.local'
on conflict do nothing;

commit;
