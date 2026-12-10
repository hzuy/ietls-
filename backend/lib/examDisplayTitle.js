'use strict'

const SKILL_LABELS = {
  reading: 'Reading',
  listening: 'Listening',
  writing: 'Writing',
  speaking: 'Speaking',
}

/**
 * Chuẩn hóa tên hiển thị bài thi/bài làm theo thuộc tính có cấu trúc
 * (tên bộ đề + số sách + số Test + kỹ năng), thay vì phụ thuộc vào
 * chuỗi `title` thô admin nhập tay (vd. "cam19", "cam18 test 2222").
 *
 * Ví dụ:
 *   { series: { name: 'IELTS Mock Test' }, bookNumber: 19, testNumber: 4, skill: 'speaking', title: 'cam19' }
 *   -> "IELTS Mock Test 19 · Test 4 · Speaking"
 *
 * Đề lẻ không thuộc bộ đề (không có seriesName) vẫn giữ nguyên `exam.title`.
 */
function formatExamDisplayTitle(exam, fallbackSkill = null) {
  if (!exam || typeof exam !== 'object') return ''

  const seriesName = String(exam.seriesName || exam.series?.name || '').trim()
  const bookNumber = exam.bookNumber != null && exam.bookNumber !== '' ? exam.bookNumber : null
  const testNumber = exam.testNumber != null && exam.testNumber !== '' ? exam.testNumber : null
  const rawSkill = String(exam.skill || fallbackSkill || '').toLowerCase()
  const skillLabel = SKILL_LABELS[rawSkill] || ''

  if (seriesName) {
    const bookPart = bookNumber != null ? `${seriesName} ${bookNumber}` : seriesName
    const parts = [bookPart]
    if (testNumber != null) parts.push(`Test ${testNumber}`)
    if (skillLabel) parts.push(skillLabel)
    return parts.join(' · ')
  }

  const rawTitle = typeof exam.title === 'string' ? exam.title.trim() : ''
  if (rawTitle) return rawTitle
  if (testNumber != null && skillLabel) return `Test ${testNumber} · ${skillLabel}`
  return skillLabel || ''
}

function withExamDisplayTitle(exam, fallbackSkill = null) {
  if (!exam || typeof exam !== 'object') return exam
  const seriesName = exam.seriesName ?? exam.series?.name ?? null
  return {
    ...exam,
    seriesName,
    displayTitle: formatExamDisplayTitle({ ...exam, seriesName }, fallbackSkill),
  }
}

module.exports = {
  SKILL_LABELS,
  formatExamDisplayTitle,
  withExamDisplayTitle,
}
