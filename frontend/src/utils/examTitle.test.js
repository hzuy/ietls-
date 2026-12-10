import { describe, it, expect } from 'vitest'
import { formatExamDisplayTitle } from './examTitle'

describe('formatExamDisplayTitle (frontend)', () => {
  it('prefers structured series + book + test + skill over raw admin title', () => {
    expect(
      formatExamDisplayTitle(
        {
          id: 59,
          title: 'cam19',
          seriesName: 'IELTS Mock Test',
          bookNumber: 19,
          testNumber: 4,
        },
        'speaking'
      )
    ).toBe('IELTS Mock Test 19 · Test 4 · Speaking')
  })

  it('uses backend precomputed displayTitle when series metadata is absent', () => {
    expect(
      formatExamDisplayTitle({
        title: 'cam19',
        displayTitle: 'IELTS Mock Test 19 · Test 4 · Speaking',
      })
    ).toBe('IELTS Mock Test 19 · Test 4 · Speaking')
  })

  it('falls back to exam.title for standalone exams', () => {
    expect(
      formatExamDisplayTitle({ title: 'Cambridge 19 Test 1 Speaking' }, 'speaking')
    ).toBe('Cambridge 19 Test 1 Speaking')
  })
})
