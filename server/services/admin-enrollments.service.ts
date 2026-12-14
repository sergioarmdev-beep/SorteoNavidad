import type { H3Event } from 'h3'
import type { EnrollmentSummary } from '../../shared/types/admin'
import {
  enrollmentBulkSchema,
  enrollmentCreateSchema,
  enrollmentUpdateSchema,
} from '../../shared/schemas/admin'
import { requireAdminUser } from './auth.service'
import { recordAdminAction } from './audit.service'
import { parseInput } from '../utils/validation'
import { useSupabaseAdmin } from '../utils/supabase'
import { getEventRecord } from '../repositories/events.repository'
import { getFamilyRecord } from '../repositories/families.repository'
import { getProfileRecord, listProfileRecords } from '../repositories/profiles.repository'
import {
  bulkCreateEventMemberRecords,
  createEventMemberRecord,
  deleteEventMemberRecord,
  getEventMemberRow,
  hasAssignmentsForMember,
  listEnrollmentSummaries,
  listEventUserIds,
  updateEventMemberRecord,
} from '../repositories/event-members.repository'
import type { EventSummary } from '../../shared/types/admin'

function assertEnrollmentMutable(eventRow: EventSummary): void {
  if (!['draft', 'ready'].includes(eventRow.status)) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Enrollments can only be changed while the event is draft or ready',
    })
  }
}

export async function listEnrollments(
  event: H3Event,
  eventId: string,
): Promise<{ enrollments: EnrollmentSummary[] }> {
  await requireAdminUser(event)
  const admin = useSupabaseAdmin(event)
  const eventRow = await getEventRecord(admin, eventId)
  if (!eventRow) throw createError({ statusCode: 404, statusMessage: 'Event not found' })
  return { enrollments: await listEnrollmentSummaries(admin, eventId) }
}

export async function addEnrollment(event: H3Event, eventId: string, input: unknown) {
  const actor = await requireAdminUser(event)
  const data = parseInput(enrollmentCreateSchema, input)
  const admin = useSupabaseAdmin(event)
  const eventRow = await getEventRecord(admin, eventId)
  if (!eventRow) throw createError({ statusCode: 404, statusMessage: 'Event not found' })
  assertEnrollmentMutable(eventRow)

  const profile = await getProfileRecord(admin, data.userId)
  if (!profile || profile.account_type !== 'participant') {
    throw createError({ statusCode: 400, statusMessage: 'Participant account not found' })
  }
  if (profile.status !== 'active') {
    throw createError({ statusCode: 409, statusMessage: 'Cannot enroll a disabled account' })
  }

  const familyId = data.familyId ?? profile.family_id
  if (!familyId) throw createError({ statusCode: 400, statusMessage: 'Participant has no family' })
  const family = await getFamilyRecord(admin, familyId)
  if (!family) throw createError({ statusCode: 400, statusMessage: 'Family not found' })

  const created = await createEventMemberRecord(admin, {
    eventId,
    userId: profile.id,
    familyId,
    displayNameSnapshot: data.displayName ?? profile.display_name ?? profile.username,
    genderCategory: profile.gender_category,
  })
  await recordAdminAction(event, actor, {
    action: 'enrollment.create',
    entityType: 'event_member',
    entityId: created.id,
    metadata: { eventId, userId: profile.id, familyId },
  })

  const enrollments = await listEnrollmentSummaries(admin, eventId)
  return { enrollment: enrollments.find((row) => row.id === created.id) ?? null }
}

export async function bulkEnroll(event: H3Event, eventId: string, input: unknown) {
  const actor = await requireAdminUser(event)
  const data = parseInput(enrollmentBulkSchema, input)
  const admin = useSupabaseAdmin(event)
  const eventRow = await getEventRecord(admin, eventId)
  if (!eventRow) throw createError({ statusCode: 404, statusMessage: 'Event not found' })
  assertEnrollmentMutable(eventRow)

  if (data.familyId) {
    const family = await getFamilyRecord(admin, data.familyId)
    if (!family) throw createError({ statusCode: 400, statusMessage: 'Family not found' })
  }
  const [profiles, enrolledIds] = await Promise.all([
    listProfileRecords(admin, { accountType: 'participant', status: 'active', familyId: data.familyId }),
    listEventUserIds(admin, eventId),
  ])

  const candidates = profiles.filter((profile) => profile.family_id && !enrolledIds.has(profile.id))
  const rows = candidates.map((profile) => ({
    eventId,
    userId: profile.id,
    familyId: profile.family_id!,
    displayNameSnapshot: profile.display_name ?? profile.username,
    genderCategory: profile.gender_category,
  }))
  await bulkCreateEventMemberRecords(admin, rows)

  await recordAdminAction(event, actor, {
    action: 'enrollment.bulk',
    entityType: 'event',
    entityId: eventId,
    metadata: {
      enrolled: rows.length,
      skipped: profiles.length - rows.length,
      familyId: data.familyId ?? null,
    },
  })

  return {
    enrolled: rows.length,
    skipped: profiles.length - rows.length,
    totalActiveParticipants: profiles.length,
  }
}

export async function updateEnrollment(
  event: H3Event,
  eventId: string,
  memberId: string,
  input: unknown,
) {
  const actor = await requireAdminUser(event)
  const data = parseInput(enrollmentUpdateSchema, input)
  const admin = useSupabaseAdmin(event)
  const eventRow = await getEventRecord(admin, eventId)
  if (!eventRow) throw createError({ statusCode: 404, statusMessage: 'Event not found' })
  assertEnrollmentMutable(eventRow)

  const member = await getEventMemberRow(admin, eventId, memberId)
  if (!member) throw createError({ statusCode: 404, statusMessage: 'Enrollment not found' })

  const updated = await updateEventMemberRecord(admin, memberId, {
    displayNameSnapshot: data.displayName,
    membershipStatus: data.membershipStatus,
  })
  await recordAdminAction(event, actor, {
    action: 'enrollment.update',
    entityType: 'event_member',
    entityId: updated.id,
    metadata: { eventId, fields: Object.keys(data) },
  })

  const enrollments = await listEnrollmentSummaries(admin, eventId)
  return { enrollment: enrollments.find((row) => row.id === updated.id) ?? null }
}

export async function removeEnrollment(event: H3Event, eventId: string, memberId: string) {
  const actor = await requireAdminUser(event)
  const admin = useSupabaseAdmin(event)
  const eventRow = await getEventRecord(admin, eventId)
  if (!eventRow) throw createError({ statusCode: 404, statusMessage: 'Event not found' })
  assertEnrollmentMutable(eventRow)

  const member = await getEventMemberRow(admin, eventId, memberId)
  if (!member) throw createError({ statusCode: 404, statusMessage: 'Enrollment not found' })
  if (await hasAssignmentsForMember(admin, memberId)) {
    throw createError({
      statusCode: 409,
      statusMessage: 'This participant is referenced by assignments and cannot be removed',
    })
  }

  await deleteEventMemberRecord(admin, memberId)
  await recordAdminAction(event, actor, {
    action: 'enrollment.delete',
    entityType: 'event_member',
    entityId: memberId,
    metadata: { eventId, userId: member.user_id },
  })
  return { ok: true }
}
