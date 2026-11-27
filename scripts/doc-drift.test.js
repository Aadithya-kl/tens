import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

describe('CLAUDE.md drift', () => {
  test('hook return list matches useIncrementalGame return object', () => {
    const src = read('src/game/useIncrementalGame.js')
    const idx = src.lastIndexOf('\n  return {')
    const body = src.slice(idx).split('\n  }\n')[0].split('\n').slice(2)
    const actual = new Set(
      body
        .map((l) => l.trim().replace(/,$/, ''))
        .filter(Boolean)
        .map((l) => l.split(':')[0].trim()),
    )
    const doc = read('CLAUDE.md').replace(/\s+/g, ' ')
    const m = doc.match(/exposes `?\{([^}]*)\}/)
    expect(m, 'CLAUDE.md: could not find the "exposes { … }" hook return list').toBeTruthy()
    const documented = new Set(m[1].split(',').map((s) => s.trim()).filter(Boolean))
    const missing = [...actual].filter((k) => !documented.has(k))
    const extra = [...documented].filter((k) => !actual.has(k))
    expect(
      { missing, extra },
      'Fix CLAUDE.md Architecture item 2 (useIncrementalGame return list)',
    ).toEqual({ missing: [], extra: [] })
  })
})

describe('PR babysitter ordering wording drift (#1250)', () => {
  // The babysitter may arm auto-merge, so PRs can land out of PR-number order: instructions must say
  // it *processes* PRs in that order, never that it *merges* in that order.
  const files = [
    'CLAUDE.md',
    'AGENTS.md',
    'docs/AUTOMATION.md',
    '.claude/skills/dev-team/SKILL.md',
    '.github/copilot-instructions.md',
    '.github/workflows/autonomous-maintenance.yml',
  ]
  test.each(files)('%s does not claim the babysitter merges in PR order', (file) => {
    const text = read(file).replace(/\s+/g, ' ')
    expect(text).not.toMatch(/merges,? in PR(-number)? order/i)
  })

  test('AUTOMATION.md "Merge commits only" paragraph is not folded into the trade-off list', () => {
    const doc = read('docs/AUTOMATION.md')
    const idx = doc.indexOf('Merge commits only:')
    expect(idx).toBeGreaterThan(-1)
    expect(doc.slice(0, idx)).toMatch(/\n\n$/)
  })
})
