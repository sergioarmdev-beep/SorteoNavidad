import type { H3Event } from 'h3'
import { adminUserProvisionSchema } from '../../shared/schemas/admin'
import { hashPassword, verifyPassword } from '../utils/password'
import { normalizeUsername } from '../utils/identity'
import { useSupabaseAdmin, usernameToInternalEmail } from '../utils/supabase'
import { requireAdminUser } from './auth.service'
import { recordAdminAction } from './audit.service'
import { parseInput } from '../utils/validation'
import { getFamilyPlainPassword } from '../repositories/families.repository'

export async function provisionUser(event: H3Event, input: unknown) {
  const adminUser = await requireAdminUser(event)
  // `parseInput` devuelve los detalles por campo en `data.issues`: la UI puede
  // mostrar qué falla en lugar de un "Invalid payload" sin más.
  const { username, displayName, accountType, familyId, genderCategory } = parseInput(
    adminUserProvisionSchema,
    input,
  )
  const normalized = normalizeUsername(username)
  const admin = useSupabaseAdmin(event)

  let userPassword: string | null = null

  if (accountType === 'participant') {
    if (!familyId) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Selecciona la familia del participante (es obligatoria)',
      })
    }
    const { data: family, error: familyError } = await admin
      .from('families')
      .select('id')
      .eq('id', familyId)
      .maybeSingle()
    if (familyError || !family) {
      throw createError({ statusCode: 400, statusMessage: 'La familia seleccionada no existe' })
    }

    // Family must have a credential already (created with the family).
    // Use the family password for the participant.
    const { data: cred } = await admin
      .from('family_credentials')
      .select('password_hash')
      .eq('family_id', familyId)
      .maybeSingle()
    if (!cred?.password_hash) {
      throw createError({
        statusCode: 400,
        statusMessage: 'La familia no tiene contraseña configurada. Configúrala al crear la familia o usa "Restablecer contraseña" en el detalle de la familia.',
      })
    }
    // Get the stored plaintext family password to create the auth user
    userPassword = await getFamilyPlainPassword(admin, familyId)
    if (!userPassword) {
      throw createError({
        statusCode: 400,
        statusMessage: 'No se pudo obtener la contraseña familiar. Usa "Restablecer contraseña" en el detalle de la familia.',
      })
    }
  } else {
    // For admin users, password is still required in the request
    const parsed = adminUserProvisionSchema.safeParse(input)
    if (!parsed.success || !parsed.data.password) {
      throw createError({
        statusCode: 400,
        statusMessage: 'La contraseña es obligatoria para usuarios administradores.',
      })
    }
    userPassword = parsed.data.password
  }

  const email = usernameToInternalEmail(event, normalized)
  const { data: created, error: createErrorAuth } = await admin.auth.admin.createUser({
    email,
    password: userPassword,
    email_confirm: true,
    app_metadata: { account_type: accountType },
    user_metadata: { username: normalized, display_name: displayName },
  })

  if (createErrorAuth || !created.user) {
    // Avoid leaking internal details; uniqueness conflicts show as generic.
    const msg = createErrorAuth?.message?.toLowerCase().includes('already')
      ? 'El usuario ya existe'
      : 'No se pudo crear la cuenta'
    throw createError({ statusCode: 400, statusMessage: msg })
  }

  const { error: profileError } = await admin.from('profiles').insert({
    id: created.user.id,
    username: normalized,
    display_name: displayName,
    account_type: accountType,
    status: 'active',
    family_id: accountType === 'participant' ? familyId : null,
    gender_category: genderCategory ?? 'neutral',
  })

  if (profileError) {
    // Best-effort rollback of auth user to avoid orphan identity.
    await admin.auth.admin.deleteUser(created.user.id)
    const msg = profileError.message?.toLowerCase().includes('duplicate')
      ? 'El usuario ya existe'
      : 'No se pudo crear el perfil del participante'
    throw createError({ statusCode: 400, statusMessage: msg })
  }

  await recordAdminAction(event, adminUser, {
    action: 'user.create',
    entityType: 'profile',
    entityId: created.user.id,
    metadata: {
      username: normalized,
      accountType,
      familyId: familyId ?? null,
      genderCategory: genderCategory ?? 'neutral',
    },
  })

  return {
    id: created.user.id,
    username: normalized,
    accountType,
    familyId: familyId ?? null,
    genderCategory: genderCategory ?? 'neutral',
  }
}
