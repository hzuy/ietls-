const express = require('express')
const authMiddleware = require('../middleware/auth')
const { learnerOnly } = require('../lib/roles')
const validate = require('../middleware/validate')
const { objectiveSubmitLimiter } = require('../middleware/rateLimiter')
const { readingSubmitSchema, resultDetailQuerySchema } = require('../validators/submissionValidator')
const { AnswerValidationError, scoreMultiChoice, choices, splitChoiceAnswer } = require('../lib/multiChoice')
const { isAnswerMatch } = require('../lib/answerMatcher')
const { getReadingBand } = require('../lib/scoreUtils')
const { sameSubmissionAnswers } = require('../lib/submissionIdentity')
const { getOrSet, TTL_EXAM_DETAIL } = require('../utils/cache')
const { sendServerError } = require('../lib/httpErrors')
const { formatExamDisplayTitle, withExamDisplayTitle } = require('../lib/examDisplayTitle')

const router = express.Router()
const prisma = require('../lib/prisma')
const { filterLearnerExplanation } = require('../services/explanationGeneratorService')

// Danh sách đề Reading
router.get('/exams', authMiddleware, async (req, res) => {
  try {
    const exams = await prisma.exam.findMany({
      where: { skill: 'reading', deletedAt: null },
      take: 100,
      select: {
        id: true, title: true, createdAt: true, coverImageUrl: true,
        passages: {
          select: {
            questions: { where: { groupId: null }, select: { id: true } },
            questionGroups: {
              select: {
                qNumberStart: true, qNumberEnd: true,
                questions: { select: { number: true } }
              }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    })
    const result = exams.map(e => ({
      ...e,
      _count: {
        questions: e.passages.reduce((sum, p) => {
          const fromGroups = p.questionGroups.reduce((gs, g) => gs + (g.qNumberEnd - g.qNumberStart + 1), 0)
          return sum + p.questions.length + fromGroups
        }, 0)
      },
      passages: undefined
    }))
    res.json(result)
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

// Chi tiết 1 đề
// ?withAnswers=true chỉ dành cho admin/teacher preview — trả về correctAnswer
// Mặc định: KHÔNG trả correctAnswer (bảo mật — tránh lộ đáp án qua DevTools)
router.get('/exams/:id', authMiddleware, async (req, res) => {
  try {
    const withAnswers = req.query.withAnswers === 'true'
    // Chỉ staff mới được dùng withAnswers
    if (withAnswers) {
      const role = req.user?.role
      if (role !== 'admin' && role !== 'teacher') {
        return res.status(403).json({ message: 'Không có quyền xem đáp án' })
      }
    }

    // Select fields — loại correctAnswer khi không phải preview mode
    const questionSelect = withAnswers
      ? undefined // include all fields
      : {
          id: true, passageId: true, listeningSectionId: true, groupId: true,
          number: true, type: true, questionText: true, options: true, imageUrl: true
          // correctAnswer intentionally excluded
        }

    const cacheKey = `exam:reading:${req.params.id}${withAnswers ? ':preview' : ''}`
    const exam = await getOrSet(cacheKey, async () => {
      // findFirst (không phải findUnique) để lọc được deletedAt: đề đã xóa mềm
      // không được trả cho học sinh nữa, dù ID còn nguyên trong DB.
      return prisma.exam.findFirst({
        where: { id: parseInt(req.params.id), deletedAt: null },
        include: {
          series: { select: { name: true } },
          passages: {
            orderBy: { number: 'asc' },
            include: {
              questions: {
                where: { groupId: null },
                orderBy: { number: 'asc' },
                ...(questionSelect ? { select: questionSelect } : {})
              },
              questionGroups: {
                orderBy: [
                  { qNumberStart: 'asc' },
                  { sortOrder: 'asc' }
                ],
                include: {
                  questions: {
                    orderBy: { number: 'asc' },
                    ...(questionSelect ? { select: questionSelect } : {})
                  },
                  noteSections: { orderBy: { sortOrder: 'asc' }, include: { lines: { orderBy: { sortOrder: 'asc' } } } },
                  matchingOptions: { orderBy: { sortOrder: 'asc' } }
                }
              }
            }
          }
        }
      })
    }, TTL_EXAM_DETAIL)

    if (!exam) return res.status(404).json({ message: 'Không tìm thấy đề' })
    res.json(withExamDisplayTitle(exam, 'reading'))
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

// Nộp bài
router.post('/exams/:id/submit', authMiddleware, learnerOnly, objectiveSubmitLimiter, validate(readingSubmitSchema), async (req, res) => {
  try {
    const { answers, submissionKey } = req.body // { questionId: userAnswer } + optional idempotency key
    const examId = parseInt(req.params.id)

    const passages = await prisma.passage.findMany({
      where: { examId },
      include: {
        questions: { where: { groupId: null } },
        questionGroups: { include: { questions: true } }
      }
    })

    let correct = 0
    let totalSlots = 0
    const result = []

    for (const p of passages) {
      for (const q of p.questions) {
        totalSlots++
        const isCorrect = isAnswerMatch(answers[q.id] || '', q.correctAnswer)
        if (isCorrect) correct++
        result.push({ questionId: q.id, questionType: q.type, questionText: q.questionText, userAnswer: answers[q.id] || '', correctAnswer: q.correctAnswer, isCorrect })
      }
      for (const g of p.questionGroups) {
        totalSlots += g.qNumberEnd - g.qNumberStart + 1
        const maxC = g.maxChoices || 2
        const activeQs = ['mcq_multi', 'list_selection'].includes(g.type)
          ? g.questions
          : g.questions.filter(q => q.number >= g.qNumberStart && q.number <= g.qNumberEnd)
        for (const q of activeQs) {
          const userAnswerStr = answers[q.id] || ''
          let isGroupCorrect = false
          
          if (['mcq_multi', 'list_selection'].includes(g.type)) {
            const scored = scoreMultiChoice(userAnswerStr, q.correctAnswer, maxC, q.options)
            correct += scored.correct
            isGroupCorrect = scored.correct === maxC
            result.push({ questionId: q.id, questionType: g.type, questionText: q.questionText, userAnswer: userAnswerStr, correctAnswer: q.correctAnswer, isCorrect: isGroupCorrect })
          } else {
            const isCorrect = isAnswerMatch(userAnswerStr, q.correctAnswer)
            if (isCorrect) correct++
            result.push({ questionId: q.id, questionType: g.type, questionText: q.questionText, userAnswer: userAnswerStr, correctAnswer: q.correctAnswer, isCorrect })
          }
        }
      }
    }

    if (correct > totalSlots) throw new Error('Invalid objective exam slot configuration')

    const band = getReadingBand(correct)

    const findExisting = () => prisma.attempt.findUnique({
      where: { userId_examId_submissionKey: { userId: req.user.userId, examId, submissionKey } }
    })

    // TC-042: retry sau khi server đã persist nhưng ACK bị mất phải trả về
    // đúng Attempt cũ, không tạo lượt mới và không bị max-attempts chặn oan.
    if (submissionKey) {
      const existing = await findExisting()
      if (existing) {
        if (!sameSubmissionAnswers(existing.answers, answers)) return res.status(409).json({ message: 'Mã nộp bài đã được dùng với đáp án khác.' })
        return res.json({
          score: existing.score ?? band,
          correct: existing.correctCount ?? correct,
          total: existing.totalCount ?? totalSlots,
          result,
          attemptId: existing.id,
          idempotent: true,
        })
      }
    }

    // BUG-26: Enforce max_attempts_per_exam setting (chỉ cho lượt nộp MỚI)
    const maxSetting = await prisma.setting.findUnique({ where: { key: 'max_attempts_per_exam' } })
    const maxAttempts = maxSetting ? parseInt(maxSetting.value) : 0
    if (maxAttempts > 0) {
      const prevCount = await prisma.attempt.count({ where: { userId: req.user.userId, examId } })
      if (prevCount >= maxAttempts) {
        return res.status(429).json({ message: `Bạn đã đạt giới hạn ${maxAttempts} lượt thi cho đề này.` })
      }
    }

    let attempt
    try {
      attempt = await prisma.$transaction(async (tx) => {
        const a = await tx.attempt.create({
          data: {
            userId: req.user.userId,
            examId,
            submissionKey: submissionKey || null,
            score: band,
            correctCount: correct,
            totalCount: totalSlots,
            answers: JSON.stringify(answers),
            finishedAt: new Date()
          }
        })
        if (result.length > 0) {
          await tx.questionAnswer.createMany({
            data: result.map(r => ({
              attemptId: a.id,
              questionId: r.questionId,
              userAnswer: r.userAnswer,
              isCorrect: r.isCorrect,
            }))
          })
        }
        return a
      })
    } catch (err) {
      // Hai request đồng thời cùng submissionKey: một request thắng unique
      // constraint, request còn lại đọc bản ghi đã thắng.
      if (err?.code === 'P2002' && submissionKey) {
        const existing = await findExisting()
        if (existing) {
          if (!sameSubmissionAnswers(existing.answers, answers)) return res.status(409).json({ message: 'Mã nộp bài đã được dùng với đáp án khác.' })
          return res.json({
            score: existing.score ?? band,
            correct: existing.correctCount ?? correct,
            total: existing.totalCount ?? totalSlots,
            result,
            attemptId: existing.id,
            idempotent: true,
          })
        }
      }
      throw err
    }

    // Ghi AnswerLog chi tiết cho mục đích phân tích AI (Lớp 1)
    // Bọc try-catch không chắn luồng nộp bài chính nếu bảng AnswerLog chưa được migrate trên DB thực tế
    if (result.length > 0) {
      try {
        await prisma.answerLog.createMany({
          data: result.map(r => ({
            userId: req.user.userId,
            attemptId: attempt.id,
            questionId: r.questionId,
            skillType: 'reading',
            questionType: r.questionType || 'unknown',
            isCorrect: Boolean(r.isCorrect),
            userAnswer: String(r.userAnswer ?? ''),
            correctAnswer: String(r.correctAnswer ?? ''),
          }))
        })
      } catch (logErr) {
        if (process.env.NODE_ENV !== 'production') {
          console.error('[AnswerLog Error Non-Fatal]', logErr.message)
        }
      }
    }

    res.json({ score: band, correct, total: totalSlots, result, attemptId: attempt.id })
  } catch (error) {
    if (error instanceof AnswerValidationError) return res.status(400).json({ message: error.message })
    sendServerError(res, error, 'Lỗi server')
  }
})

// GET /reading/exams/:id/result-detail — Detailed answer key for result page
// ?attemptId= (tùy chọn) — xem lại một lượt cụ thể thay vì mặc định lượt mới nhất.
// Luôn kiểm tra lượt đó thuộc về chính user đang đăng nhập VÀ đúng đề :id, nếu
// không sẽ không tìm thấy (404) — không phân biệt "không tồn tại" hay "không phải của bạn".
router.get('/exams/:id/result-detail', authMiddleware, learnerOnly, validate(resultDetailQuerySchema, 'query'), async (req, res) => {
  try {
    const userId = req.user.userId
    const examId = parseInt(req.params.id)
    const { attemptId } = req.validatedQuery

    function parseOptions(options) {
      if (!options) return null
      if (Array.isArray(options)) return options
      if (typeof options === 'string') {
        try {
          const parsed = JSON.parse(options)
          return Array.isArray(parsed) ? parsed : null
        } catch {
          return null
        }
      }
      return null
    }

    function resolveSingleAnswerToLetter(text, optionsList) {
      if (!text || !optionsList || !optionsList.length) return text
      const trimmed = String(text).trim()
      if (!trimmed) return text
      if (/^[A-Z]$/i.test(trimmed)) return trimmed.toUpperCase()

      const normalize = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')
      const target = normalize(trimmed)
      const idx = optionsList.findIndex(opt => normalize(opt) === target)
      if (idx !== -1) {
        return String.fromCharCode(65 + idx)
      }
      return text
    }

    function resolveAnswerToLetter(text, options) {
      if (!text) return text
      const optionsList = parseOptions(options)
      if (!optionsList || optionsList.length === 0) return text
      const str = String(text).trim()
      if (str.includes(',')) {
        return splitChoiceAnswer(str, optionsList).map(p => resolveSingleAnswerToLetter(p, optionsList)).join(', ')
      }
      return resolveSingleAnswerToLetter(str, optionsList)
    }

    // Fetch exam (with fallback if explanation column is absent) + attempt in parallel
    const fetchReadingExam = (withExplanation = true) => {
      const qSelect = {
        id: true, number: true, type: true, questionText: true, correctAnswer: true, options: true,
        ...(withExplanation ? { explanation: true } : {})
      }
      return prisma.exam.findUnique({
        where: { id: examId },
        select: {
          title: true, seriesId: true, bookNumber: true, testNumber: true,
          series: { select: { name: true } },
          passages: {
            orderBy: { number: 'asc' },
            select: {
              id: true, number: true, title: true, subtitle: true, body: true, letteredParagraphs: true,
              questions: {
                where: { groupId: null },
                orderBy: { number: 'asc' },
                select: qSelect
              },
              questionGroups: {
                orderBy: [
                  { qNumberStart: 'asc' },
                  { sortOrder: 'asc' }
                ],
                select: {
                  id: true, type: true, qNumberStart: true, qNumberEnd: true, maxChoices: true,
                  matchingOptions: { orderBy: { sortOrder: 'asc' }, select: { optionLetter: true, optionText: true } },
                  questions: {
                    orderBy: { number: 'asc' },
                    select: qSelect
                  }
                }
              }
            }
          }
        }
      })
    }

    const examPromise = fetchReadingExam(true).catch(err => {
      if (err.code === 'P2022') {
        return fetchReadingExam(false)
      }
      throw err
    })

    const [exam, attempt] = await Promise.all([
      examPromise,
      prisma.attempt.findFirst({
        where: attemptId ? { id: attemptId, userId, examId } : { userId, examId },
        orderBy: { finishedAt: 'desc' },
        select: {
          id: true, score: true,
          questionAnswers: {
            select: { questionId: true, userAnswer: true, isCorrect: true }
          }
        }
      })
    ])

    if (!exam) return res.status(404).json({ message: 'Không tìm thấy đề thi' })
    if (!attempt) return res.status(404).json({ message: 'Chưa có lần làm bài nào' })

    const answerMap = {}
    for (const qa of attempt.questionAnswers) {
      answerMap[qa.questionId] = { userAnswer: qa.userAnswer, isCorrect: qa.isCorrect }
    }

    let correct = 0, wrong = 0, missed = 0, totalQuestions = 0
    const questionTypeStats = {}

    function trackType(typeName, status) {
      if (!questionTypeStats[typeName]) questionTypeStats[typeName] = { name: typeName, total: 0, correct: 0, wrong: 0, missed: 0 }
      questionTypeStats[typeName].total++
      questionTypeStats[typeName][status]++
    }

    function getTypeName(type) {
      const map = {
        fill_blank: 'Summary/Note Completion',
        short_answer: 'Short Answer',
        mcq: 'Multiple Choice',
        mcq_multi: 'Multiple Choice (Multiple)',
        matching: 'Matching',
        matching_features: 'Matching Features',
        matching_headings: 'Matching Headings',
        matching_paragraph: 'Matching Paragraph',
        matching_endings: 'Matching Sentence Endings',
        map_diagram: 'Map / Diagram',
        list_selection: 'List Selection',
        choose_title: 'Choose Title',
        true_false_ng: 'True/False/Not Given',
        yes_no_ng: 'Yes/No/Not Given',
        diagram_completion: 'Diagram Completion',
        table_completion: 'Table Completion',
      }
      return map[type] || type
    }

    const sections = exam.passages.map(passage => {
      const questions = []

      for (const q of passage.questions) {
        totalQuestions++
        const ans = answerMap[q.id]
        let status = 'missed'
        if (ans && String(ans.userAnswer || '').trim() !== '') {
          status = ans.isCorrect ? 'correct' : 'wrong'
        }
        if (status === 'correct') correct++
        else if (status === 'wrong') wrong++
        else missed++
        trackType(getTypeName(q.type), status)
        const rawUserAnswer = ans?.userAnswer || ''
        const rawCorrectAnswer = q.correctAnswer || ''
        const parsedOpts = parseOptions(q.options)
        const displayUserAnswer = resolveAnswerToLetter(rawUserAnswer, parsedOpts)
        const displayCorrectAnswer = resolveAnswerToLetter(rawCorrectAnswer, parsedOpts)

        questions.push({
          number: q.number, status,
          userAnswer: displayUserAnswer,
          correctAnswer: displayCorrectAnswer,
          rawUserAnswer,
          rawCorrectAnswer,
          options: parsedOpts,
          type: q.type,
          explanation: filterLearnerExplanation(q.explanation, q.type, q.options),
          grouped: false
        })
      }

      for (const g of passage.questionGroups) {
        const activeQs = ['mcq_multi', 'list_selection'].includes(g.type)
          ? g.questions
          : g.questions.filter(q => q.number >= g.qNumberStart && q.number <= g.qNumberEnd)

        for (const q of activeQs) {
          if (['mcq_multi', 'list_selection'].includes(g.type)) {
            const maxC = g.maxChoices || 2
            const numbers = Array.from({ length: maxC }, (_, i) => q.number + i)
            
            const userArr = choices(answerMap[q.id]?.userAnswer || '', q.options)
            const correctArr = splitChoiceAnswer(q.correctAnswer, q.options)
            
            const correctMatches = []
            const wrongMatches = []
            for (const ua of userArr) {
              const lower = ua.toLowerCase()
              const matchedCorrect = correctArr.find(c => c.toLowerCase() === lower)
              if (matchedCorrect) correctMatches.push(matchedCorrect)
              else wrongMatches.push(ua)
            }
            
            const statuses = []
            const rawUserAnswers = []
            const rawAnswers = []
            
            let ci = 0, wi = 0
            const usedCorrect = []
            
            for (let s = 0; s < maxC; s++) {
              totalQuestions++
              if (ci < correctMatches.length) {
                correct++
                trackType(getTypeName(g.type), 'correct')
                statuses.push('correct')
                rawUserAnswers.push(correctMatches[ci])
                rawAnswers.push(correctMatches[ci])
                usedCorrect.push(correctMatches[ci].toLowerCase())
                ci++
              } else if (wi < wrongMatches.length) {
                wrong++
                trackType(getTypeName(g.type), 'wrong')
                statuses.push('wrong')
                rawUserAnswers.push(wrongMatches[wi])
                const remainingCorrect = correctArr.find(c => !usedCorrect.includes(c.toLowerCase()))
                if (remainingCorrect) {
                  rawAnswers.push(remainingCorrect)
                  usedCorrect.push(remainingCorrect.toLowerCase())
                } else rawAnswers.push('?')
                wi++
              } else {
                missed++
                trackType(getTypeName(g.type), 'missed')
                statuses.push('missed')
                rawUserAnswers.push(null)
                const remainingCorrect = correctArr.find(c => !usedCorrect.includes(c.toLowerCase()))
                if (remainingCorrect) {
                  rawAnswers.push(remainingCorrect)
                  usedCorrect.push(remainingCorrect.toLowerCase())
                } else rawAnswers.push('?')
              }
            }
            
            const parsedOpts = parseOptions(q.options) || (g.matchingOptions?.length ? g.matchingOptions.map(option => `${option.optionLetter}. ${option.optionText}`) : null)
            const userAnswers = rawUserAnswers.map(a => a ? resolveAnswerToLetter(a, parsedOpts) : null)
            const answers = rawAnswers.map(a => a ? resolveAnswerToLetter(a, parsedOpts) : a)

            questions.push({
              grouped: true,
              numbers,
              answers,
              userAnswers,
              rawAnswers,
              rawUserAnswers,
              statuses,
              options: parsedOpts,
              type: g.type,
              explanation: filterLearnerExplanation(q.explanation, g.type || q.type, parsedOpts)
            })
          } else {
            // All other group types — flatten to individual questions
            totalQuestions++
            const ans = answerMap[q.id]
            let status = 'missed'
            if (ans && String(ans.userAnswer || '').trim() !== '') {
              status = ans.isCorrect ? 'correct' : 'wrong'
            }
            if (status === 'correct') correct++
            else if (status === 'wrong') wrong++
            else missed++
            trackType(getTypeName(g.type), status)

            const rawUserAnswer = ans?.userAnswer || ''
            const rawCorrectAnswer = q.correctAnswer || ''
            const parsedOpts = parseOptions(q.options) || (g.matchingOptions?.length ? g.matchingOptions.map(option => `${option.optionLetter}. ${option.optionText}`) : null)
            const displayUserAnswer = resolveAnswerToLetter(rawUserAnswer, parsedOpts)
            const displayCorrectAnswer = resolveAnswerToLetter(rawCorrectAnswer, parsedOpts)

            questions.push({
              number: q.number, status,
              userAnswer: displayUserAnswer,
              correctAnswer: displayCorrectAnswer,
              rawUserAnswer,
              rawCorrectAnswer,
              options: parsedOpts,
              type: g.type || q.type,
              explanation: filterLearnerExplanation(q.explanation, g.type || q.type, parsedOpts),
              grouped: false
            })
          }
        }
      }

      questions.sort((a, b) => {
        const aNum = a.grouped ? a.numbers[0] : a.number
        const bNum = b.grouped ? b.numbers[0] : b.number
        return aNum - bNum
      })

      const nums = questions.flatMap(q => q.grouped ? q.numbers : [q.number])
      return {
        id: passage.id,
        number: passage.number,
        title: passage.title,
        subtitle: passage.subtitle,
        body: passage.body,
        letteredParagraphs: passage.letteredParagraphs,
        from: Math.min(...nums),
        to: Math.max(...nums),
        questions
      }
    })

    res.json({
      bookName: exam.series?.name ?? exam.title,
      bookNumber: exam.bookNumber,
      testNumber: exam.testNumber,
      displayTitle: formatExamDisplayTitle(exam, 'reading'),
      skillType: 'reading',
      bandScore: attempt.score ?? 0,
      correct, wrong, missed, totalQuestions,
      questionTypes: Object.values(questionTypeStats),
      sections
    })
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

module.exports = router
