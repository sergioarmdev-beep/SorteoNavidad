# Fase 2 — Esquema de dominio, RLS y snapshots

Alcance según `docs/documento-tecnico.md` (fase 3 de su numeración): traducir el modelo conceptual a PostgreSQL con integridad real, RLS, snapshots y datos de prueba reproducibles.

- Migraciones:
  - `supabase/migrations/202612110003_domain_schema.sql` — tablas, enums, índices, constraints y triggers.
  - `supabase/migrations/202612110004_audit_log.sql` — auditoría de acciones administrativas.
- Seed de desarrollo: `supabase/seed.sql` (~70 participantes ficticios).
- Tipos compartidos: `shared/types/domain.ts`.
- Validaciones Zod: `shared/schemas/domain.ts`.
- Comprobación remota del esquema: `pnpm db:check`.
- Pruebas de constraints y RLS: `pnpm db:test`.

## Relaciones

```
families 1──N event_members N──1 events
profiles 1──N event_members
events 1──N draw_executions 1──N assignments
                            └─1──N draw_presentations
event_members 1──N assignments (giver / receiver)
event_members 1──N draw_presentations (participant)
profiles 1──N audit_log (actor)
```

`event_members` es la inscripción al evento y guarda el snapshot de la pertenencia familiar y del nombre usados en esa edición. El género (`gender_category`) se copia de `profiles` mediante un trigger y se mantiene sincronizado; la cuenta es la única fuente de verdad. Las entidades `families` y `profiles` siguen siendo persistentes; las modificaciones posteriores no reescriben el historial.

## Enums

| Enum | Valores |
| --- | --- |
| `event_status` | `draft`, `ready`, `drawn`, `active`, `finished`, `cancelled` |
| `membership_status` | `active`, `inactive` |
| `gender_category` | `female`, `male`, `neutral` |
| `draw_execution_status` | `pending`, `completed`, `failed` |
| `presentation_status` | `pending`, `ready`, `spinning`, `revealed`, `failed` |

`neutral` es la categoría por defecto y no impone restricciones al algoritmo (RS-08).

## Tablas y restricciones

### `profiles`
- `username` normalizado a minúsculas; admite espacios simples internos (sin tildes ni dobles espacios), 3–30 caracteres.
- `gender_category` pertenece a la cuenta y se declara al crearla (obligatorio para participantes).
- `sessions_valid_after` invalida sesiones existentes tras un reset familiar.

### `events`
- `name`, `year`, `event_date`, `budget`, `status`.
- `CHECK` de nombre no vacío, año entre 2000 y 2100 y presupuesto no negativo.

### `event_members`
- `UNIQUE (event_id, user_id)` impide más de una inscripción por usuario y evento (RP-04).
- `display_name_snapshot` y `family_id` registran la información usada en el evento (RF-012, RFAM-05).
- FK a `profiles` y `families` con `on delete restrict` para proteger el historial.

### `draw_executions`
- `UNIQUE (event_id, execution_number)` numera las ejecuciones por evento.
- `UNIQUE (event_id, idempotency_key)` evita duplicados por reintentos de red.
- Índice único parcial `(event_id) WHERE is_current` garantiza una sola ejecución vigente (RS-13, RS-14).
- Trigger `draw_executions_single_current`: al marcar una ejecución como vigente, desmarca la anterior.
- `created_by` registra quién inició la ejecución.

### `assignments`
- `UNIQUE (execution_id, giver_member_id)` y `UNIQUE (execution_id, receiver_member_id)` garantizan uno-a-uno (RS-02, RS-03).
- `CHECK (giver_member_id <> receiver_member_id)` impide autoasignaciones (RS-04).
- Trigger `assignments_enforce_scope`: emisor y destinatario deben ser miembros activos del mismo evento que la ejecución.

### `draw_presentations`
- `UNIQUE (execution_id, participant_id)`.
- Duración de animación entre 1 s y 10 min, persistida para reconstruir la experiencia (RR-04, RR-05).
- Trigger `draw_presentations_enforce_scope`: el participante debe pertenecer al evento de la ejecución.
- Estados (`presentation_status`): `pending` → `ready` → `spinning` → `revealed` (`failed` reservado). Ver `docs/presentation.md`.
- Constraints de coherencia temporal: `pending`/`ready` sin tiempos, `spinning` con `started_at` y `reveal_at`, `revealed` con los tres, y `reveal_at >= started_at`.
- Funciones `start_presentation(event_id, started_by)` y `finish_presentation(event_id, force)`, `SECURITY DEFINER` y ejecutables solo por `service_role`.

### `audit_log`
- Append-only: `actor_id`, `action`, `entity_type`, `entity_id`, `metadata` (JSONB), `created_at`.
- Solo administradores pueden leerlo; escribe el servidor con `service_role`.
- Sin políticas de `insert/update/delete` para `authenticated`: un cliente no puede alterar la auditoría.
- `actor_id` usa `on delete set null` para conservar el registro histórico.

## RLS (defensa en profundidad)

La aplicación escribe mediante el servidor Nuxt con `service_role` (que omite RLS). Estas políticas protegen cualquier acceso directo desde el cliente Supabase.

| Tabla | Participante (`authenticated`) | Admin |
| --- | --- | --- |
| `events` | Lee eventos donde es miembro activo | Todo |
| `event_members` | Lee solo su propia inscripción | Todo |
| `draw_executions` | Lee solo la ejecución vigente de sus eventos | Todo |
| `assignments` | Lee solo su fila como emisor en la ejecución vigente | Todo |
| `draw_presentations` | Lee solo su fila en la ejecución vigente | Todo |
| `audit_log` | Sin acceso | Solo lectura |
| `profiles`, `families`, `family_credentials` | Según políticas de la Fase 1 | Todo |

- Escrituras de dominio: solo admin mediante políticas `FOR ALL`; las operaciones reales del servidor usan `service_role`.
- Sin acceso `anon` a ninguna tabla (se revocan privilegios explícitamente).
- Helpers `SECURITY DEFINER` para evitar recursión de RLS y centralizar la autorización: `is_event_member`, `can_view_assignment`, `can_view_presentation`.

## Seed de desarrollo

`supabase/seed.sql` crea datos ficticios reproducibles:

- 70 participantes (`seed.p01` … `seed.p70`) repartidos en 10 familias de 7.
- Contraseñas conocidas: `Familia-01` … `Familia-10` (una por familia).
- Admin de seed: `seed.admin` / `Seed-Admin-2026!`.
- Evento `Sorteo Navidad 2026 (seed)` en estado `drawn`, con una ejecución vigente, asignaciones uno-a-uno en anillo y una presentación por participante.
- Es idempotente (`on conflict do nothing`) y solo para desarrollo.
- Para eliminarlo: migración `202612120002_remove_seed_data.sql`.

Advertencia: crea usuarios reales en Supabase Auth. **No ejecutar en producción.**

## Pruebas de constraints y RLS

```powershell
pnpm db:test
```

`scripts/db-test.ts` crea datos temporales con `service_role`, inicia sesión como participantes reales con la clave anon y comprueba:

1. Aislamiento RLS: cada participante solo ve su evento, su inscripción, la ejecución vigente y su propia asignación/presentación.
2. No puede leer asignaciones ajenas ni escribir en `assignments`/`event_members`.
3. Constraints SQL: autoasignación (`23514`), emisor duplicado (`23505`), destinatario duplicado (`23505`), duración fuera de rango (`23514`).
4. Trigger de alcance: asignación cruzada entre eventos rechazada (`P0001`).
5. Una sola ejecución vigente por evento y democión automática de la anterior.
6. `audit_log`: escritura por service role y lectura denegada al participante.
7. `anon` sin acceso a ninguna tabla (`42501`).

Todo se ejecuta contra el proyecto real y se borra al final, incluso si falla. No requiere el dev server.

## Estado

- Migración `202612110003` aplicada y validada (`pnpm db:check`).
- Pruebas de constraints y RLS aprobadas (`pnpm db:test`, 28 aserciones) con la migración 3.
- Pendiente: aplicar `202612110004_audit_log.sql`; después `pnpm db:check` y `pnpm db:test` deben pasar incluyendo las comprobaciones de auditoría.
- Pendiente opcional: ejecutar `supabase/seed.sql` en el proyecto de desarrollo para cargar los 70 participantes.
