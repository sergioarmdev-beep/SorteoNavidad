# 5. MODELO DE DATOS CONCEPTUAL

## 5.1. Entidades principales

### USERS

Identidad de cada usuario del sistema.

Campos conceptuales:

- id
- username
- account_type
- status
- created_at
- updated_at

Los administradores y participantes tendrán identidades individuales.

### PROFILES

Información personal asociada a una cuenta.

Campos conceptuales:

- id
- user_id
- display_name
- gender_category (`female`, `male`, `neutral`)
- created_at
- updated_at

La categoría de género pertenece a la cuenta y se declara al crearla; las inscripciones a eventos heredan ese valor (ver `docs/domain-schema.md`).

Los participantes no podrán editar su perfil directamente.

### FAMILIES

Representa una familia persistente entre eventos.

Campos conceptuales:

- id
- name
- description
- status
- created_at
- updated_at

Una familia podrá participar en múltiples eventos y su composición podrá modificarse.

### FAMILY_CREDENTIALS

Almacena la credencial compartida de cada familia.

Campos conceptuales:

- id
- family_id
- password_hash
- updated_at
- updated_by

Restricción:

- Una familia tendrá una única credencial vigente.

La contraseña se almacenará mediante un algoritmo de hash seguro.

### EVENTS

Representa cada edición del evento.

Campos conceptuales:

- id
- name
- year
- event_date
- budget
- status
- created_at
- updated_at

### EVENT_MEMBERS

Registra la participación de una cuenta en un evento.

Campos conceptuales:

- id
- event_id
- user_id
- family_id
- display_name_snapshot
- gender_category
- membership_status
- created_at

Esta entidad permite que una persona pertenezca a distintas familias en diferentes eventos.

Los campos de snapshot permiten conservar la información utilizada durante el evento aunque posteriormente se modifique el perfil o la composición familiar.

### EVENT_ADMINS

Representa la relación entre administradores y eventos si se necesita materializar permisos específicos.

Sin embargo, dado que los tres administradores son globales, la autorización administrativa principal deberá definirse a nivel global, no mediante asignaciones manuales para cada evento.

### DRAW_EXECUTIONS

Registra cada ejecución del sorteo.

Campos conceptuales:

- id
- event_id
- execution_number
- algorithm_version
- status
- started_at
- completed_at
- created_by
- is_current

### ASSIGNMENTS

Contiene las asignaciones reales.

Campos conceptuales:

- id
- execution_id
- giver_member_id
- receiver_member_id
- created_at

### DRAW_PRESENTATIONS

Almacena la información de la experiencia visual individual.

Campos conceptuales:

- id
- execution_id
- participant_id
- animation_duration_ms
- reveal_at
- presentation_status
- started_at
- completed_at

## 5.2. Relaciones

- USERS 1:N PROFILES, si se requiere conservar perfiles versionados; de lo contrario, puede simplificarse a una relación 1:1.
- USERS 1:N EVENT_MEMBERS.
- FAMILIES 1:1 FAMILY_CREDENTIALS.
- FAMILIES 1:N EVENT_MEMBERS.
- EVENTS 1:N EVENT_MEMBERS.
- EVENTS 1:N DRAW_EXECUTIONS.
- DRAW_EXECUTIONS 1:N ASSIGNMENTS.
- DRAW_EXECUTIONS 1:N DRAW_PRESENTATIONS.

## 5.3. Restricciones de integridad

Se deberán implementar restricciones equivalentes a:

- UNIQUE(event_id, user_id) en EVENT_MEMBERS.
- UNIQUE(family_id) en FAMILY_CREDENTIALS.
- UNIQUE(event_id, execution_number) en DRAW_EXECUTIONS.
- UNIQUE(execution_id, giver_member_id) en ASSIGNMENTS.
- UNIQUE(execution_id, receiver_member_id) en ASSIGNMENTS.
- CHECK(giver_member_id <> receiver_member_id).

Además, se deberán validar las relaciones entre participantes y eventos para impedir asignaciones cruzadas entre eventos.

La validación completa de una ejecución deberá realizarse dentro de una transacción.

## 5.4. Consideraciones históricas

Las familias y las cuentas son entidades persistentes.

Las inscripciones y las asignaciones son registros vinculados a eventos y ejecuciones concretas.

Las modificaciones actuales de una familia no deberán reescribir las relaciones históricas de un evento ya ejecutado.

Las ejecuciones anteriores deberán permanecer consultables para los administradores, incluso cuando ya no sean vigentes.

---
