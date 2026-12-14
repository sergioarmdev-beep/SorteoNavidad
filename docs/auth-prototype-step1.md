# Paso 1 — Prototipo de autenticación (gate §8.3)

Objetivo: validar el modelo **identidad individual + contraseña familiar compartida** (participantes) y **credenciales individuales robustas** (admins) antes de construir el resto del sistema.

## Decisiones aplicadas (confirmadas)
- Identificador de login: **`username` único** (normalizado a minúsculas; admite espacios simples internos, sin tildes).
- Recuperación/restablecimiento de contraseña: **solo admin**.

## Implementación
- Migraciones:
  - `supabase/migrations/202612110001_auth_prototype.sql`: `families`, `family_credentials`, `profiles` + RLS base. El bootstrap del admin solo inserta el perfil si el usuario de Auth ya existe (permite reproducir el esquema desde cero).
  - `supabase/migrations/202612110002_auth_session_version.sql`: columna `profiles.sessions_valid_after` para invalidar sesiones existentes.
- Login server-side: `POST /api/auth/login` (`username` + `password`) → resuelve el perfil por `username`, autentica contra Supabase Auth usando email interno `<username>@<dominio-interno>` (los espacios se codifican como `~20`, p. ej. `mario~20quispe@…`) y devuelve sesión por cookies.
- Sesión actual: `GET /api/auth/me`. Logout: `POST /api/auth/logout`.
- Admin-only: `POST /api/admin/families`, `POST /api/admin/users` (provisiona usuario), `POST /api/admin/family-password` (resetea contraseña familiar y la sincroniza a todos los miembros).
- Consulta autorizada (patrón): `GET /api/me/assignment` exige sesión y consulta solo por identidad de sesión (no acepta `userId` del cliente).
- UI mínima de verificación manual: `/login` y `/`.

## Modelo de contraseña familiar (cómo se cumple)
- Cada persona tiene identidad individual en Supabase Auth (`auth.users`) + perfil (`public.profiles`).
- Para participantes de la misma familia, la contraseña de Supabase Auth se mantiene sincronizada a la **misma** contraseña familiar (al provisionar y al resetear).
- Resultado: el mismo password funciona para dos usuarios distintos de la familia, pero la sesión/`userId` es individual.
- Riesgo inherente (documentado en §8.2): hay suplantación posible dentro de la misma familia si se conoce el username ajeno; se mitiga fuera de la familia con identidad + RLS + autorización server-side.

## Invalidación de sesiones (checklist §8.3, punto 6)
Supabase Auth no permite revocar por API todas las sesiones de otro usuario. Para que un reset familiar invalide sesiones de inmediato:

1. Al iniciar sesión, el servidor firma una cookie `as_session_version` (HMAC-SHA256 con un secreto exclusivo de servidor) cuyo valor es `profiles.sessions_valid_after`.
2. En cada request autenticado, `getCurrentAuthUser` compara la cookie firmada con el valor actual del perfil.
3. `POST /api/admin/family-password` actualiza `sessions_valid_after = now()` para todos los miembros **antes** de cambiar las contraseñas; las cookies anteriores dejan de coincidir.
4. El secreto de firma es la service role key (nunca llega al cliente). Rotarla invalida todas las sesiones.

Consecuencia: tras desplegar este cambio, las sesiones existentes sin cookie deben volver a iniciar sesión. Es el comportamiento esperado y seguro para el prototipo.

## Configuración requerida
1. Crear/ajustar `.env` local desde `.env.example` (no commitear secretos). Requiere:
   - `NUXT_PUBLIC_SUPABASE_URL`
   - `NUXT_PUBLIC_SUPABASE_KEY` (anon/publishable)
   - `NUXT_SUPABASE_SERVICE_ROLE_KEY` (**solo server**)
   - Opcional: `NUXT_SUPABASE_INTERNAL_EMAIL_DOMAIN`
2. Aplicar **las dos migraciones** en el proyecto Supabase (`202612110001_...` y `202612110002_...`).
3. `pnpm install` y `pnpm dev`.

## Bootstrap (primer admin)
No existe un admin inicial por API. Crear el primer admin en Supabase:
1. Crear usuario en Supabase Auth (email interno): `admin@users.sorteonavidad.local` (o el dominio configurado) con contraseña robusta.
2. Insertar perfil con el mismo `id` de `auth.users`:
   - `username='admin'`, `account_type='admin'`, `status='active'`, `family_id=NULL`.

La migración inicial solo registra el perfil del admin conocido si ese usuario ya existe en Auth; en entornos nuevos hay que crearlo primero.

## Validación automatizada del gate
`scripts/auth-gate.ts` ejecuta el checklist contra un proyecto Supabase real y borra los datos temporales al final. Requisitos:
- Migraciones aplicadas y app corriendo en `AUTH_GATE_BASE_URL` (por defecto `http://localhost:3000`).
- Un admin existente (`AUTH_GATE_ADMIN_USERNAME` / `AUTH_GATE_ADMIN_PASSWORD`) **o** el flag `--bootstrap-admin`, que crea un admin temporal y lo elimina al terminar.

Comandos (PowerShell):
```powershell
# Solo comprueba configuración/conectividad; no crea datos.
pnpm auth:gate:check

# Gate completo con un admin existente.
$env:AUTH_GATE_ADMIN_USERNAME='admin'; $env:AUTH_GATE_ADMIN_PASSWORD='...'; pnpm auth:gate

# Gate completo con admin temporal (se elimina al final).
pnpm auth:gate --bootstrap-admin
```

Qué valida:
1. Login de admin y rol administrativo.
2. Alta de familia y de dos participantes con la misma contraseña familiar.
3. Sesiones distintas para ambos integrantes.
4. `GET /api/auth/me` devuelve la identidad individual correcta.
5. `GET /api/me/assignment` queda acotado a la identidad de la sesión.
6. Reset familiar: la contraseña anterior falla, la nueva funciona.
7. Las sesiones anteriores de ambos integrantes quedan invalidadas.
8. Limpieza de usuarios, familia y credenciales temporales.

## Checklist §8.3
| # | Requisito | Cobertura |
|---|---|---|
| 1 | Dos cuentas distintas en la misma familia | Script (crea familia + 2 participantes) |
| 2 | Ambas inician sesión con la misma contraseña familiar | Script |
| 3 | Sesiones individuales | Script (`userId` distintos + `/api/auth/me`) |
| 4 | Consulta autorizada individual | Script (`/api/me/assignment` acotado) |
| 5 | Cambio de contraseña familiar | Script (vieja falla, nueva funciona) |
| 6 | Invalidación/renovación de sesiones | Script (cookie de versión + `sessions_valid_after`) |
| 7 | Recuperación de acceso | Manual: solo admin puede resetear; no hay self-service |
| 8 | Anti-enumeración/fuerza bruta | Unit tests de esquema + rate limit; login responde genérico |

Estado actual: **gate §8.3 aprobado** el 11/12/2026 con `pnpm auth:gate --bootstrap-admin` (admin temporal, familia y dos participantes; datos eliminados al final). La migración `202612110002` está aplicada. La Fase 2 (esquema de dominio) vive en `supabase/migrations/202612110003_domain_schema.sql` y se documenta en `docs/domain-schema.md`; su validación es `pnpm db:check`.

## Pendientes para endurecer (antes de producción)
- Rate limit actual es en memoria (no distribuido). Usar límite distribuido/WAF en producción.
- Configurar TTL corto de access token + rotación de refresh como defensa en profundidad (la autoridad de invalidación es la cookie de versión).
- Añadir auditoría de acciones admin (RF/RN de auditoría en docs).
- Confirmar el flujo completo con el gate automatizado contra el proyecto real.
- Protección CSRF explícita para endpoints administrativos (hoy mitigada por cookies `SameSite=Lax`).
