import { buildLineDiffSegments, computeBlockIntraDiff, computeIntraDiff, splitTokenWithRanges } from '@/lib/git/intra-diff'

describe('intra-diff', () => {
  describe('computeIntraDiff', () => {
    it('returns empty ranges when strings are identical', () => {
      const res = computeIntraDiff('const x = 1;', 'const x = 1;')
      expect(res.oldRanges).toEqual([])
      expect(res.newRanges).toEqual([])
    })

    it('identifies deleted character snippet in line', () => {
      // old: BeforeConfigType *int32
      // new: BeforeConfigType int32
      const res = computeIntraDiff('BeforeConfigType *int32', 'BeforeConfigType int32')
      expect(res.oldRanges).toEqual([[17, 18]])
      expect('BeforeConfigType *int32'.slice(res.oldRanges[0][0], res.oldRanges[0][1])).toBe('*')
      expect(res.newRanges).toEqual([])
    })

    it('identifies added character snippet in line', () => {
      // old: AfterConfigType int32
      // new: AfterConfigType *int32
      const res = computeIntraDiff('AfterConfigType int32', 'AfterConfigType *int32')
      expect(res.oldRanges).toEqual([])
      expect(res.newRanges).toEqual([[16, 17]])
      expect('AfterConfigType *int32'.slice(res.newRanges[0][0], res.newRanges[0][1])).toBe('*')
    })

    it('handles replacement in the middle of a token or phrase', () => {
      const res = computeIntraDiff('const user = getCachedUser()', 'const user = getLiveUser()')
      expect(res.oldRanges.length).toBeGreaterThan(0)
      expect(res.newRanges.length).toBeGreaterThan(0)
    })

    it('handles empty old or new string gracefully', () => {
      const addOnly = computeIntraDiff('', 'hello world')
      expect(addOnly.oldRanges).toEqual([])
      expect(addOnly.newRanges).toEqual([[0, 11]])

      const delOnly = computeIntraDiff('hello world', '')
      expect(delOnly.oldRanges).toEqual([[0, 11]])
      expect(delOnly.newRanges).toEqual([])
    })
  })

  describe('splitTokenWithRanges', () => {
    it('returns single unhighlighted token when no ranges match', () => {
      const parts = splitTokenWithRanges('variableName', 0, [])
      expect(parts).toEqual([{ text: 'variableName', isHighlight: false }])
    })

    it('splits a token when range intersects it', () => {
      // Token '*int32' at start offset 16 with highlight at [16, 17]
      const parts = splitTokenWithRanges('*int32', 16, [[16, 17]])
      expect(parts).toEqual([
        { text: '*', isHighlight: true },
        { text: 'int32', isHighlight: false },
      ])
    })
  })

  describe('computeBlockIntraDiff', () => {
    it('does not falsely highlight wrapped unchanged properties when 1 line expands to multi-line with 1 added field', () => {
      const delLines = ["  const schema = z.object({ sessionId: z.string().min(1), controllerId: z.string().uuid(), quality: z.enum(['default', 'low', 'fast']).optional() })"]
      const addLines = [
        '  const schema = z.object({',
        '    sessionId: z.string().min(1),',
        '    controllerId: z.string().uuid(),',
        "    quality: z.enum(['default', 'low', 'fast']).optional(),",
        "    preview: z.enum(['0', '1']).optional(),",
        '  })',
      ]

      const res = computeBlockIntraDiff(delLines, addLines)
      // Old single line had zero deleted tokens; only line breaks changed
      expect(res.oldLineRanges[0]).toEqual([])
      // Unchanged wrapped lines have no intra-line highlight noise
      expect(res.newLineRanges[0]).toEqual([])
      expect(res.newLineRanges[1]).toEqual([])
      expect(res.newLineRanges[2]).toEqual([])
      expect(res.newLineRanges[5]).toEqual([])
      // Line 3 only added a trailing comma
      expect(res.newLineRanges[3]).toHaveLength(1)
      expect(addLines[3].slice(res.newLineRanges[3]![0][0], res.newLineRanges[3]![0][1])).toBe(',')
      // Line 4 highlights the newly added field as a single continuous range without leading indentation
      expect(res.newLineRanges[4]).toHaveLength(1)
      expect(addLines[4].slice(res.newLineRanges[4]![0][0], res.newLineRanges[4]![0][1])).toBe("preview: z.enum(['0', '1']).optional(),")
    })

    it('aligns matching lines across an inserted middle line for split view and highlights only real edits', () => {
      const delLines = ['  const first = fetchUser(id)', '  const third = formatName(user.name)']
      const addLines = ['  const first = fetchActiveUser(id)', '  const middle = auditAccess(id)', '  const third = formatDisplayName(user.name)']

      const res = computeBlockIntraDiff(delLines, addLines)
      expect(res.linePairs).toEqual([{ delIndex: 0, addIndex: 0 }, { addIndex: 1 }, { delIndex: 1, addIndex: 2 }])
      expect(delLines[0].slice(res.oldLineRanges[0]![0][0], res.oldLineRanges[0]![0][1])).toBe('fetchUser')
      expect(addLines[0].slice(res.newLineRanges[0]![0][0], res.newLineRanges[0]![0][1])).toBe('fetchActiveUser')
      expect(addLines[1].slice(res.newLineRanges[1]![0][0], res.newLineRanges[1]![0][1])).toBe('const middle = auditAccess(id)')
      expect(delLines[1].slice(res.oldLineRanges[1]![0][0], res.oldLineRanges[1]![0][1])).toBe('formatName')
      expect(addLines[2].slice(res.newLineRanges[2]![0][0], res.newLineRanges[2]![0][1])).toBe('formatDisplayName')
    })

    it('suppresses noisy punctuation-only matches when a line is completely rewritten', () => {
      const res = computeBlockIntraDiff(["import { alpha } from './alpha'"], ['export const MAX_RETRY = 5'])
      expect(res.oldLineRanges[0]).toBeUndefined()
      expect(res.newLineRanges[0]).toBeUndefined()
    })
  })

  describe('buildLineDiffSegments', () => {
    it('groups multiple consecutive Shiki tokens inside one diffRange into a single highlight segment', () => {
      const text = '  preview: z.string()'
      const tokens = [
        { content: '  ', color: '#888' },
        { content: 'preview', color: '#111' },
        { content: ':', color: '#222' },
        { content: ' ', color: '#888' },
        { content: 'z', color: '#333' },
        { content: '.', color: '#222' },
        { content: 'string', color: '#444' },
        { content: '()', color: '#222' },
      ]
      const segments = buildLineDiffSegments(text, tokens, [[2, text.length]])
      expect(segments).toHaveLength(2)
      expect(segments[0]).toEqual({
        isHighlight: false,
        slices: [{ text: '  ', token: tokens[0] }],
      })
      expect(segments[1].isHighlight).toBe(true)
      expect(segments[1].slices.map((s) => s.text).join('')).toBe('preview: z.string()')
      expect(segments[1].slices[0].token?.color).toBe('#111')
    })
  })
})
