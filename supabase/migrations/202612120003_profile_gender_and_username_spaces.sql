-- =============================================================================
-- Gender belongs to the account; usernames may contain spaces
-- =============================================================================
-- Product change:
--   * The gender category is declared when the account is created, not when a
--     participant is enrolled in an event.
--   * `profiles.username` accepts single internal spaces (still normalized to
--     lowercase, no accents). The internal login email encodes them
--     (`space -> ~20`, see server/utils/identity.ts).
--
-- `event_members.gender_category` is kept as a denormalized snapshot for the
-- draw engine, but it is now derived from the profile: the triggers below fill
-- it on insert and propagate later profile edits. There is a single source of
-- truth (profiles) while the draw read path stays unchanged.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. profiles.gender_category
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists gender_category public.gender_category;

-- Existing accounts (including legacy rows) start as neutral.
update public.profiles
set gender_category = 'neutral'
where gender_category is null;

alter table public.profiles
  alter column gender_category set default 'neutral',
  alter column gender_category set not null;

create index if not exists profiles_gender_category_idx
  on public.profiles(gender_category);

-- ---------------------------------------------------------------------------
-- 2. Username format: single internal spaces allowed, no accents/symbols
-- ---------------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_username_format;

alter table public.profiles
  add constraint profiles_username_format check (
    username = btrim(username)
    and char_length(username) between 3 and 30
    and username ~ '^[a-z0-9._ -]+$'
    and username !~ ' {2,}'
  );

-- ---------------------------------------------------------------------------
-- 3. Keep the enrollment snapshot in sync with the account gender
-- ---------------------------------------------------------------------------
-- On insert (or when the member is reassigned) the profile gender wins.
create or replace function public.fn_event_member_gender_from_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  profile_gender public.gender_category;
begin
  select p.gender_category
    into profile_gender
  from public.profiles p
  where p.id = new.user_id;

  if profile_gender is not null then
    new.gender_category := profile_gender;
  end if;

  return new;
end;
$$;

drop trigger if exists event_members_gender_from_profile on public.event_members;
create trigger event_members_gender_from_profile
before insert or update of user_id, gender_category on public.event_members
for each row execute function public.fn_event_member_gender_from_profile();

-- Later edits of the account gender propagate to every enrollment.
create or replace function public.fn_propagate_profile_gender()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.gender_category is distinct from old.gender_category then
    update public.event_members
      set gender_category = new.gender_category
    where user_id = new.id
      and gender_category is distinct from new.gender_category;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_propagate_gender on public.profiles;
create trigger profiles_propagate_gender
after update of gender_category on public.profiles
for each row execute function public.fn_propagate_profile_gender();

commit;
