<script setup lang="ts">
definePageMeta({ middleware: ['admin'] })
import { computed, ref } from 'vue'
import { Calendar, Users, List, RefreshCw, Trash2, Sparkles, TriangleAlert } from '@lucide/vue'
import { useAdmin } from '~/composables/useAdmin'
import { useConfirm } from '~/composables/useConfirm'
import { useFormErrors } from '~/composables/useFormErrors'
import { useToast } from '~/composables/useToast'
import { useRoute } from '#app'
import { apiErrorMessage } from '#shared/utils/api-error'
import {
  auditActionLabel,
  eventStatusActionLabel,
  formatAuditMetadata,
  statusLabel,
} from '#shared/utils/labels'
import type { EnrollmentSummary } from '#shared/types/admin'
import type { EventStatus, MembershipStatus } from '#shared/types/domain'
import type { DrawExecutionSummary } from '#shared/types/draw'
import EventStepper from '~/components/EventStepper.vue'

useHead({ title: 'Evento' })

const route = useRoute()
const eventId = route.params.id as string
const {
  getEvent,
  updateEvent,
  deleteEvent,
  setEventStatus,
  listEnrollments,
  addEnrollment,
  bulkEnroll,
  updateEnrollment,
  removeEnrollment,
  eventHistory,
  availableParticipants,
  listFamilies,
  executeDraw,
  getPresentation,
  startPresentation,
  finishPresentation,
} = useAdmin()
const confirm = useConfirm()
const toast = useToast()

const eventData = await useAsyncData(`admin-event-${eventId}`, () => getEvent(eventId))
const event = computed(() => eventData.data.value?.event)
const loading = computed(() => eventData.pending.value)
const loadError = computed(() => eventData.error.value)
const refreshing = ref(false)

const errorMessage = computed(() =>
  loadError.value ? apiErrorMessage(loadError.value, 'No se pudo cargar el evento') : '',
)

async function reloadEvent() {
  refreshing.value = true
  try {
    await eventData.refresh()
  } finally {
    refreshing.value = false
  }
}

const enrollmentsData = await useAsyncData(`admin-enrollments-${eventId}`, () => listEnrollments(eventId))
const enrollments = computed(
  () => (enrollmentsData.data.value?.enrollments ?? []) as EnrollmentSummary[],
)

const historyData = await useAsyncData(`admin-history-${eventId}`, () => eventHistory(eventId))
const executions = computed(() => historyData.data.value?.executions ?? [])

const familiesData = await useAsyncData(`admin-enroll-families-${eventId}`, () => listFamilies())
const families = computed(() => familiesData.data.value?.families ?? [])

// Inline enrollment editing: one labeled panel instead of raw inputs inside a
// table cell (which was unlabeled and unusable on a phone).
const editingEnrollmentId = ref<string | null>(null)
const editingEnrollment = computed(
  () => enrollments.value.find((member) => member.id === editingEnrollmentId.value) ?? null,
)
const editEnrollmentName = ref('')
const editEnrollmentStatus = ref('active')
const enrollmentEditError = ref('')
const enrollmentEditErrors = useFormErrors()
const savingEnrollment = ref(false)

const editing = ref(false)
const saving = ref(false)
const editName = ref(event.value?.name ?? '')
const editYear = ref(event.value ? String(event.value.year) : '')
const editEventDate = ref(event.value?.eventDate ?? '')
const editBudget = ref(event.value?.budget != null ? String(event.value.budget) : '')
const editError = ref('')

const adding = ref(false)
const newUserId = ref('')
const newDisplayName = ref('')
const addError = ref('')

const bulking = ref(false)
const bulkFamilyId = ref('')
const bulkError = ref('')
const bulkResult = ref<{ enrolled: number; skipped: number; totalActiveParticipants: number } | null>(null)

const availableData = await useAsyncData(`admin-available-${eventId}`, () => availableParticipants(eventId))
const available = computed(() => availableData.data.value?.participants ?? [])

const deleteLoading = ref(false)
const statusLoading = ref('')

// ------------------------------------------------------------------- sorteo
const drawing = ref(false)
const drawError = ref('')
const drawResult = ref<DrawExecutionSummary | null>(null)
const editErrors = useFormErrors()

// ----------------------------------------------------------- presentación
const presentationData = await useAsyncData(`admin-presentation-${eventId}`, () =>
  getPresentation(eventId),
)
const presentation = computed(() => presentationData.data.value?.presentation)
const startingPresentation = ref(false)
const finishingPresentation = ref(false)
const presentationError = ref('')

const notRevealedCount = computed(() => {
  const counts = presentation.value?.counts
  if (!counts) return 0
  return counts.total - counts.revealed
})

async function onStartPresentation() {
  presentationError.value = ''
  startingPresentation.value = true
  try {
    await startPresentation(eventId)
    toast.success('Presentación iniciada.')
    await Promise.all([presentationData.refresh(), eventData.refresh()])
  } catch (e: unknown) {
    presentationError.value = apiErrorMessage(e, 'No se pudo iniciar la presentación')
  } finally {
    startingPresentation.value = false
  }
}

async function onFinishPresentation() {
  presentationError.value = ''
  const pending = notRevealedCount.value
  let force = false
  if (pending > 0) {
    const confirmed = await confirm.ask({
      title: 'Finalizar evento',
      message:
        `Quedan ${pending} participante(s) sin revelar su resultado.\n\n` +
        'Si finalizas el evento ahora, esa parte del sorteo se queda sin revelar.\n\n' +
        '¿Quieres finalizar de todos modos?',
      confirmLabel: 'Finalizar evento',
    })
    if (!confirmed) return
    force = true
  }

  finishingPresentation.value = true
  try {
    await finishPresentation(eventId, force)
    toast.success('Evento finalizado.')
    await Promise.all([presentationData.refresh(), eventData.refresh()])
  } catch (e: unknown) {
    presentationError.value = apiErrorMessage(e, 'No se pudo finalizar el evento')
  } finally {
    finishingPresentation.value = false
  }
}
const activeMemberCount = computed(
  () => enrollments.value.filter((member) => member.membershipStatus === 'active').length,
)
const drawableStatuses = ['ready', 'drawn', 'active']
const canDraw = computed(
  () =>
    Boolean(event.value) &&
    drawableStatuses.includes(event.value!.status) &&
    activeMemberCount.value >= 2,
)

async function onExecuteDraw() {
  drawError.value = ''
  const isRepeat = executions.value.length > 0
  if (isRepeat) {
    const confirmed = await confirm.ask({
      title: 'Repetir sorteo',
      message:
        'El evento ya tiene sorteos ejecutados. Una nueva ejecución reemplaza a la vigente ' +
        '(la anterior se conserva en el historial).\n\n¿Quieres continuar?',
      confirmLabel: 'Ejecutar sorteo',
    })
    if (!confirmed) return
  }

  drawing.value = true
  try {
    // La clave de idempotencia evita duplicados por reintentos de red.
    const idempotencyKey = crypto.randomUUID()
    const response = await executeDraw(eventId, idempotencyKey)
    drawResult.value = response.execution
    toast.success('Sorteo ejecutado.')
    await Promise.all([eventData.refresh(), historyData.refresh(), enrollmentsData.refresh()])
  } catch (e: unknown) {
    drawError.value = apiErrorMessage(e, 'No se pudo ejecutar el sorteo')
  } finally {
    drawing.value = false
  }
}

async function onUpdateEvent() {
  editError.value = ''
  editErrors.clear()
  saving.value = true
  try {
    await updateEvent(eventId, {
      name: editName.value,
      year: Number(editYear.value),
      eventDate: editEventDate.value || null,
      budget: editBudget.value ? Number(editBudget.value) : null,
    })
    editing.value = false
    toast.success('Evento actualizado.')
    await eventData.refresh()
  } catch (e: unknown) {
    editError.value = editErrors.setError(e, 'No se pudo actualizar el evento')
  } finally {
    saving.value = false
  }
}

async function onDelete() {
  const confirmed = await confirm.ask({
    title: 'Eliminar evento',
    message: `¿Eliminar el evento "${event.value?.name ?? ''}"?`,
    confirmLabel: 'Eliminar evento',
  })
  if (!confirmed) return

  deleteLoading.value = true
  try {
    await deleteEvent(eventId)
    toast.success('Evento eliminado.')
    await navigateTo('/admin/events')
  } catch (e: unknown) {
    toast.error(apiErrorMessage(e, 'No se pudo eliminar el evento'))
  } finally {
    deleteLoading.value = false
  }
}

async function onSetStatus(status: EventStatus) {
  statusLoading.value = status
  try {
    await setEventStatus(eventId, status)
    toast.success(eventStatusActionLabel(status))
    await eventData.refresh()
    await enrollmentsData.refresh()
  } catch (e: unknown) {
    toast.error(
      apiErrorMessage(e, `No se pudo cambiar el estado a ${statusLabel('event', status).label}`),
    )
  } finally {
    statusLoading.value = ''
  }
}

async function onAddEnrollment() {
  addError.value = ''
  adding.value = true
  try {
    await addEnrollment(eventId, {
      userId: newUserId.value,
      displayName: newDisplayName.value || undefined,
    })
    newUserId.value = ''
    newDisplayName.value = ''
    toast.success('Participante inscrito.')
    await enrollmentsData.refresh()
    await availableData.refresh()
    await eventData.refresh()
  } catch (e: unknown) {
    addError.value = apiErrorMessage(e, 'No se pudo inscribir al participante')
  } finally {
    adding.value = false
  }
}

async function onBulkEnroll() {
  bulkError.value = ''
  bulking.value = true
  try {
    bulkResult.value = await bulkEnroll(eventId, {
      familyId: bulkFamilyId.value || undefined,
    })
    toast.success('Inscripción en bloque completada.')
    await enrollmentsData.refresh()
    await availableData.refresh()
    await eventData.refresh()
  } catch (e: unknown) {
    bulkError.value = apiErrorMessage(e, 'No se pudo inscribir en bloque')
  } finally {
    bulking.value = false
  }
}

function startEnrollmentEdit(member: EnrollmentSummary) {
  editingEnrollmentId.value = member.id
  editEnrollmentName.value = member.displayNameSnapshot
  editEnrollmentStatus.value = member.membershipStatus
  enrollmentEditError.value = ''
  enrollmentEditErrors.clear()
}

async function onUpdateEnrollment() {
  if (!editingEnrollmentId.value) return
  enrollmentEditError.value = ''
  enrollmentEditErrors.clear()
  savingEnrollment.value = true
  try {
    await updateEnrollment(eventId, editingEnrollmentId.value, {
      displayNameSnapshot: editEnrollmentName.value || undefined,
      membershipStatus: editEnrollmentStatus.value as MembershipStatus,
    })
    editingEnrollmentId.value = null
    toast.success('Inscripción actualizada.')
    await enrollmentsData.refresh()
    await eventData.refresh()
  } catch (e: unknown) {
    enrollmentEditError.value = enrollmentEditErrors.setError(
      e,
      'No se pudo actualizar la inscripción',
    )
  } finally {
    savingEnrollment.value = false
  }
}

async function onRemoveEnrollment(member: EnrollmentSummary) {
  const confirmed = await confirm.ask({
    title: 'Eliminar inscripción',
    message: `¿Eliminar la inscripción de ${member.displayNameSnapshot}?`,
    confirmLabel: 'Eliminar inscripción',
  })
  if (!confirmed) return

  try {
    await removeEnrollment(eventId, member.id)
    toast.success('Inscripción eliminada.')
    if (editingEnrollmentId.value === member.id) editingEnrollmentId.value = null
    await enrollmentsData.refresh()
    await availableData.refresh()
    await eventData.refresh()
  } catch (e: unknown) {
    toast.error(apiErrorMessage(e, 'No se pudo eliminar la inscripción'))
  }
}

const statusOptions = computed(() => {
  const current = event.value?.status ?? 'draft'
  const map: Record<EventStatus, EventStatus[]> = {
    draft: ['ready', 'cancelled'],
    ready: ['draft', 'drawn', 'cancelled'],
    drawn: ['ready', 'active', 'cancelled'],
    active: ['finished', 'cancelled'],
    finished: [],
    cancelled: ['draft'],
  }
  return map[current] ?? []
})
</script>

<template>
  <!-- El error vive fuera del v-if de los datos: si la carga falla, la página no queda en blanco. -->
  <AppAlert v-if="errorMessage" variant="error" title="No se pudo cargar el evento">
    <p>{{ errorMessage }}</p>
    <AppButton
      class="mt-3"
      variant="secondary"
      size="sm"
      :loading="refreshing"
      @click="reloadEvent"
    >
      Reintentar
    </AppButton>
  </AppAlert>

  <div v-if="!loading && event" class="space-y-6">
    <PageHeader
      badge="Detalle de evento"
      title="Evento"
      :highlight="event.name"
      description="Administración del evento, inscripciones e historial de sorteos."
      back-to="/admin/events"
      back-label="Volver a eventos"
    />

    <section class="stagger-2 relative overflow-hidden rounded-2xl border border-emerald-900/10 bg-white/95 p-5 shadow-sm sm:p-6">
      <div aria-hidden="true" class="candy-stripe absolute inset-x-0 top-0 h-1.5" />

      <div class="mb-4 flex items-center justify-between">
        <h2 class="text-sm font-semibold text-slate-900">Datos del evento</h2>
        <AppButton variant="ghost" size="sm" @click="editing = !editing">
          {{ editing ? 'Cancelar' : 'Editar' }}
        </AppButton>
      </div>

      <form v-if="editing" @submit.prevent="onUpdateEvent" class="mb-5 grid items-end gap-3 rounded-xl border border-amber-200/70 bg-amber-50/30 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <AppField label="Nombre" name="name" v-model="editName" required :error="editErrors.errorFor('name')" />
        <AppField label="Año" name="year" v-model="editYear" type="number" min="2000" max="2100" required :error="editErrors.errorFor('year')" />
        <AppField label="Fecha" name="eventDate" v-model="editEventDate" type="date" :error="editErrors.errorFor('eventDate')" />
        <AppField label="Presupuesto" name="budget" v-model="editBudget" type="number" min="0" placeholder="0" :error="editErrors.errorFor('budget')" />
        <div class="col-span-full flex items-center gap-2">
          <AppButton type="submit" :loading="saving">Guardar</AppButton>
        </div>
        <AppAlert v-if="editError" class="col-span-full" variant="error">{{ editError }}</AppAlert>
      </form>

      <dl class="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div class="rounded-xl border border-emerald-900/10 bg-gradient-to-b from-slate-50/90 to-emerald-50/20 p-3.5">
          <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Nombre</dt>
          <dd class="mt-1 font-semibold text-slate-900">{{ event.name }}</dd>
        </div>
        <div class="rounded-xl border border-emerald-900/10 bg-gradient-to-b from-slate-50/90 to-emerald-50/20 p-3.5">
          <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Año</dt>
          <dd class="mt-1 font-mono font-semibold text-slate-900">{{ event.year }}</dd>
        </div>
        <div class="rounded-xl border border-emerald-900/10 bg-gradient-to-b from-slate-50/90 to-emerald-50/20 p-3.5">
          <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Fecha</dt>
          <dd class="mt-1 font-medium text-slate-900">{{ event.eventDate || '—' }}</dd>
        </div>
        <div class="rounded-xl border border-emerald-900/10 bg-gradient-to-b from-slate-50/90 to-emerald-50/20 p-3.5">
          <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Presupuesto</dt>
          <dd class="mt-1 font-medium text-slate-900">
            {{ event.budget !== null ? event.budget.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' }) : '—' }}
          </dd>
        </div>
        <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5 sm:col-span-2">
          <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Estado</dt>
          <div class="mt-1.5 flex flex-wrap items-center gap-2">
            <StatusBadge
              kind="event"
              :value="event.status"
              data-testid="event-status"
            />
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="s in statusOptions"
                :key="s"
                type="button"
                :disabled="statusLoading === s"
                class="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-xs transition hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-50"
                @click="onSetStatus(s)"
              >
                {{ eventStatusActionLabel(s) }}
              </button>
            </div>
          </div>
        </div>

        <!-- Stepper de progreso del evento -->
        <div class="sm:col-span-2">
          <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Progreso</dt>
          <div class="mt-1.5">
            <EventStepper :current-status="event.status" clickable :on-status-click="onSetStatus" />
          </div>
        </div>

        <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
          <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Inscritos</dt>
          <dd class="mt-1.5 font-mono text-lg font-bold text-slate-900" data-testid="event-member-count">
            {{ event.memberCount }}
          </dd>
        </div>
        <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
          <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Ejecuciones de sorteo</dt>
          <dd class="mt-1.5 font-mono text-lg font-bold text-slate-900">{{ executions.length }}</dd>
        </div>
      </dl>

      <div class="mt-5 border-t border-slate-100 pt-4">
        <AppButton
          variant="danger"
          size="sm"
          :loading="deleteLoading"
          @click="onDelete"
        >
          <Trash2 class="size-4" aria-hidden="true" />
          <span>Eliminar evento</span>
        </AppButton>
      </div>
    </section>

    <section class="stagger-3 relative overflow-hidden rounded-2xl border border-emerald-900/10 bg-white/95 p-5 shadow-sm sm:p-6">
      <div aria-hidden="true" class="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-400 via-red-500 to-emerald-600" />

      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-sm font-semibold text-slate-900">Motor de sorteo</h2>
          <p class="mt-1 text-xs text-slate-500">
            Las asignaciones se calculan y se guardan antes de cualquier animación.
            Cada ejecución se conserva en el historial.
          </p>
        </div>
        <AppButton
          variant="festive"
          :loading="drawing"
          :disabled="!canDraw"
          data-testid="execute-draw"
          @click="onExecuteDraw"
        >
          <Sparkles class="size-4" aria-hidden="true" />
          Ejecutar sorteo
        </AppButton>
      </div>

      <p v-if="!canDraw" class="text-xs text-slate-500">
        Para ejecutar el sorteo el evento debe estar en estado <strong>ready</strong> (o posterior)
        y tener al menos dos participantes activos.
      </p>

      <AppAlert v-if="drawError" variant="error" title="No se pudo ejecutar el sorteo">
        {{ drawError }}
      </AppAlert>

      <div v-if="drawResult" class="mt-4 space-y-3" data-testid="draw-result">
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
            <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Ejecución</dt>
            <dd class="mt-1 font-mono text-lg font-bold text-slate-900" data-testid="draw-execution-number">
              #{{ drawResult.executionNumber }}
            </dd>
          </div>
          <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
            <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Pares con categoría distinta</dt>
            <dd class="mt-1 font-mono text-lg font-bold text-slate-900" data-testid="draw-cross-pairs">
              {{ drawResult.report?.crossGenderPairs ?? 0 }}
            </dd>
          </div>
          <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
            <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Excepciones</dt>
            <dd class="mt-1 font-mono text-lg font-bold text-slate-900" data-testid="draw-exceptions">
              {{ drawResult.report?.sameGenderPairs ?? 0 }}
            </dd>
          </div>
          <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
            <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Participantes</dt>
            <dd class="mt-1 font-mono text-lg font-bold text-slate-900">
              {{ drawResult.report?.totalParticipants ?? 0 }}
            </dd>
          </div>
        </div>

        <div
          v-if="drawResult.warnings.length"
          class="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
          data-testid="draw-warnings"
        >
          <p class="mb-1 flex items-center gap-1.5 font-semibold">
            <TriangleAlert class="size-4" aria-hidden="true" />
            Advertencias
          </p>
          <ul class="list-disc space-y-0.5 pl-5">
            <li v-for="warning in drawResult.warnings" :key="warning">{{ warning }}</li>
          </ul>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <NuxtLink
            :to="`/admin/events/${eventId}/executions/${drawResult.id}`"
            class="text-sm font-semibold text-emerald-700 hover:underline"
          >
            Ver detalle de la ejecución
          </NuxtLink>
          <span v-if="drawResult.replayed" class="text-xs text-slate-500">
            Ejecución recuperada por clave de idempotencia (no se ha vuelto a sortear).
          </span>
        </div>
      </div>
    </section>

    <section class="stagger-3 relative overflow-hidden rounded-2xl border border-emerald-900/10 bg-white/95 p-5 shadow-sm sm:p-6">
      <div aria-hidden="true" class="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-red-700 via-amber-400 to-emerald-600" />

      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-sm font-semibold text-slate-900">Presentación individual</h2>
          <p class="mt-1 text-xs text-slate-500">
            Los participantes giran su propia ruleta. Cada uno solo ve su resultado.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <AppButton
            variant="festive"
            :loading="startingPresentation"
            :disabled="!presentation?.canStart"
            data-testid="start-presentation"
            @click="onStartPresentation"
          >
            <Sparkles class="size-4" aria-hidden="true" />
            Iniciar presentación
          </AppButton>
          <AppButton
            variant="secondary"
            :loading="finishingPresentation"
            :disabled="!presentation?.canFinish"
            data-testid="finish-presentation"
            @click="onFinishPresentation"
          >
            Finalizar evento
          </AppButton>
        </div>
      </div>

      <AppAlert v-if="presentationData.error.value" variant="error" title="No se pudo cargar la presentación">
        {{
          (presentationData.error.value as { data?: { message?: string } })?.data?.message ||
          (presentationData.error.value as Error)?.message
        }}
      </AppAlert>

      <AppAlert v-if="presentationError" variant="error" title="No se pudo completar la acción">
        {{ presentationError }}
      </AppAlert>

      <template v-if="presentation?.execution">
        <div class="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
            <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Revelados</dt>
            <dd class="mt-1 font-mono text-lg font-bold text-slate-900" data-testid="presentation-revealed-count">
              {{ presentation.counts.revealed }} / {{ presentation.counts.total }}
            </dd>
          </div>
          <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
            <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Listos</dt>
            <dd class="mt-1 font-mono text-lg font-bold text-slate-900" data-testid="presentation-ready-count">
              {{ presentation.counts.ready }}
            </dd>
          </div>
          <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
            <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Girando</dt>
            <dd class="mt-1 font-mono text-lg font-bold text-slate-900" data-testid="presentation-spinning-count">
              {{ presentation.counts.spinning }}
            </dd>
          </div>
          <div class="rounded-xl border border-emerald-900/10 bg-slate-50/70 p-3.5">
            <dt class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Sin empezar</dt>
            <dd class="mt-1 font-mono text-lg font-bold text-slate-900" data-testid="presentation-pending-count">
              {{ presentation.counts.pending }}
            </dd>
          </div>
        </div>

        <div class="hidden overflow-x-auto rounded-xl border border-slate-200/80 sm:block">
          <table class="w-full border-collapse text-left text-sm">
            <caption class="sr-only">Estado de la presentación por participante</caption>
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50/70">
                <th scope="col" class="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Participante</th>
                <th scope="col" class="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Estado</th>
                <th scope="col" class="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Iniciado</th>
                <th scope="col" class="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Revelado</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="participant in presentation.participants" :key="participant.memberId" data-testid="presentation-row">
                <td class="px-4 py-3 font-medium text-slate-900">{{ participant.displayName }}</td>
                <td class="px-4 py-3">
                  <StatusBadge kind="presentation" :value="participant.status" />
                </td>
                <td class="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{{ participant.startedAt || '—' }}</td>
                <td class="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{{ participant.completedAt || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <ul class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 sm:hidden">
          <li v-for="participant in presentation.participants" :key="participant.memberId" class="space-y-1.5 p-4">
            <div class="flex items-center justify-between gap-3">
              <p class="font-semibold text-slate-900">{{ participant.displayName }}</p>
              <StatusBadge kind="presentation" :value="participant.status" />
            </div>
            <p class="text-xs text-slate-500">Iniciado: {{ participant.startedAt || '—' }}</p>
            <p class="text-xs text-slate-500">Revelado: {{ participant.completedAt || '—' }}</p>
          </li>
        </ul>
      </template>

      <EmptyState
        v-else
        title="Sin sorteo vigente"
        description="La presentación se habilita cuando el evento tiene un sorteo ejecutado."
      />
    </section>

    <section class="stagger-3 relative overflow-hidden rounded-2xl border border-emerald-900/10 bg-white/95 p-5 shadow-sm sm:p-6">
      <div aria-hidden="true" class="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-600 to-emerald-400" />

      <div class="mb-4 flex items-center justify-between">
        <h2 class="text-sm font-semibold text-slate-900">Inscripciones</h2>
        <span class="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-600/15">
          {{ enrollments.length }}
        </span>
      </div>

      <div class="mb-5 grid gap-4 lg:grid-cols-3">
        <article class="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4">
          <h3 class="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Inscripción individual</h3>
          <form @submit.prevent="onAddEnrollment" class="space-y-3">
            <AppSelect
              label="Participante"
              name="userId"
              v-model="newUserId"
              placeholder="Selecciona un participante…"
              required
            >
              <option v-for="participant in available" :key="participant.id" :value="participant.id">
                {{ participant.username }} — {{ participant.displayName || 'Sin nombre' }}
              </option>
            </AppSelect>
            <AppField label="Nombre para el evento" name="displayName" v-model="newDisplayName" placeholder="Opcional" />
            <p class="text-xs text-slate-500">
              El género se toma de la cuenta del participante (se define al crear el usuario).
            </p>
            <AppButton type="submit" block :loading="adding" :disabled="available.length === 0">Inscribir</AppButton>
            <p v-if="available.length === 0" class="text-xs text-slate-500">
              Todos los participantes activos ya están inscritos.
            </p>
            <AppAlert v-if="addError" variant="error">{{ addError }}</AppAlert>
          </form>
        </article>

        <article class="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4">
          <h3 class="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Inscripción en bloque</h3>
          <form @submit.prevent="onBulkEnroll" class="space-y-3">
            <AppSelect
              label="Familia (opcional)"
              name="familyId"
              v-model="bulkFamilyId"
              placeholder="Todas las familias"
            >
              <option v-for="family in families" :key="family.id" :value="family.id">
                {{ family.name }}
              </option>
            </AppSelect>
            <p class="text-xs text-slate-500">
              Cada participante se inscribe con el género de su cuenta.
            </p>
            <AppButton type="submit" block :loading="bulking">Inscribir disponibles</AppButton>
            <AppAlert v-if="bulkError" variant="error">{{ bulkError }}</AppAlert>
          </form>
          <div v-if="bulkResult" class="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800" data-testid="bulk-result">
            Inscritas {{ bulkResult.enrolled }} de {{ bulkResult.totalActiveParticipants }} disponibles
            (omitidas {{ bulkResult.skipped }}).
          </div>
        </article>

        <article class="flex flex-col rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4">
          <div class="mb-3 flex items-center justify-between">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-500">Participantes disponibles</h3>
            <span class="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200">
              {{ available.length }}
            </span>
          </div>
          <ul class="max-h-52 flex-1 space-y-1.5 overflow-y-auto text-sm">
            <li v-for="p in available" :key="p.id" class="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5">
              <span class="font-medium text-slate-900">{{ p.username }}</span>
              <span class="ml-2 text-xs text-slate-500">{{ p.displayName || '' }}</span>
            </li>
            <li v-if="available.length === 0" class="px-2 py-2 text-xs text-slate-400">Todos los participantes activos ya están inscritos.</li>
          </ul>
        </article>
      </div>

      <div v-if="editingEnrollmentId" class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-500">Editar inscripción</h3>
        <span class="text-xs text-slate-500">{{ editingEnrollment?.username }}</span>
      </div>
      <form
        v-if="editingEnrollmentId"
        @submit.prevent="onUpdateEnrollment"
        class="mb-4 grid items-end gap-3 rounded-xl border border-amber-200/80 bg-amber-50/40 p-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <AppField
          label="Nombre en el evento"
          name="displayNameSnapshot"
          v-model="editEnrollmentName"
          :error="enrollmentEditErrors.errorFor('displayNameSnapshot')"
        />
        <div class="space-y-1">
          <span class="block text-xs font-medium text-slate-600">Género</span>
          <div class="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3">
            <StatusBadge v-if="editingEnrollment" kind="gender" :value="editingEnrollment.genderCategory" />
            <span class="text-xs text-slate-500">Se edita en la cuenta del participante</span>
          </div>
        </div>
        <AppSelect
          label="Estado"
          name="membershipStatus"
          v-model="editEnrollmentStatus"
          :error="enrollmentEditErrors.errorFor('membershipStatus')"
        >
          <option value="active">Activo</option>
          <option value="inactive">Inactivo</option>
        </AppSelect>
        <div class="flex items-center gap-2">
          <AppButton type="submit" size="sm" :loading="savingEnrollment">Guardar</AppButton>
          <AppButton type="button" variant="ghost" size="sm" @click="editingEnrollmentId = null">Cancelar</AppButton>
        </div>
        <AppAlert v-if="enrollmentEditError" class="col-span-full" variant="error">{{ enrollmentEditError }}</AppAlert>
      </form>

      <div class="hidden overflow-x-auto rounded-xl border border-slate-200/80 sm:block">
        <table class="w-full border-collapse text-left text-sm">
          <caption class="sr-only">Inscripciones del evento</caption>
          <thead>
            <tr class="border-b border-slate-200 bg-slate-50/70">
              <th scope="col" class="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Usuario</th>
              <th scope="col" class="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Nombre en el evento</th>
              <th scope="col" class="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Familia</th>
              <th scope="col" class="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-500">Género</th>
              <th scope="col" class="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-500">Estado</th>
              <th scope="col" class="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-slate-500">Acciones</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="member in enrollments" :key="member.id" class="transition-colors hover:bg-emerald-50/30" data-testid="enrollment-row">
              <td class="px-4 py-3 font-medium text-slate-900">{{ member.username }}</td>
              <td class="px-4 py-3 text-slate-600">{{ member.displayNameSnapshot }}</td>
              <td class="px-4 py-3 text-slate-500">{{ member.familyName || '—' }}</td>
              <td class="px-4 py-3 text-center capitalize text-slate-500">
                <StatusBadge kind="gender" :value="member.genderCategory" />
              </td>
              <td class="px-4 py-3 text-center">
                <StatusBadge kind="membership" :value="member.membershipStatus" />
              </td>
              <td class="whitespace-nowrap px-4 py-3 text-right">
                <AppButton variant="ghost" size="sm" class="mr-1" @click="startEnrollmentEdit(member)">Editar</AppButton>
                <AppButton variant="danger" size="sm" @click="onRemoveEnrollment(member)">Eliminar</AppButton>
              </td>
            </tr>
            <tr v-if="enrollments.length === 0">
              <td colspan="6" class="px-4 py-8 text-center text-slate-500">Sin inscritos. Agrega participantes desde arriba.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <ul class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 sm:hidden">
        <li v-for="member in enrollments" :key="member.id" class="space-y-3 p-4">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <p class="font-semibold text-slate-900">{{ member.username }}</p>
              <p class="mt-0.5 text-xs text-slate-500">{{ member.displayNameSnapshot }}</p>
              <p class="mt-0.5 text-xs text-slate-500">
                {{ member.familyName || 'Sin familia' }} ·
                <StatusBadge kind="gender" :value="member.genderCategory" />
              </p>
            </div>
            <StatusBadge kind="membership" :value="member.membershipStatus" />
          </div>
          <div class="flex items-center justify-end gap-2">
            <AppButton variant="ghost" size="sm" @click="startEnrollmentEdit(member)">Editar</AppButton>
            <AppButton variant="danger" size="sm" @click="onRemoveEnrollment(member)">Eliminar</AppButton>
          </div>
        </li>
        <li v-if="enrollments.length === 0" class="p-6 text-center text-sm text-slate-500">
          Sin inscritos. Agrega participantes desde arriba.
        </li>
      </ul>
    </section>

    <section class="stagger-4 relative overflow-hidden rounded-2xl border border-emerald-900/10 bg-white/95 p-5 shadow-sm sm:p-6">
      <div aria-hidden="true" class="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-red-700 via-red-500 to-amber-400" />

      <div class="mb-4 flex items-center justify-between">
        <h2 class="text-sm font-semibold text-slate-900">Historial de sorteos</h2>
        <AppButton variant="ghost" size="sm" aria-label="Actualizar historial de sorteos" @click="() => { historyData.refresh() }">
          <RefreshCw class="size-3.5" aria-hidden="true" />
        </AppButton>
      </div>

      <template v-if="executions.length">
        <div class="hidden overflow-x-auto rounded-xl border border-slate-200/80 sm:block">
          <table class="w-full border-collapse text-left text-sm">
            <caption class="sr-only">Historial de sorteos ejecutados</caption>
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50/70">
                <th scope="col" class="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-500">Número</th>
                <th scope="col" class="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Estado</th>
                <th scope="col" class="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-500">Iniciada</th>
                <th scope="col" class="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-500">Completada</th>
                <th scope="col" class="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-500">Asignaciones</th>
                <th scope="col" class="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-500">Presentaciones</th>
                <th scope="col" class="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-500">Vigente</th>
                <th scope="col" class="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-slate-500">Creada por</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="execution in executions" :key="execution.id" class="transition-colors hover:bg-emerald-50/30">
                <td class="px-4 py-3 text-center font-mono text-xs text-slate-900">{{ execution.executionNumber }}</td>
                <td class="px-4 py-3 capitalize text-slate-600">
                  <StatusBadge kind="execution" :value="execution.status" />
                </td>
                <td class="whitespace-nowrap px-4 py-3 text-center text-xs text-slate-500">{{ execution.startedAt }}</td>
                <td class="whitespace-nowrap px-4 py-3 text-center text-xs text-slate-500">{{ execution.completedAt || '—' }}</td>
                <td class="px-4 py-3 text-center font-mono text-xs text-slate-900">{{ execution.assignmentCount }}</td>
                <td class="px-4 py-3 text-center font-mono text-xs text-slate-900">{{ execution.presentationCount }}</td>
                <td class="px-4 py-3 text-center">
                  <span
                    class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                    :class="execution.isCurrent ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/15' : 'bg-slate-100 text-slate-500'"
                  >
                    {{ execution.isCurrent ? 'Sí' : 'No' }}
                  </span>
                </td>
                <td class="whitespace-nowrap px-4 py-3 text-right text-xs text-slate-500">
                  <NuxtLink
                    :to="`/admin/events/${eventId}/executions/${execution.id}`"
                    class="font-semibold text-emerald-700 hover:underline"
                  >
                    {{ execution.createdByName || execution.createdBy }}
                  </NuxtLink>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <ul class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 sm:hidden">
          <li v-for="execution in executions" :key="execution.id" class="space-y-2 p-4 text-xs">
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-sm font-semibold text-slate-900">#{{ execution.executionNumber }}</span>
              <span
                class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                :class="execution.isCurrent ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/15' : 'bg-slate-100 text-slate-500'"
              >
                {{ execution.isCurrent ? 'Vigente' : 'Histórica' }}
              </span>
            </div>
            <p class="flex items-center gap-1 text-slate-600">
              <StatusBadge kind="execution" :value="execution.status" />
            </p>
            <p class="text-slate-500">Iniciada: {{ execution.startedAt }}</p>
            <p class="text-slate-500">Completada: {{ execution.completedAt || '—' }}</p>
            <p class="text-slate-500">
              {{ execution.assignmentCount }} asignaciones · {{ execution.presentationCount }} presentaciones
            </p>
            <NuxtLink
              :to="`/admin/events/${eventId}/executions/${execution.id}`"
              class="inline-flex font-semibold text-emerald-700 hover:underline"
            >
              {{ execution.createdByName || execution.createdBy }}
            </NuxtLink>
          </li>
        </ul>
      </template>
      <EmptyState v-else title="Sin sorteos ejecutados" description="El historial aparecerá aquí una vez se ejecute el sorteo del evento." />
    </section>
  </div>
  <LoadingSpinner v-else-if="!loadError" label="Cargando evento…" />
</template>
