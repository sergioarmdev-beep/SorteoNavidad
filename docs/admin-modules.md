# Fase 3 — Módulos administrativos

Alcance según `docs/documento-tecnico.md` (fase 3 de su numeración): permitir que un administrador opere todo el ciclo de la aplicación **sin tocar la base de datos**.

- Servicios: `server/services/admin-*.service.ts` + `server/services/audit.service.ts`.
- Repositorios: `server/repositories/`.
- Endpoints: `server/api/admin/`.
- UI: `app/pages/admin/` + `app/composables/useAdmin.ts` + `app/middleware/admin.ts`.
- Contratos compartidos: `shared/types/admin.ts`, `shared/schemas/admin.ts`.
- E2E: `tests/e2e/admin-flow.spec.ts`, `tests/e2e/admin-permissions.spec.ts`.

## Arquitectura

```
app/pages/admin/**        →  UI (fina: solo orquesta useAdmin())
app/composables/useAdmin  →  cliente tipado de los endpoints
app/middleware/admin.ts   →  guard de cliente (redirección si no hay sesión admin)
server/api/admin/**       →  endpoints finos (delegan en un servicio)
server/services/admin-*   →  validación + autorización + auditoría
server/repositories/*      →  acceso a datos (service role)
```

Reglas de la fase:

1. **La autorización es del servidor.** Cada servicio llama a `requireAdminUser(event)`; sin sesión → `401`, con sesión no admin → `403`. El middleware de cliente solo evita mostrar la UI a quien no debe, nunca protege el dato.
2. **Los endpoints no contienen lógica de negocio.** Solo leen el body/query, delegan y devuelven.
3. **Los repositorios no deciden permisos.** Solo acceden a datos con la `service_role`.
4. **Toda acción administrativa se audita** (ver [Auditoría](#auditoría)).

## Permisos

| Situación | Resultado |
| --- | --- |
| Sin sesión | `401 Authentication required` |
| Participante autenticado | `403 Admin access required` |
| Administrador | `200` / `201` |

El guard de cliente (`app/middleware/admin.ts`) redirige a `/` cuando el usuario no es administrador o no ha iniciado sesión. Se aplica por página con `definePageMeta({ middleware: ['admin'] })`, no como middleware global, para no crear bucles de redirección en `/`.

## Endpoints

### Familias

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/admin/families` | Listado con nº de miembros |
| `POST` | `/api/admin/families` | Alta (`name` obligatorio, `description` opcional) |
| `GET` | `/api/admin/families/:id` | Detalle con miembros |
| `PATCH` | `/api/admin/families/:id` | Renombrar / editar descripción |
| `DELETE` | `/api/admin/families/:id` | Baja (solo si no tiene miembros ni historial) |

### Usuarios y participantes

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/admin/users?accountType=participant&familyId=&status=` | Listado filtrable |
| `POST` | `/api/admin/users` | Alta de admin o participante (el primer participante de una familia fija la contraseña compartida) |
| `PATCH` | `/api/admin/users/:id` | Nombre, estado (activo/deshabilitado), familia y género |
| `DELETE` | `/api/admin/users/:id` | Baja (no puede tener inscripciones ni ejecuciones de sorteo) |

La **familia es obligatoria** para un participante: sin ella no se puede inscribir en ningún evento (`Participant has no family`). La UI la ofrece en un desplegable con el listado de familias, no como un UUID escrito a mano.

El **género es obligatorio** al crear un participante y solo se edita desde la cuenta; las inscripciones lo heredan.

La contraseña de un participante debe coincidir con la **contraseña compartida de su familia**; si la familia todavía no tiene credencial, el primer participante la fija.

### Errores de validación

El servidor valida el cuerpo con Zod y responde `400` con el detalle por campo:

```jsonc
{
  "statusCode": 400,
  "statusMessage": "Invalid payload",
  "data": {
    "issues": [
      { "path": "username", "message": "El usuario solo admite letras, números, espacios, punto, guion y guion bajo (sin tildes ni otros símbolos)" },
      { "path": "genderCategory", "message": "El género es obligatorio para los participantes" },
      { "path": "password", "message": "La contraseña debe tener al menos 8 caracteres" }
    ]
  }
}
```

- `server/utils/validation.ts` (`parseInput`) genera esa respuesta; `useFormErrors` (`app/composables/useFormErrors.ts`) la traduce en la UI.
- La UI administrativa **valida en cliente con el mismo esquema del servidor** antes de enviar (`adminUserProvisionSchema`), de modo que el motivo aparece bajo el campo sin viajes de ida y vuelta.
- El composable `useFormErrors` se usa en los formularios de participantes, familias y eventos para pintar el error bajo cada campo y resumirlo en el aviso.

### Contraseña familiar

| Método | Ruta | Descripción |
| --- | --- | --- |
| `POST` | `/api/admin/family-password` | `{ familyId, newPassword }` — rota la contraseña compartida |

El reset **invalida las sesiones abiertas** de los miembros: se actualiza `profiles.sessions_valid_after` y la cookie firmada `as_session_version` deja de ser válida (`server/utils/session-version.ts`). Ver `docs/auth-prototype-step1.md`.

### Eventos

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/admin/events` | Listado con nº de inscritos |
| `POST` | `/api/admin/events` | Alta (`name`, `year`, `eventDate`, `budget`) |
| `GET` | `/api/admin/events/:id` | Detalle |
| `PATCH` | `/api/admin/events/:id` | Editar nombre/año/fecha/presupuesto |
| `PATCH` | `/api/admin/events/:id/status` | Transición de estado |
| `DELETE` | `/api/admin/events/:id` | Baja (sin sorteos ejecutados) |
| `GET` | `/api/admin/events/:id/history` | Historial de ejecuciones del sorteo |
| `GET` | `/api/admin/events/:id/available` | Participantes activos no inscritos |

### Inscripciones

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/admin/events/:id/members` | Inscripciones del evento |
| `POST` | `/api/admin/events/:id/members` | Inscribir un participante |
| `POST` | `/api/admin/events/:id/members/bulk` | Inscripción masiva (opcionalmente filtrada por familia) |
| `PATCH` | `/api/admin/events/:id/members/:memberId` | Editar snapshot / estado de la inscripción |
| `DELETE` | `/api/admin/events/:id/members/:memberId` | Quitar la inscripción |

Las inscripciones **solo son mutables mientras el evento está en `draft` o `ready`** (`assertEnrollmentMutable`). Un participante deshabilitado no se puede inscribir; un participante sin familia tampoco. El género no se define aquí: se toma de la cuenta del participante (`profiles.gender_category`) y la base de datos lo mantiene sincronizado con un trigger.

### Estados del evento

Las transiciones válidas están centralizadas en `shared/types/domain.ts` (`EVENT_STATUS_TRANSITIONS` / `canTransitionEventStatus`):

```
draft ──► ready ──► drawn ──► active ──► finished
  │         │         │
  └─────────┴─────────┴──► cancelled
cancelled ──► draft
```

Para pasar a `ready` el evento debe tener **al menos 2 participantes activos**.

### Dashboard y auditoría

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/admin/dashboard` | Totales (familias, participantes, admins, eventos), eventos por estado, último evento y actividad reciente |
| `GET` | `/api/admin/audit?limit=&action=&entityType=&entityId=` | Historial de auditoría (solo admins) |

## Auditoría

La tabla `audit_log` (`supabase/migrations/202612110004_audit_log.sql`) es **append-only** y solo escribible por `service_role`. Las acciones se registran desde `server/services/audit.service.ts` (`recordAdminAction`).

| Acción | Entidad |
| --- | --- |
| `family.create`, `family.update`, `family.delete` | `family` |
| `family.password_reset` | `family` |
| `user.create`, `user.update`, `user.delete` | `profile` |
| `event.create`, `event.update`, `event.status`, `event.delete` | `event` |
| `enrollment.create`, `enrollment.bulk`, `enrollment.update`, `enrollment.delete` | `event_member` / `event` |

El registro es **best-effort**: si la migración 4 aún no está aplicada en el proyecto, la acción administrativa **no se bloquea**; se emite un aviso único por proceso en el log del servidor. La UI de auditoría muestra un aviso cuando la tabla no existe.

## UI de administración

| Ruta | Contenido |
| --- | --- |
| `/admin/dashboard` | Totales, eventos por estado, último evento, actividad reciente |
| `/admin/families` | Listado, alta, borrado |
| `/admin/families/:id` | Detalle, edición, miembros, borrado |
| `/admin/users` | Listado de participantes, alta, edición (nombre/estado/familia), borrado |
| `/admin/events` | Listado, alta (nombre/año/fecha/presupuesto), borrado |
| `/admin/events/:id` | Datos del evento, transiciones de estado, inscripciones (alta individual y masiva), participantes disponibles, historial |
| `/admin/audit` | Auditoría de acciones administrativas |

Detalles de implementación relevantes:

- Las páginas usan `useRequestFetch()` para que el SSR reenvíe las cookies de sesión; con `$fetch` plano el servidor vería al usuario como anónimo y la página se renderizaría vacía.
- Los datos se leen como `computed` sobre `useAsyncData(...).data` (nunca como instantáneas) para que un refresco propague los cambios.
- Las claves de `useAsyncData` incluyen el id del registro (`admin-event-<id>`) para no mezclar datos entre navegación y SSR.
- El botón de alta y el de envío usan **flags distintos** (`formOpen` / `submitting`): `AppButton` deshabilita el botón cuando `loading` es true, así que un único flag para ambos dejaría el formulario bloqueado.

## E2E

```bash
pnpm test:e2e            # suite completa
pnpm e2e:cleanup         # borra restos de ejecuciones interrumpidas
```

- `tests/e2e/admin-flow.spec.ts` — happy path completo contra la UI real: **familia → participante → evento → 70 inscritos → estado `ready` → auditoría**. La inscripción masiva se filtra por la familia del fixture para que el resultado sea determinista. Además valida los datos del participante (mensajes por campo) y el aviso de «usuario ya existe».
- `tests/e2e/admin-permissions.spec.ts` — permisos del servidor: un participante recibe `403` en todos los endpoints administrativos, un anónimo `401`, y la UI de administración redirige fuera de `/admin`.

Los fixtures se crean con la `service_role` (admin + familia + 70 participantes temporales), nunca dependen del seed y se limpian al terminar. Todo artefacto lleva el sufijo único de la ejecución, de modo que la limpieza nunca toca los datos de otro spec en paralelo.

Si el login falla de forma intermitente en desarrollo, comprobar el límite por IP de `POST /api/auth/login` (100 intentos / 10 min por IP, 10 por usuario): los hogares comparten IP pública.

## Comandos de verificación

```bash
pnpm typecheck    # vue-tsc
pnpm test         # vitest (unitarios)
pnpm test:e2e     # playwright
pnpm db:check     # esquema remoto (tablas, columnas, funciones RLS)
pnpm db:test      # constraints + RLS de extremo a extremo
pnpm build        # build de producción
```
