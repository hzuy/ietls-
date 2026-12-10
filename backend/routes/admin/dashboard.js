const express = require('express')
const os = require('os')
const ExcelJS = require('exceljs')
const { sendServerError } = require('../../lib/httpErrors')
const { formatExamDisplayTitle } = require('../../lib/examDisplayTitle')
const router = express.Router()
const prisma = require('../../lib/prisma')
const authMiddleware = require('../../middleware/auth')
const validate = require('../../middleware/validate')
const { teacherOrAdmin, teacherOnly } = require('../../lib/roles')
const { attemptsQuerySchema, analyticsQuerySchema } = require('../../validators/submissionValidator')
const { roundBand } = require('../../lib/scoreUtils')
const { vnStartOfDay, vnEndOfDay, vnStartOfToday, vnStartOfMonth } = require('../../lib/vnDate')

// SWR cache + stampede protection — nay dùng chung ở lib/swrCache.js
// (dashboard overview giữ TTL mặc định 60s).
const { getOrRevalidate } = require('../../lib/swrCache')

// ─── OPTIMIZED DB AGGREGATIONS (Raw SQL for Performance) ─────────────────────

// Gộp 6 câu count() Band Distribution thành 1 query SQL CASE WHEN duy nhất.
// since/until (nullable, độc lập nhau) giới hạn theo Attempt.createdAt — dùng
// chung cho Dashboard overview (luôn unbounded, since=until=null) và Analytics
// (unbounded khi period='all', chỉ since cho preset week/month, cả hai khi
// dùng khoảng tùy chỉnh).
async function getBandDistribution(since = null, until = null) {
  let result
  if (since && until) {
    result = await prisma.$queryRaw`
      SELECT
        COUNT(CASE WHEN score < 4 THEN 1 END)::int as c0,
        COUNT(CASE WHEN score >= 4 AND score < 5 THEN 1 END)::int as c1,
        COUNT(CASE WHEN score >= 5 AND score < 6 THEN 1 END)::int as c2,
        COUNT(CASE WHEN score >= 6 AND score < 7 THEN 1 END)::int as c3,
        COUNT(CASE WHEN score >= 7 AND score < 8 THEN 1 END)::int as c4,
        COUNT(CASE WHEN score >= 8 THEN 1 END)::int as c5
      FROM "Attempt"
      WHERE score IS NOT NULL AND "createdAt" >= ${since} AND "createdAt" <= ${until};
    `
  } else if (since) {
    result = await prisma.$queryRaw`
      SELECT
        COUNT(CASE WHEN score < 4 THEN 1 END)::int as c0,
        COUNT(CASE WHEN score >= 4 AND score < 5 THEN 1 END)::int as c1,
        COUNT(CASE WHEN score >= 5 AND score < 6 THEN 1 END)::int as c2,
        COUNT(CASE WHEN score >= 6 AND score < 7 THEN 1 END)::int as c3,
        COUNT(CASE WHEN score >= 7 AND score < 8 THEN 1 END)::int as c4,
        COUNT(CASE WHEN score >= 8 THEN 1 END)::int as c5
      FROM "Attempt"
      WHERE score IS NOT NULL AND "createdAt" >= ${since};
    `
  } else {
    result = await prisma.$queryRaw`
      SELECT
        COUNT(CASE WHEN score < 4 THEN 1 END)::int as c0,
        COUNT(CASE WHEN score >= 4 AND score < 5 THEN 1 END)::int as c1,
        COUNT(CASE WHEN score >= 5 AND score < 6 THEN 1 END)::int as c2,
        COUNT(CASE WHEN score >= 6 AND score < 7 THEN 1 END)::int as c3,
        COUNT(CASE WHEN score >= 7 AND score < 8 THEN 1 END)::int as c4,
        COUNT(CASE WHEN score >= 8 THEN 1 END)::int as c5
      FROM "Attempt"
      WHERE score IS NOT NULL;
    `
  }
  const row = (result && result[0]) || {}
  // Nhãn hiển thị theo đúng thang IELTS (nhảy 0.5, không có mốc .9) — điều kiện
  // gom nhóm SQL ở trên GIỮ NGUYÊN (4.0 ≤ x < 5.0 vẫn đúng vì chỉ chứa 4.0 và 4.5).
  return [
    { range: '<4.0',     count: Number(row.c0 || 0) },
    { range: '4.0–4.5',  count: Number(row.c1 || 0) },
    { range: '5.0–5.5',  count: Number(row.c2 || 0) },
    { range: '6.0–6.5',  count: Number(row.c3 || 0) },
    { range: '7.0–7.5',  count: Number(row.c4 || 0) },
    { range: '8.0–9.0',  count: Number(row.c5 || 0) },
  ]
}

// Tính số lượng đăng ký theo ngày (hoặc theo tháng khi period='all') bằng GROUP BY tại DB
async function getRegistrationsByDay(since, daysCount, now = new Date()) {
  if (!since) {
    const rows = await prisma.$queryRaw`
      SELECT TO_CHAR("createdAt", 'YYYY-MM') as date, COUNT(*)::int as count
      FROM "User"
      GROUP BY TO_CHAR("createdAt", 'YYYY-MM')
      ORDER BY date ASC
    `
    return (rows || []).map(r => ({ date: r.date, count: Number(r.count) }))
  }

  const rows = await prisma.$queryRaw`
    SELECT TO_CHAR("createdAt", 'YYYY-MM-DD') as date, COUNT(*)::int as count
    FROM "User"
    WHERE "createdAt" >= ${since}
    GROUP BY TO_CHAR("createdAt", 'YYYY-MM-DD')
  `
  const countsByDate = Object.fromEntries((rows || []).map(r => [r.date, Number(r.count)]))

  const dayMap = {}
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = new Date(now)
    d.setDate(d.getDate() - i)
    const key = d.toISOString().slice(0, 10)
    dayMap[key] = countsByDate[key] || 0
  }
  return Object.entries(dayMap).map(([date, count]) => ({ date, count }))
}

// Tính số lượt thi theo ngày (hoặc theo tháng khi period='all') bằng GROUP BY tại DB
async function getAttemptsByDay(since, daysCount, now = new Date()) {
  if (!since) {
    const rows = await prisma.$queryRaw`
      SELECT TO_CHAR("createdAt", 'YYYY-MM') as date, COUNT(*)::int as count
      FROM "Attempt"
      GROUP BY TO_CHAR("createdAt", 'YYYY-MM')
      ORDER BY date ASC
    `
    return (rows || []).map(r => ({ date: r.date, count: Number(r.count) }))
  }

  const rows = await prisma.$queryRaw`
    SELECT TO_CHAR("createdAt", 'YYYY-MM-DD') as date, COUNT(*)::int as count
    FROM "Attempt"
    WHERE "createdAt" >= ${since}
    GROUP BY TO_CHAR("createdAt", 'YYYY-MM-DD')
  `
  const countsByDate = Object.fromEntries((rows || []).map(r => [r.date, Number(r.count)]))

  const dayMap = {}
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = new Date(now)
    d.setDate(d.getDate() - i)
    const key = d.toISOString().slice(0, 10)
    dayMap[key] = countsByDate[key] || 0
  }
  return Object.entries(dayMap).map(([date, count]) => ({ date, count }))
}

// Biến thể của getAttemptsByDay cho khoảng tùy chỉnh (Analytics custom range):
// since..until có thể là bất kỳ khoảng nào trong quá khứ, không neo vào "hôm
// nay" như getAttemptsByDay (vốn luôn đếm ngược daysCount ngày từ `now`) —
// nên cần đếm xuôi từ since đến until, độ dài khoảng bao nhiêu ngày cũng được
// (kể cả 1 ngày hoặc dài hơn 30 ngày).
async function getAttemptsByDayInRange(since, until) {
  const rows = await prisma.$queryRaw`
    SELECT TO_CHAR("createdAt", 'YYYY-MM-DD') as date, COUNT(*)::int as count
    FROM "Attempt"
    WHERE "createdAt" >= ${since} AND "createdAt" <= ${until}
    GROUP BY TO_CHAR("createdAt", 'YYYY-MM-DD')
  `
  const countsByDate = Object.fromEntries((rows || []).map(r => [r.date, Number(r.count)]))

  const dayMap = {}
  const cursor = new Date(since)
  while (cursor <= until) {
    const key = cursor.toISOString().slice(0, 10)
    dayMap[key] = countsByDate[key] || 0
    cursor.setDate(cursor.getDate() + 1)
  }
  return Object.entries(dayMap).map(([date, count]) => ({ date, count }))
}

// ─── DASHBOARD FETCHER ───────────────────────────────────────────────────────
async function fetchDashboardOverviewData() {
  const now = new Date()
  // Ngày lịch Việt Nam (UTC+7), neo tường minh — xem lib/vnDate.js + CLAUDE.md
  // mục "Quy ước timezone". thirtyDaysAgo là duration lookback (không phải
  // ranh giới ngày lịch) nên giữ nguyên cách tính cũ.
  const startOfToday = vnStartOfToday()
  const startOfThisMonth = vnStartOfMonth(now)
  const startOfLastMonth = vnStartOfMonth(now, 1)
  const thirtyDaysAgo = new Date(now)
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29)

  const [
    totalUsers, usersThisMonth, usersLastMonth,
    attemptsToday, avgBandRaw, totalExams,
    registrationsByDay,
    [latestExams, latestAttempts],
    aiAttemptsToday,
    attemptsByDay,
    bandDistribution,
    skillDist,
    recent,
  ] = await Promise.all([
    prisma.user.count({ where: { role: 'user', deletedAt: null } }),
    prisma.user.count({ where: { role: 'user', deletedAt: null, createdAt: { gte: startOfThisMonth } } }),
    prisma.user.count({ where: { role: 'user', deletedAt: null, createdAt: { gte: startOfLastMonth, lt: startOfThisMonth } } }),
    prisma.attempt.count({ where: { finishedAt: { gte: startOfToday } } }),
    prisma.attempt.aggregate({ where: { score: { not: null } }, _avg: { score: true } }),
    prisma.exam.count(),
    getRegistrationsByDay(thirtyDaysAgo, 30, now),
    Promise.all([
      prisma.exam.findMany({ take: 3, orderBy: { createdAt: 'desc' }, select: { title: true, createdAt: true } }),
      prisma.attempt.findMany({ take: 2, orderBy: { createdAt: 'desc' }, include: { user: { select: { name: true, deletedAt: true } } } }),
    ]),
    prisma.attempt.count({ where: { finishedAt: { gte: startOfToday }, exam: { skill: { in: ['writing', 'speaking'] } } } }),
    getAttemptsByDay(thirtyDaysAgo, 30, now),
    getBandDistribution(),
    prisma.attempt.groupBy({ by: ['examId'], _count: { id: true } }),
    prisma.attempt.findMany({
      take: 10,
      orderBy: { createdAt: 'desc' },
      where: { finishedAt: { not: null } },
      include: {
        user: { select: { id: true, name: true, email: true, deletedAt: true } },
        exam: { select: { id: true, title: true, skill: true, bookNumber: true, testNumber: true, series: { select: { name: true } } } },
      },
    }),
  ])

  const examIds = skillDist.map(s => s.examId)
  const examSkillMap = await prisma.exam.findMany({
    where: { id: { in: examIds } },
    select: { id: true, skill: true },
  })

  // Build systemLogs
  const systemLogs = [
    ...latestExams.map(e => ({
      time: e.createdAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      user: 'Hệ thống',
      action: `Đã thêm đề mới: ${e.title}`,
      status: 'Hoàn tất',
    })),
    ...latestAttempts.map(a => ({
      time: a.createdAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      user: a.user ? `${a.user.name}${a.user.deletedAt ? ' (đã xóa)' : ''}` : 'Ẩn danh',
      action: `Hoàn thành bài thi ${a.examId}`,
      status: 'Thành công',
    })),
  ].sort((a, b) => b.time.localeCompare(a.time)).slice(0, 5)

  // Build systemHealth
  const freeMem = os.freemem()
  const totalMem = os.totalmem()
  const memUsage = Math.round(((totalMem - freeMem) / totalMem) * 100)
  const aiLimitUsage = Math.min(100, Math.round((aiAttemptsToday / 500) * 100))
  const systemHealth = { serverMemory: memUsage, aiLimit: aiLimitUsage }

  // Build skillDistribution
  const skillLookup = Object.fromEntries(examSkillMap.map(e => [e.id, e.skill]))
  const skillCount = { reading: 0, listening: 0, writing: 0, speaking: 0 }
  skillDist.forEach(({ examId, _count }) => {
    const s = skillLookup[examId]
    if (s && s in skillCount) skillCount[s] += _count.id
  })
  const skillDistribution = Object.entries(skillCount).map(([skill, count]) => ({ skill, count }))

  return {
    stats: {
      totalUsers, usersThisMonth, usersLastMonth,
      attemptsToday,
      avgBand: roundBand(avgBandRaw._avg.score) || 0,
      totalExams,
    },
    registrationsByDay,
    systemLogs,
    systemHealth,
    attemptsByDay,
    bandDistribution,
    skillDistribution,
    recentAttempts: recent,
  }
}

// ─── DASHBOARD ROUTE ─────────────────────────────────────────────────────────
router.get('/dashboard', authMiddleware, teacherOrAdmin, async (req, res) => {
  try {
    const cacheKey = 'dashboard_overview'
    const result = await getOrRevalidate(cacheKey, fetchDashboardOverviewData)
    res.json(result)
  } catch (error) {
    if (process.env.NODE_ENV !== 'production') console.error('[Dashboard Error]', error)
    sendServerError(res, error, 'Lỗi server')
  }
})

// ─── ATTEMPTS ────────────────────────────────────────────────────────────────
router.get('/attempts', authMiddleware, teacherOnly, validate(attemptsQuerySchema, 'query'), async (req, res) => {
  try {
    // req.validatedQuery — dữ liệu đã được validate + coerce bởi attemptsQuerySchema
    // (Express 5 không cho gán đè req.query, xem middleware/validate.js)
    const { search, skill, dateFrom, dateTo, seriesId, scoreMin, scoreMax, sortBy, sortOrder, page, limit } = req.validatedQuery
    const skip = (page - 1) * limit

    const where = { finishedAt: { not: null } }

    if (scoreMin !== undefined) {
      where.score = { ...where.score, gte: Math.round(scoreMin * 2) / 2 }
    }
    if (scoreMax !== undefined) {
      where.score = { ...where.score, lte: Math.round(scoreMax * 2) / 2 }
    }

    if (skill || seriesId) {
      where.exam = {}
      if (skill) where.exam.skill = skill
      if (seriesId) where.exam.seriesId = seriesId
    }

    if (search) {
      where.user = {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } }
        ]
      }
    }

    if (dateFrom || dateTo) {
      where.createdAt = {}
      // Ngày lịch Việt Nam, neo tường minh — xem lib/vnDate.js. dateFrom/dateTo
      // là chuỗi 'YYYY-MM-DD' thô từ <input type="date">, không phải instant.
      if (dateFrom) where.createdAt.gte = vnStartOfDay(dateFrom)
      if (dateTo) where.createdAt.lte = vnEndOfDay(dateTo)
    }

    const orderBy = sortBy === 'score'
      ? { score: { sort: sortOrder === 'asc' ? 'asc' : 'desc', nulls: 'last' } }
      : { createdAt: 'desc' }

    const [rawAttempts, total] = await Promise.all([
      prisma.attempt.findMany({
        where,
        skip, take: limit,
        orderBy,
        include: {
          user: { select: { id: true, name: true, email: true, deletedAt: true } },
          exam: { select: { id: true, title: true, skill: true, bookNumber: true, testNumber: true, series: { select: { name: true } } } }
        }
      }),
      prisma.attempt.count({ where })
    ])

    const attempts = rawAttempts.map(a => (
      a.exam
        ? { ...a, exam: { ...a.exam, seriesName: a.exam.series?.name ?? null, displayTitle: formatExamDisplayTitle(a.exam) } }
        : a
    ))

    res.json({ attempts, total, page, pages: Math.ceil(total / limit) })
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

// ─── ATTEMPTS EXPORT (theo các lượt thi đã tick chọn ở frontend) ──────────────
const EXPORT_MAX_IDS = 1000

router.post('/attempts/export', authMiddleware, teacherOnly, async (req, res) => {
  try {
    const rawIds = Array.isArray(req.body?.attemptIds) ? req.body.attemptIds : []
    const attemptIds = [...new Set(
      rawIds
        .map(v => Number(v))
        .filter(n => Number.isInteger(n) && n > 0)
    )]

    if (attemptIds.length === 0) {
      return res.status(400).json({ message: 'Vui lòng chọn ít nhất 1 lượt thi để xuất dữ liệu' })
    }
    if (attemptIds.length > EXPORT_MAX_IDS) {
      return res.status(400).json({ message: `Chỉ được xuất tối đa ${EXPORT_MAX_IDS} lượt thi mỗi lần. Vui lòng bỏ bớt lựa chọn.` })
    }

    const where = { finishedAt: { not: null }, id: { in: attemptIds } }

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="attempts-selected-${attemptIds.length}.xlsx"`)

    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: true,
      useSharedStrings: false
    })

    const worksheet = workbook.addWorksheet('Lịch sử thi')

    worksheet.columns = [
      { header: 'Người dùng', key: 'userName', width: 25 },
      { header: 'Email', key: 'userEmail', width: 30 },
      { header: 'Kỹ năng', key: 'skill', width: 15 },
      { header: 'Đề thi', key: 'examTitle', width: 35 },
      { header: 'Band', key: 'score', width: 10 },
      { header: 'Ngày thi', key: 'createdAt', width: 15 }
    ]

    const SKILL_LABEL = {
      reading: 'Reading',
      listening: 'Listening',
      writing: 'Writing',
      speaking: 'Speaking'
    }

    const BATCH_SIZE = 500
    let skip = 0
    let hasMore = true

    while (hasMore) {
      const batch = await prisma.attempt.findMany({
        where,
        skip,
        take: BATCH_SIZE,
        orderBy: { createdAt: 'desc' },
        include: {
          user: { select: { id: true, name: true, email: true, deletedAt: true } },
          exam: { select: { id: true, title: true, skill: true, bookNumber: true, testNumber: true, series: { select: { name: true } } } }
        }
      })

      for (const a of batch) {
        const row = worksheet.addRow([
          a.user ? `${a.user.name}${a.user.deletedAt ? ' (đã xóa)' : ''}` : '',
          a.user?.email || '',
          SKILL_LABEL[a.exam?.skill] || a.exam?.skill || '',
          formatExamDisplayTitle(a.exam) || '',
          a.score != null ? Number(a.score.toFixed(1)) : '',
          a.createdAt ? new Date(a.createdAt).toLocaleDateString('vi-VN') : ''
        ])
        row.commit()
      }

      if (batch.length < BATCH_SIZE) {
        hasMore = false
      } else {
        skip += BATCH_SIZE
      }
    }

    worksheet.commit()
    await workbook.commit()
  } catch (error) {
    if (!res.headersSent) {
      console.error('[Export Pre-Stream Error]', error)
      return sendServerError(res, error, 'Lỗi server khi xuất dữ liệu')
    } else {
      console.error(`[Export Mid-Stream Error] Lỗi xảy ra tại batch:`, error)
      try {
        if (typeof res.destroy === 'function') res.destroy(error)
        else res.end()
      } catch {
        res.end()
      }
    }
  }
})

// ─── ANALYTICS FETCHER ───────────────────────────────────────────────────────
// Hai chế độ, loại trừ nhau:
// - preset ('today'|'week'|'month'|'all'): since tính ngược từ hôm nay, không
//   có upper bound (until=null, ngầm định "đến hiện tại"). 'today' dùng mốc
//   đầu ngày theo NGÀY LỊCH VIỆT NAM (lib/vnDate.js), neo tường minh UTC+7 —
//   xem CLAUDE.md mục "Quy ước timezone".
// - custom (from+to cùng có mặt): since/until là 00:00 và 23:59:59.999 giờ VN
//   của ngày `from`/`to` — bounded cả hai đầu, không neo vào "hôm nay".
// LƯU Ý (pre-existing, ngoài phạm vi lần sửa này): getAttemptsByDay/
// getAttemptsByDayInRange bên dưới vẫn gắn nhãn ngày cho biểu đồ theo
// toISOString() UTC (khớp session TZ=UTC của Postgres qua TO_CHAR) — since/
// until nay neo giờ VN nên gần rìa khoảng, nhãn ngày trên biểu đồ attemptsByDay
// có thể lệch so với tổng totalAttempts đã tính đúng theo giờ VN. Chưa sửa ở
// đây vì không thuộc 1 trong 6 vị trí được yêu cầu sửa lần này.
async function fetchAnalyticsData({ period = 'today', from, to } = {}) {
  const isCustom = Boolean(from && to)

  let isAll, days, since, until
  if (isCustom) {
    isAll = false
    days = null
    since = vnStartOfDay(from)
    until = vnEndOfDay(to)
    if (since > until) { const t = since; since = until; until = t } // defensive swap — from/to đã đảo ngược
  } else if (period === 'today') {
    isAll = false
    days = 1
    since = vnStartOfToday()
    until = null
  } else {
    isAll = period === 'all'
    days = period === 'week' ? 7 : 30
    since = isAll ? null : (() => { const d = new Date(); d.setDate(d.getDate() - days); return d })()
    until = null
  }

  // dateWhere: empty object khi không có since (period=all), gte-only cho preset,
  // gte+lte cho custom range
  const dateWhere = since
    ? (until ? { createdAt: { gte: since, lte: until } } : { createdAt: { gte: since } })
    : {}

  const [
    totalAttempts, totalUsers, totalUsersAll, avgBandRaw, skillCountBySkill, skillAvgBySkill, topUsers,
    attemptsByDay,
    bandDistribution,
  ] = await Promise.all([
    prisma.attempt.count({ where: { finishedAt: { not: null }, ...dateWhere } }),
    prisma.user.count({ where: { role: 'user', deletedAt: null, ...dateWhere } }),
    prisma.user.count({ where: { role: 'user', deletedAt: null } }), // total across all time — not period-filtered
    prisma.attempt.aggregate({ where: { score: { not: null }, ...dateWhere }, _avg: { score: true } }),
    prisma.attempt.groupBy({
      by: ['examId'],
      where: { finishedAt: { not: null }, ...dateWhere },
      _count: { id: true },
    }),
    prisma.attempt.groupBy({
      by: ['examId'],
      where: { finishedAt: { not: null }, ...dateWhere, score: { not: null } },
      _avg: { score: true },
    }),
    prisma.attempt.groupBy({
      by: ['userId'],
      where: { score: { not: null }, ...dateWhere },
      _avg: { score: true },
      _count: { id: true },
      orderBy: { _avg: { score: 'desc' } },
      take: 10
    }),
    isCustom ? getAttemptsByDayInRange(since, until) : getAttemptsByDay(since, isAll ? null : days),
    getBandDistribution(since, until),
  ])

  const allAnalyticsExamIds = [...new Set([...skillCountBySkill.map(r => r.examId), ...skillAvgBySkill.map(r => r.examId)])]
  const analyticsExamSkillMap = await prisma.exam.findMany({
    where: { id: { in: allAnalyticsExamIds } },
    select: { id: true, skill: true },
  })
  const analyticsSkillLookup = Object.fromEntries(analyticsExamSkillMap.map(e => [e.id, e.skill]))

  const bySkill = { reading: { count: 0, totalScore: 0, scoreCount: 0 }, listening: { count: 0, totalScore: 0, scoreCount: 0 }, writing: { count: 0, totalScore: 0, scoreCount: 0 }, speaking: { count: 0, totalScore: 0, scoreCount: 0 } }
  skillCountBySkill.forEach(r => {
    const s = analyticsSkillLookup[r.examId]
    if (s && s in bySkill) bySkill[s].count += r._count.id
  })
  skillAvgBySkill.forEach(r => {
    const s = analyticsSkillLookup[r.examId]
    if (s && s in bySkill && r._avg.score != null) {
      bySkill[s].totalScore += r._avg.score
      bySkill[s].scoreCount++
    }
  })
  const skillBreakdown = Object.entries(bySkill).map(([skill, { count, totalScore, scoreCount }]) => ({
    skill, count,
    avgScore: scoreCount > 0 ? roundBand(totalScore / scoreCount) : null
  }))

  const topUserIds = topUsers.map(u => u.userId)
  const topUserInfo = await prisma.user.findMany({
    where: { id: { in: topUserIds } },
    select: { id: true, name: true, email: true, deletedAt: true }
  })
  const userMap = Object.fromEntries(topUserInfo.map(u => [u.id, u]))
  const topUsersResult = topUsers.map(u => ({
    ...userMap[u.userId],
    avgScore: roundBand(u._avg.score),
    attemptCount: u._count.id
  }))

  return {
    overview: { totalAttempts, totalUsers, totalUsersAll, avgBand: roundBand(avgBandRaw._avg.score) },
    skillBreakdown,
    topUsers: topUsersResult,
    attemptsByDay,
    bandDistribution,
  }
}

// ─── ANALYTICS ROUTE ─────────────────────────────────────────────────────────
router.get('/analytics', authMiddleware, teacherOnly, validate(analyticsQuerySchema, 'query'), async (req, res) => {
  try {
    // req.validatedQuery — xem middleware/validate.js (Express 5: req.query getter-only)
    const { period, from, to } = req.validatedQuery
    const isCustom = Boolean(from && to)
    const cacheKey = isCustom ? `analytics_custom_${from}_${to}` : `analytics_${period}`
    const result = await getOrRevalidate(cacheKey, () => fetchAnalyticsData(isCustom ? { from, to } : { period }))
    res.json(result)
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

module.exports = router
