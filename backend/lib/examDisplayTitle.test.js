import { describe, it, expect } from 'vitest'
import { formatExamDisplayTitle, withExamDisplayTitle } from './examDisplayTitle'

describe('formatExamDisplayTitle', () => {
  it('formats series + bookNumber + testNumber + skill instead of raw title like "cam19"', () => {
    expect(
      formatExamDisplayTitle({
        title: 'cam19',
        skill: 'speaking',
        bookNumber: 19,
        testNumber: 4,
        series: { name: 'IELTS Mock Test' },
      })
    ).toBe('IELTS Mock Test 19 · Test 4 · Speaking')
  })

  it('uses fallbackSkill when exam.skill is omitted', () => {
    expect(
      formatExamDisplayTitle(
        {
          title: 'cam18 test 2222',
          bookNumber: 18,
          testNumber: 2,
          seriesName: 'IELTS Mock Test',
        },
        'writing'
      )
    ).toBe('IELTS Mock Test 18 · Test 2 · Writing')
  })

  it('handles missing bookNumber or testNumber gracefully inside a series', () => {
    expect(
      formatExamDisplayTitle({
        title: 'raw',
        skill: 'reading',
        bookNumber: 1,
        testNumber: null,
        seriesName: 'IELTS Practice Plus',
      })
    ).toBe('IELTS Practice Plus 1 · Reading')

    expect(
      formatExamDisplayTitle({
        title: 'raw',
        skill: 'listening',
        bookNumber: null,
        testNumber: 3,
        seriesName: 'IELTS Mock Test',
      })
    ).toBe('IELTS Mock Test · Test 3 · Listening')
  })

  it('falls back to raw exam.title for standalone exams without a series', () => {
    expect(
      formatExamDisplayTitle({
        title: 'Cambridge 19 Test 1 Speaking',
        skill: 'speaking',
      })
    ).toBe('Cambridge 19 Test 1 Speaking')
  })

  it('withExamDisplayTitle attaches seriesName and displayTitle without mutating original object', () => {
    const input = { id: 59, title: 'cam19', bookNumber: 19, testNumber: 4, series: { name: 'IELTS Mock Test' } }
    const out = withExamDisplayTitle(input, 'speaking')
    expect(out.seriesName).toBe('IELTS Mock Test')
    expect(out.displayTitle).toBe('IELTS Mock Test 19 · Test 4 · Speaking')
    expect(out.title).toBe('cam19')
  })
})
