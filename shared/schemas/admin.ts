import { z } from 'zod'
import { passwordSchema, usernameSchema } from './auth'
import {
  eventInputSchema,
  eventStatusSchema,
  genderCategorySchema,
  membershipStatusSchema,
} from './domain'

const nonEmptyPatch = <T extends z.ZodRawShape>(schema: z.ZodObject<T>) =>
  schema.refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  })

export const familyCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(100),
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: 'Las contraseñas no coinciden',
  path: ['confirmPassword'],
})
export type FamilyCreateInput = z.infer<typeof familyCreateSchema>

export const familyUpdateSchema = nonEmptyPatch(
  z.object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(100).optional(),
    confirmPassword: z.string().optional(),
  }).refine((data) => !data.password || data.password === data.confirmPassword, {
    message: 'Las contraseñas no coinciden',
    path: ['confirmPassword'],
  }),
)
export type FamilyUpdateInput = z.infer<typeof familyUpdateSchema>

/**
 * Alta de una cuenta (administrador o participante).
 *
 * `familyId` es obligatorio para participantes: sin familia no se puede
 * inscribir en ningún evento (ver `admin-enrollments.service.ts`).
 * `genderCategory` es obligatorio para participantes: el género se declara al
 * crear la cuenta, no al inscribirla en un evento.
 */
export const adminUserProvisionSchema = z
  .object({
    username: usernameSchema,
    displayName: z
      .string()
      .trim()
      .min(1, 'El nombre no puede estar vacío')
      .max(120, 'El nombre no puede superar los 120 caracteres'),
    accountType: z.enum(['admin', 'participant']),
    familyId: z.string().uuid('La familia no es válida').optional(),
    genderCategory: genderCategorySchema.optional(),
    password: passwordSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.accountType === 'participant' && !data.genderCategory) {
      ctx.addIssue({
        code: 'custom',
        path: ['genderCategory'],
        message: 'El género es obligatorio para los participantes',
      })
    }
  })
export type AdminUserProvisionInput = z.infer<typeof adminUserProvisionSchema>

export const userUpdateSchema = nonEmptyPatch(
  z.object({
    displayName: z.string().trim().min(1).max(120).optional(),
    status: z.enum(['active', 'disabled']).optional(),
    familyId: z.string().uuid().nullable().optional(),
    genderCategory: genderCategorySchema.optional(),
  }),
)
export type UserUpdateInput = z.infer<typeof userUpdateSchema>

export const eventCreateSchema = eventInputSchema
export type EventCreateInput = z.infer<typeof eventCreateSchema>

export const eventUpdateSchema = nonEmptyPatch(
  z.object({
    name: z.string().trim().min(1).max(120).optional(),
    year: z.number().int().min(2000).max(2100).optional(),
    eventDate: z.iso.date().nullable().optional(),
    budget: z.number().nonnegative().max(100_000_000).nullable().optional(),
  }),
)
export type EventUpdateInput = z.infer<typeof eventUpdateSchema>

export const eventStatusUpdateSchema = z.object({
  status: eventStatusSchema,
})
export type EventStatusUpdateInput = z.infer<typeof eventStatusUpdateSchema>

export const enrollmentCreateSchema = z.object({
  userId: z.string().uuid(),
  familyId: z.string().uuid().optional(),
  displayName: z.string().trim().min(1).max(120).optional(),
})
export type EnrollmentCreateInput = z.infer<typeof enrollmentCreateSchema>

export const enrollmentUpdateSchema = nonEmptyPatch(
  z.object({
    displayName: z.string().trim().min(1).max(120).optional(),
    membershipStatus: membershipStatusSchema.optional(),
  }),
)
export type EnrollmentUpdateInput = z.infer<typeof enrollmentUpdateSchema>

export const enrollmentBulkSchema = z.object({
  familyId: z.string().uuid().optional(),
})
export type EnrollmentBulkInput = z.infer<typeof enrollmentBulkSchema>

export const auditListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  entityType: z.string().trim().min(1).max(60).optional(),
  entityId: z.string().uuid().optional(),
  action: z.string().trim().min(1).max(60).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})
export type AuditListQuery = z.infer<typeof auditListQuerySchema>

/**
 * Body of a draw execution. The idempotency key makes network retries safe:
 * the same key always resolves to the same execution.
 */
export const drawExecuteSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(200),
  algorithmVersion: z.string().trim().min(1).max(40).optional(),
})
export type DrawExecuteInput = z.infer<typeof drawExecuteSchema>
