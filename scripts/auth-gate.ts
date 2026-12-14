/**
 * Auth gate §8.3 — automated validation against a real Supabase project.
 *
 * Prerequisites:
 *   1. Apply the migrations in `supabase/migrations/`.
 *   2. Configure `.env` (public URL/key + service role key) and start the app (`pnpm dev`).
 *   3. Export an existing admin's credentials for this run only:
 *        AUTH_GATE_ADMIN_USERNAME=admin AUTH_GATE_ADMIN_PASSWORD=... pnpm auth:gate
 *
 * The script creates a temporary family and two temporary participants, validates the
 * checklist, and deletes everything in a `finally` block. It never prints passwords.
 *
 * Read-only connectivity check (no data created):
 *   pnpm auth:gate:check
 */
import { createClient } from '@supabase/supabase-js'
import { randomBytes } from 'node:crypto'

const BASE_URL = process.env.AUTH_GATE_BASE_URL ?? 'http://localhost:3000'
const CHECK_ONLY = process.argv.includes('--check')

type Session = { cookies: Map<string, string> }

function env(name: string, ...aliases: string[]): string | undefined {
  for (const key of [name, ...aliases]) {
    const value = process.env[key]
    if (value && value.trim()) return value.trim()
  }
  return undefined
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function cookieHeader(session: Session): string {
  return Array.from(session.cookies, ([name, value]) => `${name}=${value}`).join('; ')
}

function absorbCookies(response: Response, session: Session): void {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] }
  const setCookies = headers.getSetCookie ? headers.getSetCookie() : []
  for (const raw of setCookies) {
    const [pair, ...attributes] = raw.split(';')
    const separator = pair.indexOf('=')
    if (separator <= 0) continue

    const name = pair.slice(0, separator).trim()
    const value = pair.slice(separator + 1).trim()
    const expired = attributes.some(
      (attribute) => /^\s*max-age\s*=\s*0\s*$/i.test(attribute) || /1970/i.test(attribute),
    )

    if (expired || value === '') session.cookies.delete(name)
    else session.cookies.set(name, value)
  }
}

async function api(
  path: string,
  init: RequestInit = {},
  session?: Session,
): Promise<{ status: number; data: any }> {
  const headers = new Headers(init.headers)
  headers.set('content-type', 'application/json')
  if (session && session.cookies.size > 0) headers.set('cookie', cookieHeader(session))

  const response = await fetch(new URL(path, BASE_URL), { ...init, headers, redirect: 'manual' })
  if (session) absorbCookies(response, session)

  const text = await response.text()
  let data: any = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  return { status: response.status, data }
}

async function login(username: string, password: string) {
  const session: Session = { cookies: new Map() }
  const response = await api(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ username, password }) },
    session,
  )
  assert(response.status === 200, `login for ${username} returned ${response.status}`)
  assert(response.data?.user?.id, `login for ${username} returned no user`)
  return { session, user: response.data.user as { id: string; username: string } }
}

async function main(): Promise<void> {
  const supabaseUrl = env('NUXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL')
  const serviceRoleKey = env('NUXT_SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_ROLE_KEY')
  assert(supabaseUrl, 'Missing NUXT_PUBLIC_SUPABASE_URL')
  assert(serviceRoleKey, 'Missing NUXT_SUPABASE_SERVICE_ROLE_KEY')

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const health = await admin.auth.admin.listUsers({ perPage: 1 })
  assert(!health.error, `Supabase admin connectivity failed: ${health.error?.message}`)
  console.log('PASS  Supabase admin connectivity')

  const schemaCheck = await admin
    .from('profiles')
    .select('sessions_valid_after')
    .limit(1)
  if (schemaCheck.error) {
    if (schemaCheck.error.code === '42703') {
      throw new Error(
        'Missing profiles.sessions_valid_after. Apply supabase/migrations/202612110002_auth_session_version.sql before running the gate.',
      )
    }
    throw new Error(`profiles schema check failed: ${schemaCheck.error.message}`)
  }
  console.log('PASS  profiles schema includes sessions_valid_after')

  if (CHECK_ONLY) {
    console.log(`CHECK OK  ${BASE_URL} (no data created)`)
    return
  }

  const bootstrapAdmin = process.argv.includes('--bootstrap-admin')
  let adminUsername = env('AUTH_GATE_ADMIN_USERNAME')
  let adminPassword = env('AUTH_GATE_ADMIN_PASSWORD')
  assert(
    (adminUsername && adminPassword) || bootstrapAdmin,
    'Set AUTH_GATE_ADMIN_USERNAME/AUTH_GATE_ADMIN_PASSWORD or pass --bootstrap-admin',
  )

  const createdUserIds: string[] = []
  let familyId: string | null = null

  if (!adminUsername || !adminPassword) {
    const suffix = randomBytes(4).toString('hex')
    adminUsername = `gate.admin.${suffix}`
    adminPassword = `Gate-${randomBytes(12).toString('base64url')}`
    const internalDomain =
      env('NUXT_SUPABASE_INTERNAL_EMAIL_DOMAIN') ?? 'users.sorteonavidad.local'

    const { data: created, error: createAdminError } = await admin.auth.admin.createUser({
      email: `${adminUsername}@${internalDomain}`,
      password: adminPassword,
      email_confirm: true,
      app_metadata: { account_type: 'admin' },
    })
    assert(
      !createAdminError && created?.user,
      `temporary admin creation failed: ${createAdminError?.message}`,
    )
    createdUserIds.push(created.user.id)

    const profile = await admin.from('profiles').insert({
      id: created.user.id,
      username: adminUsername,
      display_name: 'Auth gate temporary admin',
      account_type: 'admin',
      status: 'active',
      family_id: null,
    })
    if (profile.error) {
      await admin.auth.admin.deleteUser(created.user.id)
      throw new Error(`temporary admin profile creation failed: ${profile.error.message}`)
    }
    console.log('PASS  temporary admin created (deleted at the end)')
  }

  async function cleanup(): Promise<void> {
    let ok = true

    // First pass: participants cascade their profiles, but the temporary admin is still
    // referenced by family_credentials.updated_by, so it may fail until the family is gone.
    const pending: string[] = []
    for (const id of createdUserIds) {
      const { error } = await admin.auth.admin.deleteUser(id)
      if (error) pending.push(id)
    }

    if (familyId) {
      // Removes family_credentials (on delete cascade) and the profiles' family reference.
      const { error } = await admin.from('families').delete().eq('id', familyId)
      if (error) {
        ok = false
        console.warn(`WARN  cleanup family: ${error.message}`)
      }
    }

    // Second pass: now the admin can be deleted without foreign-key conflicts.
    for (const id of pending) {
      const { error } = await admin.auth.admin.deleteUser(id)
      if (error) {
        ok = false
        console.warn(`WARN  cleanup user ${id.slice(0, 8)}…: ${error.message}`)
      }
    }

    if ((createdUserIds.length > 0 || familyId) && ok) {
      console.log('PASS  temporary gate data removed')
    }
  }

  try {
    const adminSession = await login(adminUsername, adminPassword)
    assert(adminSession.user.username === adminUsername.toLowerCase(), 'admin identity mismatch')
    const me = await api('/api/auth/me', {}, adminSession.session)
    assert(me.data?.user?.accountType === 'admin', 'admin session is not administrative')
    console.log('PASS  admin login and administrative identity')

    const suffix = randomBytes(4).toString('hex')
    const familyResponse = await api(
      '/api/admin/families',
      { method: 'POST', body: JSON.stringify({ name: `Auth gate ${suffix}` }) },
      adminSession.session,
    )
    assert(familyResponse.status === 200, `create family returned ${familyResponse.status}`)
    familyId = familyResponse.data?.id as string
    assert(familyId, 'create family returned no id')
    console.log('PASS  family created')

    const sharedPassword = `Gate-${randomBytes(12).toString('base64url')}`
    const usernameA = `gate.a.${suffix}`
    const usernameB = `gate.b.${suffix}`

    async function createParticipant(username: string): Promise<string> {
      const response = await api(
        '/api/admin/users',
        {
          method: 'POST',
          body: JSON.stringify({
            username,
            displayName: `Gate ${username}`,
            accountType: 'participant',
            familyId,
            genderCategory: 'female',
            password: sharedPassword,
          }),
        },
        adminSession.session,
      )
      assert(response.status === 200, `create participant ${username} returned ${response.status}`)
      assert(response.data?.id, `create participant ${username} returned no id`)
      createdUserIds.push(response.data.id as string)
      return response.data.id as string
    }

    const memberAId = await createParticipant(usernameA)
    const memberBId = await createParticipant(usernameB)
    console.log('PASS  two participants created with the same family password')

    const memberA = await login(usernameA, sharedPassword)
    const memberB = await login(usernameB, sharedPassword)
    assert(memberA.user.id === memberAId, 'member A session identity mismatch')
    assert(memberB.user.id === memberBId, 'member B session identity mismatch')
    assert(memberA.user.id !== memberB.user.id, 'sessions are not individual')
    console.log('PASS  same family password, different individual sessions')

    const meA = await api('/api/auth/me', {}, memberA.session)
    const meB = await api('/api/auth/me', {}, memberB.session)
    assert(meA.data?.user?.id === memberAId, 'GET /api/auth/me returned the wrong identity for A')
    assert(meB.data?.user?.id === memberBId, 'GET /api/auth/me returned the wrong identity for B')
    console.log('PASS  GET /api/auth/me returns each individual identity')

    const assignmentA = await api('/api/me/assignment', {}, memberA.session)
    assert(
      assignmentA.data?.userId === memberAId,
      'GET /api/me/assignment is not scoped to the session identity',
    )
    console.log('PASS  assignment endpoint scopes to the authenticated identity')

    const newPassword = `Gate-${randomBytes(12).toString('base64url')}`
    const reset = await api(
      '/api/admin/family-password',
      { method: 'POST', body: JSON.stringify({ familyId, newPassword }) },
      adminSession.session,
    )
    assert(reset.status === 200, `family password reset returned ${reset.status}`)
    console.log('PASS  family password reset')

    const oldPasswordLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: usernameA, password: sharedPassword }),
    })
    assert(
      oldPasswordLogin.status === 401,
      `old family password still works (status ${oldPasswordLogin.status})`,
    )
    console.log('PASS  old family password rejected')

    const staleA = await api('/api/auth/me', {}, memberA.session)
    const staleB = await api('/api/auth/me', {}, memberB.session)
    assert(staleA.data?.user === null, 'existing session A is still valid after reset')
    assert(staleB.data?.user === null, 'existing session B is still valid after reset')
    console.log('PASS  existing sessions invalidated after the family password reset')

    const newLoginA = await login(usernameA, newPassword)
    const newLoginB = await login(usernameB, newPassword)
    assert(newLoginA.user.id === memberAId, 'new password login identity mismatch for A')
    assert(newLoginB.user.id === memberBId, 'new password login identity mismatch for B')
    console.log('PASS  new family password works for both members')

    console.log('\nAUTH GATE §8.3 PASSED')
  } finally {
    await cleanup()
  }
}

main().catch((error: unknown) => {
  console.error(`\nAUTH GATE FAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
