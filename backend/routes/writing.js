const express = require('express')
const { randomUUID } = require('node:crypto')
const authMiddleware = require('../middleware/auth')
const { learnerOnly } = require('../lib/roles')
const validate = require('../middleware/validate')
const { aiSubmitLimiter } = require('../middleware/rateLimiter')
const { writingSubmitSchema } = require('../validators/submissionValidator')
const { sanitizeCorrections } = require('../lib/inlineCorrections')
const { sendServerError } = require('../lib/httpErrors')
const { withExamDisplayTitle } = require('../lib/examDisplayTitle')
const { classifyAiError, toLearnerAiErrorMessage, logAiError } = require('../lib/aiErrors')
const { runBackground } = require('../lib/backgroundTask')

const router = express.Router()
const prisma = require('../lib/prisma')
const { requestGradingJson } = require('../lib/groqClient')
const { writingAttempts, pickAttempt } = require('../lib/attemptGroups')
const {
  buildWritingGradingPrompt,
  applyWritingGradingRules,
  preCheckEssay,
  resolveImageToDataUri,
  buildModelEssayPrompt,
  validateModelEssay,
  roundBand
} = require('../lib/writingGrading')

router.get('/exams', authMiddleware, async (req, res) => {
  try {
    const exams = await prisma.exam.findMany({
      where: { skill: 'writing', deletedAt: null },
      take: 100,
      select: { id: true, title: true, createdAt: true, coverImageUrl: true },
      orderBy: { createdAt: 'desc' }
    })
    res.json(exams)
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

router.get('/exams/:id', authMiddleware, async (req, res) => {
  try {
    const exam = await prisma.exam.findUnique({
      where: { id: parseInt(req.params.id) },
      include: {
        series: { select: { name: true } },
        writingTasks: { orderBy: { number: 'asc' } }
      }
    })
    if (!exam) return res.status(404).json({ message: 'Không tìm thấy đề' })
    res.json(withExamDisplayTitle(exam, 'writing'))
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

// Khôi phục kết quả đã chấm của CHÍNH user cho 1 đề Writing (Tầng 4).
// "Latest wins" theo taskId (pattern giống fulltest.js) — trả task đã có answer
// 'graded' (+ aiFeedback parse được), 'failed' (kèm answerId + error để client
// hiện banner lỗi + nút "Thử chấm lại"), hoặc 'pending'/'grading' (TC-048: client
// resume polling theo answerId thay vì im lặng coi như chưa từng nộp).
router.get('/exams/:id/my-results', authMiddleware, learnerOnly, async (req, res) => {
  try {
    const examId = parseInt(req.params.id)
    const userId = req.user.userId

    const tasks = await prisma.writingTask.findMany({
      where: { examId },
      select: { id: true }
    })
    const taskIds = tasks.map(t => t.id)
    if (taskIds.length === 0) return res.json([])

    // userId trong where clause ngay từ đầu — không thể chạm answer của user khác
    const answers = await prisma.writingAnswer.findMany({
      where: { userId, taskId: { in: taskIds } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, taskId: true, status: true, aiFeedback: true, wordCount: true, error: true, essayText: true, createdAt: true }
    })

    const latestByTask = pickAttempt(writingAttempts(answers), req.query.attemptId)?.items || {}

    const results = []
    for (const a of Object.values(latestByTask)) {
      if (a.status === 'graded' && a.aiFeedback) {
        let feedback
        try { feedback = JSON.parse(a.aiFeedback) } catch { continue }
        results.push({
          taskId: a.taskId,
          answerId: a.id,
          status: 'graded',
          overall: feedback.overall,
          criteria: feedback.criteria,
          corrections: Array.isArray(feedback.corrections) ? feedback.corrections : [],
          wordCount: a.wordCount,
          essayText: a.essayText,
          createdAt: a.createdAt,
          model_essay: feedback.model_essay || null,
          overall_summary: feedback.overall_summary || '',
          top_priorities: feedback.top_priorities || [],
          appliedCaps: feedback.appliedCaps || [],
          relevance: feedback.relevance || 'on_topic',
          relevance_reason: feedback.relevance_reason || ''
        })
      } else if (a.status === 'failed') {
        results.push({
          taskId: a.taskId,
          answerId: a.id,
          status: 'failed',
          error: toLearnerAiErrorMessage(a.error)
        })
      } else if (a.status === 'pending' || a.status === 'grading') {
        // TC-048: sau reload/restart người học vẫn thấy bài đang xử lý thay vì
        // coi như chưa từng nộp. Client resume polling theo answerId.
        results.push({
          taskId: a.taskId,
          answerId: a.id,
          status: a.status
        })
      }
    }

    res.json(results)
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

async function processWritingAI(answerId, taskPrompt, taskNumber, essay, imageUrl = null) {
  const gradingToken = randomUUID()
  const ownedJob = { id: answerId, status: 'grading', gradingToken }
  try {
    // TC-048: claim job nguyên tử. Nếu một process khác đã nhận (status đã
    // khác pending/failed) hoặc record đã graded thì không chấm lần hai.
    const claim = await prisma.writingAnswer.updateMany({
      where: { id: answerId, status: 'pending', gradingAttempts: { lt: 3 } },
      data: { status: 'grading', gradingStartedAt: new Date(), gradingToken, gradingAttempts: { increment: 1 }, error: null }
    })
    if (claim.count === 0) return

    const minWords = taskNumber === 1 ? 150 : 250
    const preCheck = preCheckEssay(essay, taskPrompt, minWords)
    const wordCount = preCheck.wordCount

    // MỤC 5: Kiểm tra gibberish trước khi gọi AI — trả 1.0 cho cả 4 tiêu chí, KHÔNG gọi AI
    if (preCheck.isGibberish) {
      const feedback = {
        relevance_reason: preCheck.reason,
        relevance: 'gibberish',
        criteria: {
          task_achievement: { score: 1.0, comment: `Bài viết không hợp lệ: ${preCheck.reason}.` },
          coherence_cohesion: { score: 1.0, comment: 'Không đủ dữ liệu đánh giá tính mạch lạc.' },
          lexical_resource: { score: 1.0, comment: 'Không đủ dữ liệu đánh giá vốn từ vựng.' },
          grammatical_range: { score: 1.0, comment: 'Không đủ dữ liệu đánh giá ngữ pháp.' },
        },
        overall: 1.0,
        corrections: [],
        offTopic: true,
      }

      await prisma.writingAnswer.updateMany({
        where: ownedJob,
        data: {
          aiFeedback: JSON.stringify(feedback),
          aiScore: 1.0,
          status: 'graded',
          error: null
        }
      })
      return
    }

    let imageDataUri = null
    if (taskNumber === 1 && imageUrl) {
      try {
        imageDataUri = await resolveImageToDataUri(imageUrl)
      } catch (imgErr) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[processWritingAI resolveImageToDataUri warning]', imgErr.message)
        }
      }
    }

    const prompt = buildWritingGradingPrompt({
      taskPrompt,
      taskNumber,
      essay,
      wordCount,
      hasImage: Boolean(imageDataUri)
    })

    const rawFeedback = await requestGradingJson(prompt, { image: imageDataUri, temperature: 0.1 })
    const feedback = applyWritingGradingRules(rawFeedback, wordCount, minWords, essay)
    feedback.corrections = sanitizeCorrections(feedback.corrections, [essay])

    // MỤC 4: Bài mẫu nâng band (Lượt gọi AI thứ 2 sau khi có điểm cuối cùng đã hậu kiểm)
    feedback.model_essay = null
    if (feedback.overall < 8.0 && feedback.relevance !== 'gibberish' && feedback.relevance !== 'completely_off_topic') {
      try {
        const targetBand = roundBand(Math.min(feedback.overall + 1.0, 8.0))
        const weaknesses = []
        if (feedback.criteria) {
          for (const crit of Object.values(feedback.criteria)) {
            if (Array.isArray(crit?.weaknesses)) {
              weaknesses.push(...crit.weaknesses)
            }
          }
        }

        const modelPrompt = buildModelEssayPrompt({
          taskPrompt,
          taskNumber,
          essay,
          overall: feedback.overall,
          targetBand,
          weaknesses,
          minWords
        })

        const rawModel = await requestGradingJson(modelPrompt, { attempts: 2, temperature: 0.3 })
        const validation = validateModelEssay(rawModel, minWords, wordCount)
        if (validation.valid) {
          feedback.model_essay = {
            target_band: targetBand,
            paragraphs: validation.modelEssay.paragraphs,
            key_changes: validation.modelEssay.key_changes
          }
        } else {
          feedback.model_essay = null
          feedback.modelEssayDropped = true
        }
      } catch (modelErr) {
        // Lượt gọi thứ hai lỗi: vẫn lưu kết quả chấm, model_essay = null, KHÔNG làm hỏng kết quả chính
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[processWritingAI modelEssay error non-fatal]', modelErr.message)
        }
        feedback.model_essay = null
      }
    }

    const saved = await prisma.writingAnswer.updateMany({
      where: ownedJob,
      data: {
        aiFeedback: JSON.stringify(feedback),
        aiScore: feedback.overall,
        status: 'graded',
        error: null
      }
    })
    if (saved.count === 0) return // Recovery/retry has superseded this worker.

    // Non-fatal criterion-level logging for Writing (Layer 1)
    try {
      const answerRecord = await prisma.writingAnswer.findUnique({
        where: { id: answerId },
        select: { userId: true },
      })

      if (answerRecord && feedback.criteria) {
        const validCriteriaKeys = ['task_achievement', 'coherence_cohesion', 'lexical_resource', 'grammatical_range']
        const criterionLogEntries = []

        for (const key of validCriteriaKeys) {
          if (feedback.criteria[key]) {
            criterionLogEntries.push({
              userId: answerRecord.userId,
              writingAnswerId: answerId,
              criterion: key,
              score: feedback.criteria[key].score || 0,
              comment: feedback.criteria[key].comment || '',
            })
          }
        }

        if (criterionLogEntries.length > 0) {
          await prisma.writingCriterionLog.createMany({
            data: criterionLogEntries,
          })
        }
      }
    } catch (logErr) {
      if (process.env.NODE_ENV !== 'production') {
        console.error('[Writing CriterionLog Error Non-Fatal]', logErr.message)
      }
    }
  } catch (error) {
    // Không lưu message thô của provider vào DB (tránh rò rỉ hạ tầng cho học
    // sinh); chi tiết được ghi log ở server, DB chỉ giữ mã lỗi ổn định.
    logAiError('[Writing AI Error]', error)
    await prisma.writingAnswer.updateMany({
      where: ownedJob,
      data: {
        status: 'failed',
        error: classifyAiError(error)
      }
    }).catch(() => {})
  }
}

router.post('/exams/:id/submit', authMiddleware, learnerOnly, aiSubmitLimiter, validate(writingSubmitSchema), async (req, res) => {
  try {
    const { taskId, essay, autoSubmit } = req.body
    const examId = parseInt(req.params.id)
    const task = await prisma.writingTask.findUnique({ where: { id: taskId } })
    if (!task) return res.status(404).json({ message: 'Không tìm thấy task' })
    if (task.examId !== examId) {
      return res.status(400).json({ message: 'Task không thuộc đề thi này' })
    }

    // BUG-26: Enforce max_attempts_per_exam setting
    const maxSetting = await prisma.setting.findUnique({ where: { key: 'max_attempts_per_exam' } })
    const maxAttempts = maxSetting ? parseInt(maxSetting.value) : 0
    if (maxAttempts > 0) {
      const prevCount = await prisma.attempt.count({ where: { userId: req.user.userId, examId } })
      if (prevCount >= maxAttempts) {
        return res.status(429).json({ message: `Bạn đã đạt giới hạn ${maxAttempts} lượt thi cho đề này.` })
      }
    }

    const wordCount = essay.trim() ? essay.trim().split(/\s+/).length : 0

    if (wordCount < 50) {
      // Nộp thủ công: giữ nguyên hành vi cũ — chặn bài dưới 50 từ.
      if (!autoSubmit) return res.status(400).json({ message: 'Bài viết quá ngắn!' })

      // Tự động nộp khi hết giờ, bài dưới 50 từ (kể cả rỗng): ghi thẳng band 0,
      // KHÔNG gọi Groq — không đủ nội dung để AI chấm.
      const feedback = {
        overall: 0,
        criteria: {
          task_achievement:   { score: 0, comment: 'Không đủ dữ liệu để chấm' },
          coherence_cohesion: { score: 0, comment: 'Không đủ dữ liệu để chấm' },
          lexical_resource:   { score: 0, comment: 'Không đủ dữ liệu để chấm' },
          grammatical_range:  { score: 0, comment: 'Không đủ dữ liệu để chấm' },
        },
        strengths: [],
        improvements: ['Bài viết chưa đủ nội dung để đánh giá.'],
      }
      const zeroAnswer = await prisma.writingAnswer.create({
        data: {
          userId: req.user.userId,
          taskId,
          essayText: essay,
          wordCount,
          status: 'graded',
          aiScore: 0,
          aiFeedback: JSON.stringify(feedback),
        }
      })
      return res.json({ answerId: zeroAnswer.id, status: 'graded', ...feedback, wordCount })
    }

    // wordCount >= 50: luồng chấm AI bình thường (autoSubmit hay không đều như nhau).
    const writingAnswer = await prisma.writingAnswer.create({
      data: {
        userId: req.user.userId,
        taskId,
        essayText: essay,
        wordCount,
        status: 'pending'
      }
    })

    // Fire-and-forget background processing (dùng waitUntil trên Vercel)
    runBackground(
      processWritingAI(writingAnswer.id, task.prompt, task.number, essay, task.imageUrl),
      (err) => {
        if (process.env.NODE_ENV !== 'production') console.error('[processWritingAI Unhandled]', err)
      }
    )

    // Return response immediately
    res.json({ answerId: writingAnswer.id, status: 'pending', wordCount })
  } catch (error) {
    sendServerError(res, error, 'Lỗi nộp bài')
  }
})

// Endpoint cho Client polling trạng thái chấm bài Writing
router.get('/answers/:id/status', authMiddleware, learnerOnly, async (req, res) => {
  try {
    const answerId = parseInt(req.params.id)
    const answer = await prisma.writingAnswer.findUnique({ where: { id: answerId } })
    if (!answer) return res.status(404).json({ message: 'Không tìm thấy bài làm' })
    if (answer.userId !== req.user.userId) {
      return res.status(403).json({ message: 'Không có quyền xem kết quả này' })
    }

    if (answer.status === 'graded') {
      let feedback = {}
      try { feedback = JSON.parse(answer.aiFeedback || '{}') } catch {}
      return res.json({
        answerId: answer.id,
        status: 'graded',
        ...feedback,
        wordCount: answer.wordCount,
        essayText: answer.essayText,
        createdAt: answer.createdAt
      })
    }

    if (answer.status === 'failed') {
      return res.json({
        answerId: answer.id,
        status: 'failed',
        error: toLearnerAiErrorMessage(answer.error)
      })
    }

    return res.json({
      answerId: answer.id,
      status: answer.status
    })
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

// Chấm lại 1 answer đang status='failed' bằng chính essayText đã lưu — không
// yêu cầu người dùng viết lại. Khác với /submit (luôn tạo answer MỚI): retry
// chấm lại NGAY trên bản ghi cũ, dùng cho lỗi hạ tầng AI (model đổi, timeout...)
// chứ không phải muốn viết lại nội dung (dùng nút "Nộp lại" ở FE cho trường hợp đó).
router.post('/answers/:id/retry', authMiddleware, learnerOnly, aiSubmitLimiter, async (req, res) => {
  try {
    const answerId = parseInt(req.params.id)
    const answer = await prisma.writingAnswer.findUnique({
      where: { id: answerId },
      include: { task: true }
    })
    if (!answer) return res.status(404).json({ message: 'Không tìm thấy bài làm' })
    if (answer.userId !== req.user.userId) {
      return res.status(403).json({ message: 'Không có quyền với bài làm này' })
    }
    if (answer.status !== 'failed') {
      return res.status(400).json({ message: 'Chỉ có thể chấm lại bài đang ở trạng thái lỗi' })
    }
    if (answer.gradingAttempts >= 3) {
      return res.status(429).json({ message: 'Đã hết số lần thử chấm lại. Bài viết đã được lưu; vui lòng liên hệ hỗ trợ.' })
    }

    const claimed = await prisma.writingAnswer.updateMany({
      where: { id: answerId, status: 'failed', gradingAttempts: { lt: 3 } },
      data: { status: 'pending', error: null, gradingStartedAt: null }
    })
    if (claimed.count === 0) return res.status(409).json({ message: 'Bài viết đã được nhận chấm lại.' })

    runBackground(
      processWritingAI(answerId, answer.task.prompt, answer.task.number, answer.essayText, answer.task.imageUrl),
      (err) => {
        if (process.env.NODE_ENV !== 'production') console.error('[processWritingAI Retry Unhandled]', err)
      }
    )

    res.json({ answerId, status: 'pending' })
  } catch (error) {
    sendServerError(res, error, 'Lỗi server')
  }
})

module.exports = router
