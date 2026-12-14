import { describe, expect, it } from 'vitest'
import { buildInternalEmail, normalizeUsername } from '../../server/utils/identity'
import { hashPassword, verifyPassword } from '../../server/utils/password'
import {
  sessionVersionFor,
  signSessionVersion,
  verifySessionVersion,
} from '../../server/utils/session-version'

describe('identity helpers', () => {
  it('normaliza el usuario a minúsculas y sin espacios externos', () => {
    expect(normalizeUsername('  Maria.Gomez ')).toBe('maria.gomez')
    expect(normalizeUsername('  Mario Quispe ')).toBe('mario quispe')
  })

  it('construye el email interno a partir del usuario normalizado', () => {
    expect(buildInternalEmail('  Maria.Gomez ', 'users.example.test')).toBe(
      'maria.gomez@users.example.test',
    )
  })

  it('codifica los espacios internos sin colisiones con usuarios existentes', () => {
    expect(buildInternalEmail('Mario Quispe', 'users.example.test')).toBe(
      'mario~20quispe@users.example.test',
    )
    // Un usuario literal con la secuencia de escape no puede colisionar.
    expect(buildInternalEmail('mario.20quispe', 'users.example.test')).toBe(
      'mario.20quispe@users.example.test',
    )
  })
})

describe('password hashing', () => {
  it('verifica la contraseña correcta y rechaza la incorrecta', () => {
    const stored = hashPassword('secreto-familiar-123')
    expect(stored.startsWith('scrypt$')).toBe(true)
    expect(verifyPassword('secreto-familiar-123', stored)).toBe(true)
    expect(verifyPassword('otra-contraseña', stored)).toBe(false)
  })

  it('rechaza hashes malformados sin lanzar', () => {
    expect(verifyPassword('x', '')).toBe(false)
    expect(verifyPassword('x', 'plain$text')).toBe(false)
    expect(verifyPassword('x', 'scrypt$salt$not-hex')).toBe(false)
  })
})

describe('session version', () => {
  const secret = 'test-secret-value'

  it('firma y verifica una versión', () => {
    const signed = signSessionVersion(1_767_225_600_000, secret)
    expect(verifySessionVersion(signed, secret)).toBe(1_767_225_600_000)
  })

  it('rechaza payload manipulado, secreto distinto o formato inválido', () => {
    const signed = signSessionVersion(1234, secret)
    const [, mac] = signed.split('.')

    expect(verifySessionVersion(`9999.${mac}`, secret)).toBeNull()
    expect(verifySessionVersion(signed, 'other-secret')).toBeNull()
    expect(verifySessionVersion('', secret)).toBeNull()
    expect(verifySessionVersion('only-payload', secret)).toBeNull()
    expect(verifySessionVersion('1234.', secret)).toBeNull()
    expect(verifySessionVersion('-1.abc', secret)).toBeNull()
  })

  it('normaliza timestamps a milisegundos', () => {
    expect(sessionVersionFor('1970-01-01T00:00:00+00:00')).toBe(0)
    expect(sessionVersionFor('2026-01-01T00:00:00.000Z')).toBe(1_767_225_600_000)
    expect(sessionVersionFor(null)).toBe(0)
    expect(sessionVersionFor('not-a-date')).toBe(0)
  })
})
