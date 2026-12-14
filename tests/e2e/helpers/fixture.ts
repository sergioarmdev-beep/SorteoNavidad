import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomBytes } from 'node:crypto'
import { hashPassword } from '../../../server/utils/password'
import type { GenderCategory } from '../../../shared/types/domain'
import type { APIRequestContext, Page } from '@playwright/test'
import { waitForHydration } from './hydration'

/**
 * Helpers for the Playwright admin suite.
 *
 * The suite provisions its own throwaway admin + participants with the service
 * role so it never depends on seed data or on credentials stored outside the
 * repository. Everything created here is removed in `cleanup()`.
 */

export const E2E_USERNAME_PREFIX = 'e2e'

export function hasSupabaseEnv(): boolean {
  return Boolean(
    process.env.NUXT_PUBLIC_SUPABASE_URL &&
      process.env.NUXT_PUBLIC_SUPABASE_KEY &&
      process.env.NUXT_SUPABASE_SERVICE_ROLE_KEY,
  )
}

export function internalEmail(username: string): string {
  const domain = process.env.NUXT_SUPABASE_INTERNAL_EMAIL_DOMAIN || 'users.sorteonavidad.local'
  return `${username}@${domain}`
}

export function serviceClient(): SupabaseClient {
  return createClient(
    process.env.NUXT_PUBLIC_SUPABASE_URL!,
    process.env.NUXT_SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    },
  )
}

export type E2EFixture = {
  /** Unique suffix of this run; every artifact name embeds it. */
  suffix: string
  adminUsername: string
  adminPassword: string
  participantUsername: string
  participantPassword: string
  familyId: string
  participantIds: string[]
  eventId: string | null
}

/** Retries an operation with exponential backoff (Supabase auth can hiccup). */
async function withRetry<T>(label: string, operation: () => Promise<T>, attempts = 5): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      lastError = error
      if (attempt === attempts) break
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)))
    }
  }
  throw new Error(`${label}: ${lastError instanceof Error ? lastError.message : String(lastError)}`)
}

/**
 * Creates an auth user, tolerating the "already registered" case: Supabase
 * sometimes creates the user but the response fails, so a retry would find
 * the user already there. In that case the existing user is reused.
 */
async function createAuthUser(
  admin: SupabaseClient,
  username: string,
  password: string,
  accountType: 'admin' | 'participant',
): Promise<string> {
  const email = internalEmail(username)
  return await withRetry(`create user ${username}`, async () => {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { account_type: accountType },
      user_metadata: { username },
    })
    if (!error && data.user) return data.user.id
    if (error && /already been registered|already exists/i.test(error.message)) {
      const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
      const existing = list?.users.find((user) => user.email === email)
      if (existing) return existing.id
    }
    throw new Error(error?.message ?? 'no user returned')
  })
}

/**
 * Creates an admin, a family and `participantCount` participants. The
 * participants already belong to the family so the UI test only has to cover
 * the event + enrollment part of the flow.
 *
 * Gender now belongs to the account, so callers can pass the exact
 * `genders` distribution they need (defaults to a cycle of female/male/neutral).
 */
export async function setupFixture(
  participantCount = 70,
  genders?: GenderCategory[],
): Promise<E2EFixture> {
  const admin = serviceClient()
  const suffix = randomBytes(4).toString('hex')
  const adminUsername = `${E2E_USERNAME_PREFIX}.admin.${suffix}`
  const participantUsername = `${E2E_USERNAME_PREFIX}.p.${suffix}`
  const adminPassword = `E2e-Admin-${randomBytes(8).toString('base64url')}`
  const participantPassword = `E2e-Familia-${randomBytes(8).toString('base64url')}`
  const cycle: GenderCategory[] = ['female', 'male', 'neutral']
  const participantGenders = Array.from(
    { length: participantCount },
    (_, index) => genders?.[index] ?? cycle[index % cycle.length]!,
  )

  const adminUserId = await createAuthUser(admin, adminUsername, adminPassword, 'admin')
  const { error: adminProfileError } = await admin.from('profiles').upsert({
    id: adminUserId,
    username: adminUsername,
    display_name: 'E2E Administrador',
    account_type: 'admin',
    status: 'active',
    family_id: null,
  })
  if (adminProfileError) {
    throw new Error(`admin profile: ${adminProfileError.message}`)
  }

  const { data: family, error: familyError } = await admin
    .from('families')
    .insert({ name: `Familia E2E ${suffix}`, description: 'Familia temporal de pruebas E2E' })
    .select('id')
    .single()
  if (familyError || !family) {
    throw new Error(`family: ${familyError?.message ?? 'no data'}`)
  }

  // Shared family credential (never plaintext in the database).
  const { error: credentialError } = await admin.from('family_credentials').insert({
    family_id: family.id,
    password_hash: hashPassword(participantPassword),
  })
  if (credentialError) {
    throw new Error(`family credential: ${credentialError.message}`)
  }

  const participantIds: string[] = []
  const usernames: string[] = []
  for (let i = 0; i < participantCount; i += 1) {
    const username = `${participantUsername}.${String(i + 1).padStart(2, '0')}`
    usernames.push(username)
    participantIds.push(
      await createAuthUser(admin, username, participantPassword, 'participant'),
    )
  }

  const { error: profilesError } = await admin.from('profiles').upsert(
    participantIds.map((id, index) => ({
      id,
      username: usernames[index],
      display_name: `E2E Participante ${index + 1}`,
      account_type: 'participant',
      status: 'active',
      family_id: family.id,
      gender_category: participantGenders[index],
    })),
  )
  if (profilesError) {
    throw new Error(`participant profiles: ${profilesError.message}`)
  }

  return {
    suffix,
    adminUsername,
    adminPassword,
    participantUsername: usernames[0],
    participantPassword,
    familyId: family.id,
    participantIds,
    eventId: null,
  }
}

/** Waits for hydration and performs the login through the real UI form. */
export async function loginThroughUi(
  page: Page,
  username: string,
  password: string,
): Promise<void> {
  await page.goto('/login')
  await waitForHydration(page)
  await page.getByLabel('Usuario').fill(username)
  await page.getByLabel('Contraseña').fill(password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
}

/**
 * Copies the session cookies of an authenticated browser context into a
 * standalone API context. Using a dedicated context avoids any interference
 * with the shared browser cookie jar when tests run in parallel.
 */
export async function apiContextWithSession(
  page: Page,
  baseURL: string,
): Promise<APIRequestContext> {
  const cookies = await page.context().cookies()
  const browser = page.context().browser()
  if (!browser) throw new Error('El contexto del navegador no está disponible')
  const context = await browser.newContext({ baseURL })
  await context.addCookies(
    cookies.map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      httpOnly: cookie.httpOnly,
      secure: cookie.secure,
      sameSite: cookie.sameSite,
    })),
  )
  return context.request
}

/**
 * Removes every artifact created by this run.
 *
 * The cleanup is scoped to the run suffix so it never touches artifacts that
 * belong to another spec running in parallel (Playwright runs files
 * concurrently). Leftovers of interrupted runs can be removed with
 * `pnpm e2e:cleanup`.
 */
export async function cleanupFixture(fixture: E2EFixture | null): Promise<void> {
  if (!fixture) return
  const admin = serviceClient()
  const { suffix } = fixture

  try {
    // Events created by this run (the one under test + any created in the UI).
    const { data: events } = await admin
      .from('events')
      .select('id')
      .like('name', `Sorteo E2E ${suffix}`)
    const eventIds = (events ?? []).map((row) => row.id as string)
    if (fixture.eventId && !eventIds.includes(fixture.eventId)) {
      eventIds.push(fixture.eventId)
    }

    for (const eventId of eventIds) {
      const { data: executions } = await admin
        .from('draw_executions')
        .select('id')
        .eq('event_id', eventId)
      const executionIds = (executions ?? []).map((row) => row.id as string)
      if (executionIds.length > 0) {
        await admin.from('assignments').delete().in('execution_id', executionIds)
        await admin.from('draw_presentations').delete().in('execution_id', executionIds)
        await admin.from('draw_executions').delete().in('id', executionIds)
      }
      await admin.from('event_members').delete().eq('event_id', eventId)
      await admin.from('events').delete().eq('id', eventId)
    }
    if (eventIds.length > 0) {
      await admin.from('audit_log').delete().in('entity_id', eventIds)
    }

    // Profiles of this run: the admin, the participants and the ones created
    // through the UI.
    const { data: profiles } = await admin
      .from('profiles')
      .select('id')
      .or(
        [
          `username.eq.${E2E_USERNAME_PREFIX}.admin.${suffix}`,
          `username.eq.${E2E_USERNAME_PREFIX}.ui.${suffix}`,
          `username.like.${E2E_USERNAME_PREFIX}.p.${suffix}.%`,
        ].join(','),
      )
    const profileIds = (profiles ?? []).map((row) => row.id as string)

    if (profileIds.length > 0) {
      await admin.from('event_members').delete().in('user_id', profileIds)
      await admin.from('audit_log').delete().in('entity_id', profileIds)
      for (const id of profileIds) {
        await admin.auth.admin.deleteUser(id)
      }
    }

    // Families of this run (fixture + UI) and their credentials
    // (family_credentials cascades on delete).
    const { data: families } = await admin
      .from('families')
      .select('id')
      .or(`name.eq.Familia E2E ${suffix},name.eq.Familia UI ${suffix}`)
    const familyIds = (families ?? []).map((row) => row.id as string)
    if (fixture.familyId && !familyIds.includes(fixture.familyId)) {
      familyIds.push(fixture.familyId)
    }
    if (familyIds.length > 0) {
      await admin.from('audit_log').delete().in('entity_id', familyIds)
      await admin.from('families').delete().in('id', familyIds)
    }
  } catch (error) {
    console.warn(
      `[e2e] cleanup incomplete: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
