import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  apiContextWithSession,
  cleanupFixture,
  hasSupabaseEnv,
  loginThroughUi,
  serviceClient,
  setupFixture,
  type E2EFixture,
} from './helpers/fixture'
import { waitForHydration } from './helpers/hydration'

/**
 * Fase 5: revelación individual + tiempo real.
 *
 * El recorrido usa **dos navegadores simultáneos** (dos participantes) y
 * comprueba:
 *   1. Que cada participante ve solo su propio estado y su propio resultado.
 *   2. Que la presentación la inicia el administrador y la reciben los dos.
 *   3. Que una desconexión a mitad de ruleta se recupera al volver.
 *   4. Que las señales de tiempo real no llevan ningún dato de terceros.
 *
 * Los tests son **seriales**: comparten el mismo evento y el mismo sorteo.
 */
test.describe.configure({ mode: 'serial' })

const PARTICIPANT_COUNT = 4
const DISPLAY_NAMES = ['Revelado Aurora', 'Revelado Brisa', 'Revelado Cima', 'Revelado Duna']
/** Animación corta: la prueba no necesita los 8-15 s reales del sorteo. */
const ANIMATION_MS = 3000

test.describe('revelación individual', () => {
  let fixture: E2EFixture | null = null
  let adminApi: APIRequestContext | null = null
  let eventId = ''
  let executionId = ''
  let baseURL = 'http://localhost:3000'
  /** Resultado propio del participante 1 (el único que puede ver). */
  let receiverOfA = ''
  let receiverOfB = ''

  let adminContext: BrowserContext | null = null
  let contextA: BrowserContext | null = null
  let contextB: BrowserContext | null = null
  let pageA: Page | null = null
  let pageB: Page | null = null

  let listener: SupabaseClient | null = null
  const signals: Record<string, unknown>[] = []

  function participantUsername(index: number): string {
    const base = fixture!.participantUsername.replace(/\.\d+$/, '')
    return `${base}.${String(index + 1).padStart(2, '0')}`
  }

  /** Nombres de terceros que aparecen en una respuesta. */
  function foreignNames(body: string, allowed: string[]): string[] {
    return DISPLAY_NAMES.filter((name) => !allowed.includes(name) && body.includes(name))
  }

  async function readState(page: Page): Promise<string> {
    const response = await page.request.get(
      `${baseURL}/api/participant/events/${eventId}/presentation`,
    )
    expect(response.status()).toBe(200)
    return await response.text()
  }

  test.beforeAll(async ({ browser }) => {
    test.skip(
      !hasSupabaseEnv(),
      'Requiere NUXT_PUBLIC_SUPABASE_URL, NUXT_PUBLIC_SUPABASE_KEY y NUXT_SUPABASE_SERVICE_ROLE_KEY en .env',
    )
    fixture = await setupFixture(PARTICIPANT_COUNT)
    baseURL = (test.info().project.use.baseURL as string | undefined) ?? 'http://localhost:3000'

    // ---------------------------------------------------------------- admin
    adminContext = await browser.newContext()
    const adminPage = await adminContext.newPage()
    await loginThroughUi(adminPage, fixture!.adminUsername, fixture!.adminPassword)
    adminApi = await apiContextWithSession(adminPage, baseURL)

    const create = await adminApi.post('/api/admin/events', {
      data: {
        name: `Sorteo E2E ${fixture!.suffix}`,
        year: 2026,
        eventDate: '2026-12-24',
        budget: 100,
      },
    })
    expect(create.status()).toBe(200)
    eventId = ((await create.json()) as { event: { id: string } }).event.id
    fixture!.eventId = eventId

    for (const [index, userId] of fixture!.participantIds.entries()) {
      const enroll = await adminApi.post(`/api/admin/events/${eventId}/members`, {
        data: {
          userId,
          displayName: DISPLAY_NAMES[index],
        },
      })
      expect(enroll.status(), `inscripción ${index + 1}`).toBe(200)
    }

    const ready = await adminApi.patch(`/api/admin/events/${eventId}/status`, {
      data: { status: 'ready' },
    })
    expect(ready.status()).toBe(200)

    const draw = await adminApi.post(`/api/admin/events/${eventId}/execute`, {
      data: { idempotencyKey: `e2e-presentation-${fixture!.suffix}` },
    })
    expect(draw.status()).toBe(200)
    executionId = ((await draw.json()) as { execution: { id: string } }).execution.id

    // ------------------------------------------------------------- base de datos
    const db = serviceClient()
    const { error: durationError } = await db
      .from('draw_presentations')
      .update({ animation_duration_ms: ANIMATION_MS })
      .eq('execution_id', executionId)
    expect(durationError).toBeNull()

    const { data: members } = await db
      .from('event_members')
      .select('id, user_id, display_name_snapshot')
      .eq('event_id', eventId)
    const memberA = (members ?? []).find((row) => row.user_id === fixture!.participantIds[0])!
    const memberB = (members ?? []).find((row) => row.user_id === fixture!.participantIds[1])!
    const { data: assignmentA } = await db
      .from('assignments')
      .select('receiver_member_id')
      .eq('execution_id', executionId)
      .eq('giver_member_id', memberA.id)
      .single()
    const { data: assignmentB } = await db
      .from('assignments')
      .select('receiver_member_id')
      .eq('execution_id', executionId)
      .eq('giver_member_id', memberB.id)
      .single()
    const nameOf = (memberId: string) =>
      (members ?? []).find((row) => row.id === memberId)?.display_name_snapshot ?? ''
    receiverOfA = nameOf((assignmentA as { receiver_member_id: string }).receiver_member_id)
    receiverOfB = nameOf((assignmentB as { receiver_member_id: string }).receiver_member_id)

    // ------------------------------------------- dos navegadores simultáneos
    contextA = await browser.newContext()
    contextB = await browser.newContext()
    pageA = await contextA.newPage()
    pageB = await contextB.newPage()

    await loginThroughUi(pageA, participantUsername(0), fixture!.participantPassword)
    await loginThroughUi(pageB, participantUsername(1), fixture!.participantPassword)

    await pageA.goto(`/event/${eventId}`)
    await waitForHydration(pageA)
    await pageB.goto(`/event/${eventId}`)
    await waitForHydration(pageB)

    // ------------------------------------------------- suscriptor de Realtime
    // Se guardan todas las señales para auditar que no llevan datos ajenos.
    listener = createClient(
      process.env.NUXT_PUBLIC_SUPABASE_URL!,
      process.env.NUXT_PUBLIC_SUPABASE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    )
    const channel = listener.channel(`event:${eventId}`, {
      config: { broadcast: { self: false } },
    })
    channel.on('broadcast', { event: 'event' }, (message) => {
      signals.push(message.payload as Record<string, unknown>)
    })
    await new Promise<void>((resolve) => {
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') resolve()
      })
    })
  })

  test.afterAll(async () => {
    await contextA?.close()
    await contextB?.close()
    await adminContext?.close()
    await adminApi?.dispose()
    await cleanupFixture(fixture)
  })

  test('el participante espera la presentación sin ver datos ajenos', async () => {
    await expect(pageA!.getByText('Preparando la revelación…')).toBeVisible({
      timeout: 30_000,
    })

    const body = await readState(pageA!)
    // Su propio nombre y ningún otro.
    expect(body).toContain(DISPLAY_NAMES[0])
    expect(foreignNames(body, [DISPLAY_NAMES[0]])).toEqual([])
  })

  test('el administrador inicia la presentación y los dos participantes la reciben', async () => {
    const adminPage = await adminContext!.newPage()
    await adminPage.goto(`/admin/events/${eventId}`)
    await waitForHydration(adminPage)

    const startButton = adminPage.getByTestId('start-presentation')
    await expect(startButton).toBeEnabled()
    await startButton.click()

    await expect(adminPage.getByTestId('presentation-ready-count')).toHaveText('4', {
      timeout: 30_000,
    })
    await expect(adminPage.getByTestId('event-status')).toHaveText('active', {
      timeout: 30_000,
    })

    // Los dos navegadores reciben el cambio (Realtime o el sondeo de respaldo).
    await expect(pageA!.getByTestId('spin-button')).toBeVisible({ timeout: 30_000 })
    await expect(pageB!.getByTestId('spin-button')).toBeVisible({ timeout: 30_000 })
  })

  test('la ruleta revela únicamente el resultado propio', async () => {
    await pageA!.getByTestId('spin-button').click()
    await expect(pageA!.getByTestId('spinning-hint')).toBeVisible({ timeout: 30_000 })

    await expect(pageA!.getByTestId('participant-result')).toBeVisible({ timeout: 30_000 })
    await expect(pageA!.getByTestId('participant-receiver')).toHaveText(receiverOfA)

    // La respuesta contiene su propio nombre y su propio destinatario, nada más.
    const body = await readState(pageA!)
    expect(foreignNames(body, [DISPLAY_NAMES[0], receiverOfA])).toEqual([])

    // El otro participante sigue sin ver el resultado del primero.
    const bodyB = await readState(pageB!)
    expect(foreignNames(bodyB, [DISPLAY_NAMES[1], receiverOfB])).toEqual([])
  })

  test('una desconexión a mitad de ruleta se recupera', async () => {
    await pageB!.getByTestId('spin-button').click()
    await expect(pageB!.getByTestId('spinning-hint')).toBeVisible({ timeout: 30_000 })

    // Se corta la red mientras la ruleta gira.
    await contextB!.setOffline(true)
    await pageB!.waitForTimeout(ANIMATION_MS + 1500)
    await contextB!.setOffline(false)

    // Al volver, la pantalla recupera el estado persistido y muestra el resultado.
    await pageB!.reload()
    await waitForHydration(pageB!)
    await expect(pageB!.getByTestId('participant-result')).toBeVisible({ timeout: 30_000 })
    await expect(pageB!.getByTestId('participant-receiver')).toHaveText(receiverOfB)

    const body = await readState(pageB!)
    expect(foreignNames(body, [DISPLAY_NAMES[1], receiverOfB])).toEqual([])
  })

  test('las señales de tiempo real no llevan datos de terceros', async () => {
    // Se vuelve a emitir la señal para no depender del timing del primer
    // broadcast: Realtime puede descartar un mensaje bajo carga y el cliente
    // siempre tiene el respaldo del refetch. La acción es idempotente (solo
    // arma las presentaciones que siguen en `pending`) y vuelve a difundir.
    const again = await adminApi!.post(`/api/admin/events/${eventId}/presentation/start`)
    expect(again.status()).toBe(200)

    await expect.poll(() => signals.length, { timeout: 20_000 }).toBeGreaterThan(0)

    for (const signal of signals) {
      const text = JSON.stringify(signal)
      for (const name of DISPLAY_NAMES) {
        expect(text).not.toContain(name)
      }
      // Solo identificadores y marcas de tiempo.
      expect(Object.keys(signal).sort()).toEqual(['at', 'eventId', 'executionId', 'type'])
    }
  })

  test('el administrador ve los revelados y puede finalizar el evento', async () => {
    const adminPage = await adminContext!.newPage()
    await adminPage.goto(`/admin/events/${eventId}`)
    await waitForHydration(adminPage)

    await expect(adminPage.getByTestId('presentation-row')).toHaveCount(PARTICIPANT_COUNT, {
      timeout: 30_000,
    })
    await expect(adminPage.getByTestId('presentation-revealed-count')).toHaveText('2 / 4', {
      timeout: 30_000,
    })

    // Quedan participantes sin revelar: el cierre pide confirmación (diálogo in-app).
    await adminPage.getByTestId('finish-presentation').click()
    await adminPage.getByTestId('confirm-dialog-confirm').click()

    await expect(adminPage.getByTestId('event-status')).toHaveAttribute('data-status', 'finished', {
      timeout: 30_000,
    })
  })
})
