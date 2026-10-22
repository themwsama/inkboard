import { expect, test } from 'vitest'
import { slugify, uniqueSlug, validateName } from './names'

test('validateName trims and rejects empty, slashes, colons, dot-starts and long names', () => {
  expect(validateName('  Biology  ')).toBe('Biology')
  for (const bad of ['', '   ', 'a/b', 'a:b', '.hidden', 'x'.repeat(121)]) {
    expect(() => validateName(bad), bad).toThrow()
  }
})

test('slugify folds accents and punctuation', () => {
  expect(slugify('Café Notes!')).toBe('cafe-notes')
  expect(slugify('Straße & Æther')).toBe('strasse-aether')
  expect(slugify('***')).toBe('untitled')
})

test('uniqueSlug numbers collisions from 2', () => {
  expect(uniqueSlug('bio', new Set())).toBe('bio')
  expect(uniqueSlug('bio', new Set(['bio', 'bio-2']))).toBe('bio-3')
})
