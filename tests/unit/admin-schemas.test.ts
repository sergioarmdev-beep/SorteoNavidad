import { describe, expect, it } from 'vitest'
import { adminUserProvisionSchema } from '../../shared/schemas/admin'

const validParticipant = {
  username: 'maria.gomez',
  displayName: 'María Gómez',
  accountType: 'participant' as const,
  familyId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  genderCategory: 'female' as const,
  password: 'ClaveSegura2026',
}

function messagesFor(input: unknown): Record<string, string> {
  const result = adminUserProvisionSchema.safeParse(input)
  if (result.success) throw new Error('the payload should be invalid')
  const issues: Record<string, string> = {}
  for (const issue of result.error.issues) {
    issues[issue.path.join('.')] = issue.message
  }
  return issues
}

describe('adminUserProvisionSchema', () => {
  it('acepta un participante válido', () => {
    const result = adminUserProvisionSchema.safeParse(validParticipant)
    expect(result.success).toBe(true)
  })

  it('acepta espacios simples y rechaza tildes o dobles espacios', () => {
    expect(
      adminUserProvisionSchema.safeParse({ ...validParticipant, username: 'maria gomez' }).success,
    ).toBe(true)
    expect(messagesFor({ ...validParticipant, username: 'mañana' }).username).toContain(
      'El usuario solo admite letras',
    )
    expect(messagesFor({ ...validParticipant, username: 'maria  gomez' }).username).toContain(
      'dos espacios',
    )
  })

  it('exige el género para los participantes', () => {
    const { genderCategory: _omitted, ...withoutGender } = validParticipant
    expect(messagesFor(withoutGender).genderCategory).toContain(
      'El género es obligatorio',
    )
  })

  it('rechaza un usuario demasiado corto', () => {
    expect(messagesFor({ ...validParticipant, username: 'ab' }).username).toContain(
      'al menos 3 caracteres',
    )
  })

  it('rechaza una contraseña demasiado corta', () => {
    expect(messagesFor({ ...validParticipant, password: 'corta' }).password).toContain(
      'al menos 8 caracteres',
    )
  })

  it('rechaza un nombre vacío', () => {
    expect(messagesFor({ ...validParticipant, displayName: '   ' }).displayName).toContain(
      'El nombre no puede estar vacío',
    )
  })

  it('rechaza una familia que no es un UUID', () => {
    expect(messagesFor({ ...validParticipant, familyId: 'Familia Pérez' }).familyId).toContain(
      'La familia no es válida',
    )
  })

  it('devuelve un detalle por campo para que la UI pueda señalarlo', () => {
    const issues = messagesFor({
      ...validParticipant,
      username: 'maria  gomez',
      password: 'corta',
    })
    expect(Object.keys(issues).sort()).toEqual(['password', 'username'])
  })
})
