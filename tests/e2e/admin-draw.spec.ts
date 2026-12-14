import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import {
  apiContextWithSession,
  cleanupFixture,
  hasSupabaseEnv,
  loginThroughUi,
  setupFixture,
  type E2EFixture,
} from './helpers/fixture'
import { waitForHydration } from './helpers/hydration'
import type { GenderCategory } from '../../shared/types/domain'

/**
 * Motor de sorteo (Fase 4): ejecución transaccional e idempotente.
 *
 * El recorrido usa la API de administración (el mismo servicio que consume la
 * UI) para poder comprobar con precisión el estado persistido: asignaciones,
 * presentaciones, ejecución vigente, historial e idempotencia.
 *
 * Los tests son **seriales** porque comparten el mismo evento: cada uno
 * comprueba un estado distinto de la misma secuencia de sorteos.
 */
test.describe.configure({ mode: 'serial' })

test.describe('motor de sorteo', () => {
  let fixture: E2EFixture | null = null
  let api: APIRequestContext | null = null
  let eventId = ''
  const participantIds: string[] = []
  const genders: GenderCategory[] = ['female', 'female', 'male', 'male', 'neutral', 'female']

  test.beforeAll(async () => {
    test.skip(
      !hasSupabaseEnv(),
      'Requiere NUXT_PUBLIC_SUPABASE_URL, NUXT_PUBLIC_SUPABASE_KEY y NUXT_SUPABASE_SERVICE_ROLE_KEY en .env',
    )
    fixture = await setupFixture(genders.length, genders)
    participantIds.push(...fixture.participantIds)
  })

  test.afterAll(async () => {
    await api?.dispose()
    await cleanupFixture(fixture)
  })

  async function login(page: Page) {
    await loginThroughUi(page, fixture!.adminUsername, fixture!.adminPassword)
    await api?.dispose()
    const baseURL = (test.info().project.use.baseURL as string | undefined) ?? 'http://localhost:3000'
    api = await apiContextWithSession(page, baseURL)
  }

  test('prepara un evento listo con participantes y categorías', async ({ page }) => {
    await login(page)

    const create = await api!.post('/api/admin/events', {
      data: { name: `Sorteo E2E ${fixture!.suffix}`, year: 2026, eventDate: '2026-12-24', budget: 5000 },
    })
    expect(create.status()).toBe(200)
    const created = (await create.json()) as { event: { id: string; status: string } }
    eventId = created.event.id
    fixture!.eventId = eventId
    expect(created.event.status).toBe('draft')

    for (const [index, userId] of participantIds.entries()) {
      const enroll = await api!.post(`/api/admin/events/${eventId}/members`, {
        data: {
          userId,
          displayName: `Sorteo ${index + 1}`,
        },
      })
      expect(enroll.status(), `inscripción ${index + 1}`).toBe(200)
    }

    const ready = await api!.patch(`/api/admin/events/${eventId}/status`, {
      data: { status: 'ready' },
    })
    expect(ready.status()).toBe(200)
    expect((await ready.json()).event.status).toBe('ready')
  })

  test('ejecuta el sorteo y persiste asignaciones y presentaciones', async () => {
    const response = await api!.post(`/api/admin/events/${eventId}/execute`, {
      data: { idempotencyKey: `e2e-draw-${fixture!.suffix}-1` },
    })
    expect(response.status()).toBe(200)

    const body = (await response.json()) as {
      execution: {
        id: string
        executionNumber: number
        isCurrent: boolean
        assignmentCount: number
        presentationCount: number
        replayed: boolean
        report: { crossGenderPairs: number; sameGenderPairs: number; neutralPairs: number; maximized: boolean }
      }
    }
    const execution = body.execution

    expect(execution.executionNumber).toBe(1)
    expect(execution.isCurrent).toBe(true)
    expect(execution.replayed).toBe(false)
    expect(execution.assignmentCount).toBe(genders.length)
    expect(execution.presentationCount).toBe(genders.length)

    // 3 mujeres, 2 hombres y 1 neutro: el máximo posible son 4 pares con
    // categoría distinta (2·min(3,2)), menos los 2 pares que consume el neutro.
    expect(execution.report.crossGenderPairs).toBe(4)
    expect(execution.report.sameGenderPairs).toBe(0)
    expect(execution.report.neutralPairs).toBe(2)
    expect(execution.report.maximized).toBe(true)
  })

  test('el detalle de la ejecución no tiene autoasignaciones ni duplicados', async () => {
    const list = await api!.get(`/api/admin/events/${eventId}/history`)
    expect(list.status()).toBe(200)
    const { executions } = (await list.json()) as { executions: Array<{ id: string }> }
    expect(executions).toHaveLength(1)

    const detail = await api!.get(`/api/admin/events/${eventId}/executions/${executions[0]!.id}`)
    expect(detail.status()).toBe(200)
    const { execution } = (await detail.json()) as {
      execution: {
        assignments: Array<{ giverMemberId: string; receiverMemberId: string }>
        presentations: Array<{ participantMemberId: string; animationDurationMs: number }>
      }
    }

    expect(execution.assignments).toHaveLength(genders.length)
    const givers = execution.assignments.map((assignment) => assignment.giverMemberId)
    const receivers = execution.assignments.map((assignment) => assignment.receiverMemberId)
    expect(new Set(givers).size).toBe(genders.length)
    expect(new Set(receivers).size).toBe(genders.length)
    expect([...givers].sort()).toEqual([...receivers].sort())
    expect(
      execution.assignments.every(
        (assignment) => assignment.giverMemberId !== assignment.receiverMemberId,
      ),
    ).toBe(true)

    // Cada participante tiene su propia ruleta con duración aleatoria persistida.
    expect(execution.presentations).toHaveLength(genders.length)
    for (const presentation of execution.presentations) {
      expect(presentation.animationDurationMs).toBeGreaterThanOrEqual(1000)
      expect(presentation.animationDurationMs).toBeLessThanOrEqual(600_000)
    }
  })

  test('la misma clave de idempotencia devuelve la misma ejecución', async () => {
    const response = await api!.post(`/api/admin/events/${eventId}/execute`, {
      data: { idempotencyKey: `e2e-draw-${fixture!.suffix}-1` },
    })
    expect(response.status()).toBe(200)
    const { execution } = (await response.json()) as {
      execution: { id: string; executionNumber: number; replayed: boolean }
    }

    expect(execution.replayed).toBe(true)
    expect(execution.executionNumber).toBe(1)

    const list = await api!.get(`/api/admin/events/${eventId}/history`)
    const { executions } = (await list.json()) as { executions: unknown[] }
    expect(executions).toHaveLength(1)
  })

  test('una nueva ejecución sustituye a la vigente y avisa de la repetición', async () => {
    const response = await api!.post(`/api/admin/events/${eventId}/execute`, {
      data: { idempotencyKey: `e2e-draw-${fixture!.suffix}-2` },
    })
    expect(response.status()).toBe(200)
    const { execution } = (await response.json()) as {
      execution: {
        executionNumber: number
        isCurrent: boolean
        replayed: boolean
        warnings: string[]
      }
    }

    expect(execution.executionNumber).toBe(2)
    expect(execution.isCurrent).toBe(true)
    expect(execution.replayed).toBe(false)
    expect(execution.warnings.some((warning) => warning.includes('Repetición del sorteo'))).toBe(true)

    const list = await api!.get(`/api/admin/events/${eventId}/history`)
    const { executions } = (await list.json()) as {
      executions: Array<{ executionNumber: number; isCurrent: boolean }>
    }
    expect(executions).toHaveLength(2)
    expect(executions.filter((entry) => entry.isCurrent)).toHaveLength(1)
    expect(executions.find((entry) => entry.executionNumber === 1)?.isCurrent).toBe(false)
  })

  test('la UI ejecuta el sorteo y muestra el resultado', async ({ page }) => {
    await loginThroughUi(page, fixture!.adminUsername, fixture!.adminPassword)
    // La repetición pide confirmación (diálogo in-app): se acepta para completar el sorteo.
    await page.goto(`/admin/events/${eventId}`)
    await waitForHydration(page)

    const button = page.getByTestId('execute-draw')
    await expect(button).toBeVisible()
    await expect(button).toBeEnabled()
    await button.click()

    // Aceptar el diálogo de confirmación in-app.
    await page.getByTestId('confirm-dialog-confirm').click()

    // La ejecución cruza la red (Supabase + transacción): el panel tarda.
    await expect(page.getByTestId('draw-result')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('draw-execution-number')).toContainText('#3', { timeout: 30_000 })
    await expect(page.getByTestId('draw-cross-pairs')).toHaveText('4', { timeout: 30_000 })
    await expect(page.getByTestId('draw-warnings')).toContainText('Repetición del sorteo', {
      timeout: 30_000,
    })
  })

  test('el enlace al detalle muestra el resultado de la ejecución', async ({ page }) => {
    await loginThroughUi(page, fixture!.adminUsername, fixture!.adminPassword)

    await page.goto(`/admin/events/${eventId}`)
    await waitForHydration(page)
    await page.getByRole('link', { name: 'E2E Administrador' }).first().click()

    await expect(page).toHaveURL(new RegExp(`/admin/events/${eventId}/executions/`))
    await expect(page.getByRole('heading', { name: 'Detalle de la ejecución' })).toBeVisible({
      timeout: 30_000,
    })
    await expect(page.getByTestId('draw-report')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('draw-cross-pairs')).toHaveText('4', { timeout: 30_000 })
    await expect(page.getByTestId('assignment-row')).toHaveCount(genders.length, { timeout: 30_000 })
    await expect(page.getByTestId('presentation-row')).toHaveCount(genders.length, {
      timeout: 30_000,
    })
  })
})
