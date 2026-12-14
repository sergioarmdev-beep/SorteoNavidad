import type { H3Event } from 'h3'
import { z } from 'zod'
import type { ParticipantSummary } from '../../shared/types/admin'
import { userUpdateSchema } from '../../shared/schemas/admin'
import { requireAdminUser } from './auth.service'
import { recordAdminAction } from './audit.service'
import { parseInput } from '../utils/validation'
import { useSupabaseAdmin } from '../utils/supabase'
import {
  deleteProfileRecord,
  getProfileRecord,
  listParticipantSummaries,
  listProfileRecords,
  toParticipantSummary,
  updateProfileRecord,
} from '../repositories/profiles.repository'
import { familyNameMap, getFamilyRecord } from '../repositories/families.repository'
import {
  countMembershipsForUser,
  listEventUserIds,
} from '../repositories/event-members.repository'
import { getEventRecord } from '../repositories/events.repository'
import { hasExecutionsCreatedBy } from '../repositories/history.repository'

const userListQuerySchema = z.object({
  accountType: z.enum(['admin', 'participant']).optional(),
  familyId: z.string().uuid().optional(),
  status: z.enum(['active', 'disabled']).optional(),
})

export async function listParticipants(
  event: H3Event,
  query: unknown = {},
): Promise<{ participants: ParticipantSummary[] }> {
  await requireAdminUser(event)
  const parsed = userListQuerySchema.safeParse(query)
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid query' })
  const admin = useSupabaseAdmin(event)
  return { participants: await listParticipantSummaries(admin, parsed.data) }
}

export async function listAccounts(event: H3Event, query: unknown = {}) {
  await requireAdminUser(event)
  const parsed = userListQuerySchema.safeParse(query)
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid query' })
  const admin = useSupabaseAdmin(event)
  const rows = await listParticipantSummaries(admin, parsed.data)
  if (parsed.data.accountType === 'participant') return { accounts: rows }
  // Include admins too: list every matching profile and resolve family names.
  const allRows = await listProfileRecords(admin, parsed.data)
  const names = await familyNameMap(admin)
  return {
    accounts: allRows.map((row) =>
      toParticipantSummary(row, row.family_id ? names.get(row.family_id) ?? null : null),
    ),
  }
}

export async function updateUser(event: H3Event, userId: string, input: unknown) {
  const actor = await requireAdminUser(event)
  const data = parseInput(userUpdateSchema, input)
  const admin = useSupabaseAdmin(event)
  const target = await getProfileRecord(admin, userId)
  if (!target) throw createError({ statusCode: 404, statusMessage: 'Account not found' })

  if (target.id === actor.id && data.status === 'disabled') {
    throw createError({ statusCode: 400, statusMessage: 'You cannot disable your own account' })
  }
  if (target.account_type === 'admin' && data.familyId !== undefined && data.familyId !== null) {
    throw createError({ statusCode: 400, statusMessage: 'Administrators cannot belong to a family' })
  }
  if (target.account_type === 'participant' && data.familyId === null) {
    throw createError({ statusCode: 400, statusMessage: 'Participants require a family' })
  }
  if (data.familyId) {
    const family = await getFamilyRecord(admin, data.familyId)
    if (!family) throw createError({ statusCode: 400, statusMessage: 'Family not found' })
  }

  const row = await updateProfileRecord(admin, userId, data)
  await recordAdminAction(event, actor, {
    action: 'user.update',
    entityType: 'profile',
    entityId: row.id,
    metadata: { fields: Object.keys(data), username: row.username },
  })
  const names = await familyNameMap(admin)
  return {
    account: toParticipantSummary(row, row.family_id ? names.get(row.family_id) ?? null : null),
  }
}

export async function deleteUser(event: H3Event, userId: string) {
  const actor = await requireAdminUser(event)
  if (userId === actor.id) {
    throw createError({ statusCode: 400, statusMessage: 'You cannot delete your own account' })
  }
  const admin = useSupabaseAdmin(event)
  const target = await getProfileRecord(admin, userId)
  if (!target) throw createError({ statusCode: 404, statusMessage: 'Account not found' })

  if ((await countMembershipsForUser(admin, userId)) > 0) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Cannot delete an account with event enrollments. Remove them from events first.',
    })
  }
  if (await hasExecutionsCreatedBy(admin, userId)) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Cannot delete an account that created draw executions (history must be preserved).',
    })
  }

  const { error } = await admin.auth.admin.deleteUser(userId)
  if (error) {
    // The profile may exist without an Auth identity in a broken state; clean it up.
    await deleteProfileRecord(admin, userId)
  }

  await recordAdminAction(event, actor, {
    action: 'user.delete',
    entityType: 'profile',
    entityId: userId,
    metadata: { username: target.username, accountType: target.account_type },
  })
  return { ok: true }
}

export async function listAvailableParticipants(event: H3Event, eventId: string) {
  await requireAdminUser(event)
  const admin = useSupabaseAdmin(event)
  const domainEvent = await getEventRecord(admin, eventId)
  if (!domainEvent) throw createError({ statusCode: 404, statusMessage: 'Event not found' })

  const [participants, enrolledIds] = await Promise.all([
    listParticipantSummaries(admin, { status: 'active' }),
    listEventUserIds(admin, eventId),
  ])
  return { participants: participants.filter((participant) => !enrolledIds.has(participant.id)) }
}
