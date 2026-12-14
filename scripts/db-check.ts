/**
 * Domain schema check (Phase 2).
 *
 * Verifies that the domain migration is applied and the expected tables, columns,
 * enums and authorization helpers are reachable through PostgREST.
 *
 * Usage:
 *   pnpm db:check
 *
 * Requires NUXT_PUBLIC_SUPABASE_URL and NUXT_SUPABASE_SERVICE_ROLE_KEY in `.env`.
 * Read-only: it never creates or mutates data.
 */
import { createClient } from '@supabase/supabase-js'

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'

function env(name: string, ...aliases: string[]): string | undefined {
  for (const key of [name, ...aliases]) {
    const value = process.env[key]
    if (value && value.trim()) return value.trim()
  }
  return undefined
}

const supabaseUrl = env('NUXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL')
const serviceRoleKey = env('NUXT_SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_ROLE_KEY')

if (!supabaseUrl || !serviceRoleKey) {
  console.error('DB CHECK FAILED: missing NUXT_PUBLIC_SUPABASE_URL or NUXT_SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const TABLES: Array<{ table: string; columns: string }> = [
  { table: 'events', columns: 'id, name, year, event_date, budget, status, created_at, updated_at' },
  {
    table: 'profiles',
    columns:
      'id, username, display_name, account_type, status, family_id, gender_category, created_at, updated_at',
  },
  {
    table: 'event_members',
    columns:
      'id, event_id, user_id, family_id, display_name_snapshot, gender_category, membership_status, created_at, updated_at',
  },
  {
    table: 'draw_executions',
    columns:
      'id, event_id, execution_number, algorithm_version, status, idempotency_key, is_current, started_at, completed_at, created_by, created_at',
  },
  {
    table: 'assignments',
    columns: 'id, execution_id, giver_member_id, receiver_member_id, created_at',
  },
  {
    table: 'draw_presentations',
    columns:
      'id, execution_id, participant_id, animation_duration_ms, reveal_at, presentation_status, started_at, completed_at, created_at',
  },
  {
    table: 'audit_log',
    columns: 'id, actor_id, action, entity_type, entity_id, metadata, created_at',
  },
]

const RPC_CHECKS: Array<{ name: string; args: Record<string, string> }> = [
  { name: 'is_event_member', args: { p_event_id: ZERO_UUID } },
  {
    name: 'can_view_assignment',
    args: { p_execution_id: ZERO_UUID, p_giver_member_id: ZERO_UUID },
  },
  {
    name: 'can_view_presentation',
    args: { p_execution_id: ZERO_UUID, p_participant_id: ZERO_UUID },
  },
]

const failures: string[] = []

function pass(label: string) {
  console.log(`PASS  ${label}`)
}

function fail(label: string, message: string) {
  failures.push(`${label}: ${message}`)
  console.error(`FAIL  ${label}: ${message}`)
}

async function main() {
  const health = await admin.auth.admin.listUsers({ perPage: 1 })
  if (health.error) {
    fail('Supabase admin connectivity', health.error.message)
  } else {
    pass('Supabase admin connectivity')
  }

  for (const { table, columns } of TABLES) {
    const { error } = await admin.from(table).select(columns).limit(1)
    if (error) fail(`table ${table}`, `${error.code ?? ''} ${error.message}`.trim())
    else pass(`table ${table}`)
  }

  for (const { name, args } of RPC_CHECKS) {
    const { error } = await admin.rpc(name, args)
    if (error) fail(`function ${name}`, `${error.code ?? ''} ${error.message}`.trim())
    else pass(`function ${name}`)
  }

  // The draw engine function must exist and reject an unknown event with the
  // controlled "not found" error (P0002) instead of "function not found".
  {
    const { error } = await admin.rpc('execute_draw', {
      p_event_id: ZERO_UUID,
      p_idempotency_key: 'db-check',
      p_created_by: ZERO_UUID,
      p_algorithm_version: 'v1',
      p_assignments: [{ giverMemberId: ZERO_UUID, receiverMemberId: ZERO_UUID }],
      p_presentations: [{ participantId: ZERO_UUID, animationDurationMs: 8000 }],
      p_report: null,
    })
    if (!error || error.code === 'P0002') pass('function execute_draw')
    else fail('function execute_draw', `${error.code ?? ''} ${error.message}`.trim())
  }

  // Phase 5: the presentation state machine (migrations 006 and 007).
  {
    const { error } = await admin.rpc('start_presentation', {
      p_event_id: ZERO_UUID,
      p_started_by: ZERO_UUID,
    })
    if (!error || error.code === 'P0002') pass('function start_presentation')
    else fail('function start_presentation', `${error.code ?? ''} ${error.message}`.trim())
  }

  {
    const { error } = await admin.rpc('finish_presentation', {
      p_event_id: ZERO_UUID,
      p_force: false,
    })
    if (!error || error.code === 'P0002') pass('function finish_presentation')
    else fail('function finish_presentation', `${error.code ?? ''} ${error.message}`.trim())
  }

  if (failures.length > 0) {
    console.error(
      `\nDB CHECK FAILED (${failures.length}). Apply supabase/migrations/202612110003_domain_schema.sql, 202612110004_audit_log.sql, 202612110005_draw_execution.sql, 202612110006_presentation_status.sql, 202612110007_presentation_state.sql, 202612120003_profile_gender_and_username_spaces.sql and 202612120004_initial_family_accounts.sql, then retry.`,
    )
    process.exitCode = 1
    return
  }

  console.log('\nDB CHECK PASSED')
}

main().catch((error: unknown) => {
  console.error(`\nDB CHECK FAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
