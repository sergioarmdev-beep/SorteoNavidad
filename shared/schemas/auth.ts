import { z } from 'zod'

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'El usuario debe tener al menos 3 caracteres')
  .max(30, 'El usuario no puede superar los 30 caracteres')
  .regex(
    /^[a-z0-9._ -]+$/i,
    'El usuario solo admite letras, números, espacios, punto, guion y guion bajo (sin tildes ni otros símbolos)',
  )
  .refine(
    (value) => !/ {2,}/.test(value),
    'El usuario no puede tener dos espacios seguidos',
  )

export const passwordSchema = z
  .string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(128, 'La contraseña no puede superar los 128 caracteres')

export const loginSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
})

export type LoginInput = z.infer<typeof loginSchema>

export const familyPasswordResetSchema = z.object({
  familyId: z.string().uuid(),
  newPassword: passwordSchema,
})

export type FamilyPasswordResetInput = z.infer<typeof familyPasswordResetSchema>
