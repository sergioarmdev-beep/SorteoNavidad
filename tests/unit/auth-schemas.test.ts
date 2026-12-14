import { describe, expect, it } from 'vitest'
import {
  familyPasswordResetSchema,
  loginSchema,
  passwordSchema,
} from '../../shared/schemas/auth'

describe('loginSchema', () => {
  it('acepta credenciales válidas', () => {
    const result = loginSchema.safeParse({ username: 'maria.gomez', password: 'secreto123' })
    expect(result.success).toBe(true)
  })

  it('recorta espacios del usuario', () => {
    const result = loginSchema.safeParse({ username: '  maria  ', password: 'secreto123' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.username).toBe('maria')
  })

  it('rechaza usuarios demasiado cortos, con tildes o con dobles espacios', () => {
    expect(loginSchema.safeParse({ username: 'ab', password: 'secreto123' }).success).toBe(false)
    expect(loginSchema.safeParse({ username: 'mañana', password: 'secreto123' }).success).toBe(false)
    expect(loginSchema.safeParse({ username: 'maria  gomez', password: 'secreto123' }).success).toBe(
      false,
    )
  })

  it('acepta espacios simples dentro del usuario', () => {
    const result = loginSchema.safeParse({ username: 'Maria Gomez', password: 'secreto123' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.username).toBe('Maria Gomez')
  })

  it('rechaza contraseñas fuera de rango', () => {
    expect(loginSchema.safeParse({ username: 'maria', password: 'corta' }).success).toBe(false)
  })
})

describe('passwordSchema', () => {
  it('acepta exactamente el mínimo y el máximo', () => {
    expect(passwordSchema.safeParse('12345678').success).toBe(true)
    expect(passwordSchema.safeParse('a'.repeat(128)).success).toBe(true)
  })

  it('rechaza fuera de rango', () => {
    expect(passwordSchema.safeParse('1234567').success).toBe(false)
    expect(passwordSchema.safeParse('a'.repeat(129)).success).toBe(false)
  })
})

describe('familyPasswordResetSchema', () => {
  it('exige un UUID de familia', () => {
    expect(
      familyPasswordResetSchema.safeParse({
        familyId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
        newPassword: 'nuevaClave123',
      }).success,
    ).toBe(true)

    expect(
      familyPasswordResetSchema.safeParse({
        familyId: 'no-es-uuid',
        newPassword: 'nuevaClave123',
      }).success,
    ).toBe(false)
  })
})
