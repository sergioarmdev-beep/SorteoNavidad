import type { SupabaseClient } from '@supabase/supabase-js'
import type { AccountStatus, AccountType } from '../../shared/types/auth'
import type { GenderCategory } from '../../shared/types/domain'
import type { ParticipantSummary } from '../../shared/types/admin'
import { familyNameMap } from './families.repository'
import { isUniqueViolation, throwDbError } from '../utils/db-errors'

export type ProfileRow = {
  id: string
  username: string
  display_name: string | null
  account_type: AccountType
  status: AccountStatus
  family_id: string | null
  gender_category: GenderCategory
  created_at: string
  updated_at: string
}

export const PROFILE_COLUMNS =
  'id, username, display_name, account_type, status, family_id, gender_category, created_at, updated_at'

export function toParticipantSummary(
  row: ProfileRow,
  familyName: string | null = null,
): ParticipantSummary {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    accountType: row.account_type,
    status: row.status,
    familyId: row.family_id,
    familyName,
    genderCategory: row.gender_category,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listProfileRecords(
  client: SupabaseClient,
  filters: { accountType?: AccountType; familyId?: string; status?: AccountStatus } = {},
): Promise<ProfileRow[]> {
  let query = client.from('profiles').select(PROFILE_COLUMNS).order('username', { ascending: true })
  if (filters.accountType) query = query.eq('account_type', filters.accountType)
  if (filters.familyId) query = query.eq('family_id', filters.familyId)
  if (filters.status) query = query.eq('status', filters.status)
  const { data, error } = await query
  if (error) throwDbError('Failed to list accounts', error)
  return (data ?? []) as ProfileRow[]
}

export async function listParticipantSummaries(
  client: SupabaseClient,
  filters: { familyId?: string; status?: AccountStatus } = {},
): Promise<ParticipantSummary[]> {
  const [rows, names] = await Promise.all([
    listProfileRecords(client, { ...filters, accountType: 'participant' }),
    familyNameMap(client),
  ])
  return rows.map((row) => toParticipantSummary(row, row.family_id ? names.get(row.family_id) ?? null : null))
}

export async function getProfileRecord(
  client: SupabaseClient,
  id: string,
): Promise<ProfileRow | null> {
  const { data, error } = await client.from('profiles').select(PROFILE_COLUMNS).eq('id', id).maybeSingle()
  if (error) throwDbError('Failed to load account', error)
  return (data as ProfileRow | null) ?? null
}

export async function createProfileRecord(
  client: SupabaseClient,
  input: {
    id: string
    username: string
    displayName: string | null
    accountType: AccountType
    status?: AccountStatus
    familyId: string | null
    genderCategory: GenderCategory
  },
): Promise<ProfileRow> {
  const { data, error } = await client
    .from('profiles')
    .insert({
      id: input.id,
      username: input.username,
      display_name: input.displayName,
      account_type: input.accountType,
      status: input.status ?? 'active',
      family_id: input.familyId,
      gender_category: input.genderCategory,
    })
    .select(PROFILE_COLUMNS)
    .single()
  if (error || !data) {
    if (isUniqueViolation(error)) {
      throw createError({ statusCode: 409, statusMessage: 'Username already exists' })
    }
    throwDbError('Failed to create profile', error)
  }
  return data as ProfileRow
}

export async function updateProfileRecord(
  client: SupabaseClient,
  id: string,
  input: {
    displayName?: string
    status?: AccountStatus
    familyId?: string | null
    genderCategory?: GenderCategory
  },
): Promise<ProfileRow> {
  const patch: Record<string, unknown> = {}
  if (input.displayName !== undefined) patch.display_name = input.displayName
  if (input.status !== undefined) patch.status = input.status
  if (input.familyId !== undefined) patch.family_id = input.familyId
  if (input.genderCategory !== undefined) patch.gender_category = input.genderCategory
  const { data, error } = await client
    .from('profiles')
    .update(patch)
    .eq('id', id)
    .select(PROFILE_COLUMNS)
    .maybeSingle()
  if (error) throwDbError('Failed to update account', error)
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Account not found' })
  return data as ProfileRow
}

export async function deleteProfileRecord(client: SupabaseClient, id: string): Promise<void> {
  const { error } = await client.from('profiles').delete().eq('id', id)
  if (error) throwDbError('Failed to delete profile', error)
}

export async function countProfiles(
  client: SupabaseClient,
  filters: { accountType?: AccountType } = {},
): Promise<number> {
  let query = client.from('profiles').select('id', { count: 'exact', head: true })
  if (filters.accountType) query = query.eq('account_type', filters.accountType)
  const { count, error } = await query
  if (error) throwDbError('Failed to count accounts', error)
  return count ?? 0
}
