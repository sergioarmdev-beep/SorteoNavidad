import type { SupabaseClient } from '@supabase/supabase-js'
import type { GenderCategory, MembershipStatus } from '../../shared/types/domain'
import type { EnrollmentSummary } from '../../shared/types/admin'
import { familyNameMap } from './families.repository'
import { throwDbError, isUniqueViolation } from '../utils/db-errors'

export type EventMemberRow = {
  id: string
  event_id: string
  user_id: string
  family_id: string
  display_name_snapshot: string
  gender_category: GenderCategory
  membership_status: MembershipStatus
  created_at: string
  updated_at: string
}

export const EVENT_MEMBER_COLUMNS =
  'id, event_id, user_id, family_id, display_name_snapshot, gender_category, membership_status, created_at, updated_at'

type ProfileLiteRow = {
  id: string
  username: string
  display_name: string | null
}

export async function listEventMemberRows(
  client: SupabaseClient,
  eventId: string,
): Promise<EventMemberRow[]> {
  const { data, error } = await client
    .from('event_members')
    .select(EVENT_MEMBER_COLUMNS)
    .eq('event_id', eventId)
    .order('display_name_snapshot', { ascending: true })
  if (error) throwDbError('Failed to list enrollments', error)
  return (data ?? []) as EventMemberRow[]
}

export async function listEnrollmentSummaries(
  client: SupabaseClient,
  eventId: string,
): Promise<EnrollmentSummary[]> {
  const rows = await listEventMemberRows(client, eventId)
  if (rows.length === 0) return []

  const [{ data: profiles, error: profileError }, names] = await Promise.all([
    client
      .from('profiles')
      .select('id, username, display_name')
      .in('id', rows.map((row) => row.user_id)),
    familyNameMap(client),
  ])
  if (profileError) throwDbError('Failed to load enrolled accounts', profileError)

  const profileById = new Map(
    ((profiles ?? []) as ProfileLiteRow[]).map((profile) => [profile.id, profile]),
  )
  return rows.map((row) => {
    const profile = profileById.get(row.user_id)
    return {
      id: row.id,
      eventId: row.event_id,
      userId: row.user_id,
      username: profile?.username ?? '—',
      displayName: profile?.display_name ?? null,
      familyId: row.family_id,
      familyName: names.get(row.family_id) ?? null,
      displayNameSnapshot: row.display_name_snapshot,
      genderCategory: row.gender_category,
      membershipStatus: row.membership_status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  })
}

export async function getEventMemberRow(
  client: SupabaseClient,
  eventId: string,
  memberId: string,
): Promise<EventMemberRow | null> {
  const { data, error } = await client
    .from('event_members')
    .select(EVENT_MEMBER_COLUMNS)
    .eq('event_id', eventId)
    .eq('id', memberId)
    .maybeSingle()
  if (error) throwDbError('Failed to load enrollment', error)
  return (data as EventMemberRow | null) ?? null
}

export async function createEventMemberRecord(
  client: SupabaseClient,
  input: {
    eventId: string
    userId: string
    familyId: string
    displayNameSnapshot: string
    genderCategory: GenderCategory
    membershipStatus?: MembershipStatus
  },
): Promise<EventMemberRow> {
  const { data, error } = await client
    .from('event_members')
    .insert({
      event_id: input.eventId,
      user_id: input.userId,
      family_id: input.familyId,
      display_name_snapshot: input.displayNameSnapshot,
      gender_category: input.genderCategory,
      membership_status: input.membershipStatus ?? 'active',
    })
    .select(EVENT_MEMBER_COLUMNS)
    .single()
  if (error || !data) {
    if (isUniqueViolation(error)) {
      throw createError({ statusCode: 409, statusMessage: 'Participant is already enrolled in this event' })
    }
    throwDbError('Failed to enroll participant', error)
  }
  return data as EventMemberRow
}

export async function bulkCreateEventMemberRecords(
  client: SupabaseClient,
  rows: Array<{
    eventId: string
    userId: string
    familyId: string
    displayNameSnapshot: string
    genderCategory: GenderCategory
  }>,
): Promise<EventMemberRow[]> {
  if (rows.length === 0) return []
  const { data, error } = await client
    .from('event_members')
    .insert(
      rows.map((row) => ({
        event_id: row.eventId,
        user_id: row.userId,
        family_id: row.familyId,
        display_name_snapshot: row.displayNameSnapshot,
        gender_category: row.genderCategory,
        membership_status: 'active' as const,
      })),
    )
    .select(EVENT_MEMBER_COLUMNS)
  if (error || !data) {
    if (isUniqueViolation(error)) {
      throw createError({ statusCode: 409, statusMessage: 'Some participants are already enrolled' })
    }
    throwDbError('Failed to enroll participants', error)
  }
  return data as EventMemberRow[]
}

export async function updateEventMemberRecord(
  client: SupabaseClient,
  memberId: string,
  input: {
    displayNameSnapshot?: string
    membershipStatus?: MembershipStatus
  },
): Promise<EventMemberRow> {
  const patch: Record<string, unknown> = {}
  if (input.displayNameSnapshot !== undefined) patch.display_name_snapshot = input.displayNameSnapshot
  if (input.membershipStatus !== undefined) patch.membership_status = input.membershipStatus
  const { data, error } = await client
    .from('event_members')
    .update(patch)
    .eq('id', memberId)
    .select(EVENT_MEMBER_COLUMNS)
    .maybeSingle()
  if (error) throwDbError('Failed to update enrollment', error)
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Enrollment not found' })
  return data as EventMemberRow
}

export async function deleteEventMemberRecord(
  client: SupabaseClient,
  memberId: string,
): Promise<void> {
  const { error } = await client.from('event_members').delete().eq('id', memberId)
  if (error) throwDbError('Failed to remove enrollment', error)
}

export async function listEventUserIds(
  client: SupabaseClient,
  eventId: string,
): Promise<Set<string>> {
  const { data, error } = await client.from('event_members').select('user_id').eq('event_id', eventId)
  if (error) throwDbError('Failed to list enrolled accounts', error)
  return new Set(((data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id))
}

export async function hasAssignmentsForMember(
  client: SupabaseClient,
  memberId: string,
): Promise<boolean> {
  const { count, error } = await client
    .from('assignments')
    .select('id', { count: 'exact', head: true })
    .or(`giver_member_id.eq.${memberId},receiver_member_id.eq.${memberId}`)
  if (error) throwDbError('Failed to check member assignments', error)
  return (count ?? 0) > 0
}

export async function countActiveEventMembers(
  client: SupabaseClient,
  eventId: string,
): Promise<number> {
  const { count, error } = await client
    .from('event_members')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', eventId)
    .eq('membership_status', 'active')
  if (error) throwDbError('Failed to count active members', error)
  return count ?? 0
}

export async function countEventMembersByFamily(
  client: SupabaseClient,
  familyId: string,
): Promise<number> {
  const { count, error } = await client
    .from('event_members')
    .select('id', { count: 'exact', head: true })
    .eq('family_id', familyId)
  if (error) throwDbError('Failed to check family history', error)
  return count ?? 0
}

export async function countMembershipsForUser(
  client: SupabaseClient,
  userId: string,
): Promise<number> {
  const { count, error } = await client
    .from('event_members')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
  if (error) throwDbError('Failed to check user enrollments', error)
  return count ?? 0
}
