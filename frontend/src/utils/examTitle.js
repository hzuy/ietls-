const SKILL_LABELS = {
  reading: 'Reading',
  listening: 'Listening',
  writing: 'Writing',
  speaking: 'Speaking',
}

/**
 * Tạo tên hiển thị dễ đọc cho bài thi / bài làm dựa theo thuộc tính có cấu trúc
 * (`seriesName`, `bookNumber`, `testNumber`, `skill`) thay vì tên thô admin nhập tay
 * như "cam19", "cam18 test 2222".
 *
 * Ví dụ: "IELTS Mock Test 19 · Test 4 · Speaking".
 * Đề lẻ không thuộc bộ đề vẫn giữ nguyên `exam.title`.
 */
export function formatExamDisplayTitle(exam, fallbackSkill = null) {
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

  const precomputed = typeof exam.displayTitle === 'string' ? exam.displayTitle.trim() : ''
  if (precomputed) return precomputed

  const rawTitle = typeof exam.title === 'string' ? exam.title.trim() : ''
  if (rawTitle) return rawTitle
  if (testNumber != null && skillLabel) return `Test ${testNumber} · ${skillLabel}`
  return skillLabel || ''
}
