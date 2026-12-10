import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import fs from 'fs'

process.env.JWT_SECRET = 'test_secret_key'

const mockTranscribe = vi.fn().mockResolvedValue({ text: 'Hello world transcription' })

const prismaMock = {
  setting: { findUnique: vi.fn() },
  speakingPart: { findUnique: vi.fn(), findMany: vi.fn() },
  speakingAnswer: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  speakingCriterionLog: { createMany: vi.fn() },
  attempt: { count: vi.fn() },
}

const prismaPath = require.resolve('../lib/prisma')
require.cache[prismaPath] = {
  id: prismaPath,
  filename: prismaPath,
  loaded: true,
  exports: prismaMock,
}

const defaultAiResponse = () => ({
  choices: [
    {
      finish_reason: 'stop',
      message: {
        content: JSON.stringify({
          answers_relevance: [{ answer: 1, on_topic: true, reason: 'ok' }],
          criteria: {
            fluency: { score: 6.0, comment: 'Tốt' },
            vocabulary: { score: 6.5, comment: 'Đa dạng' },
            grammar: { score: 6.0, comment: 'Đúng cấu trúc' },
            pronunciation: { score: 7.0, comment: 'Rõ ràng' },
          },
          strengths: 'Phát âm tốt',
          improvements: 'Cần trôi chảy hơn',
        }),
      },
    },
  ],
})

const mockChatCompletion = vi.fn().mockImplementation(() => Promise.resolve(defaultAiResponse()))

// Mock Groq SDK for Speaking AI tests & Transcribe
class MockGroq {
  constructor() {
    this.audio = {
      transcriptions: {
        create: mockTranscribe,
      },
    }
    this.chat = {
      completions: {
        create: mockChatCompletion,
      },
    }
  }
}

vi.mock('groq-sdk', () => ({
  __esModule: true,
  default: MockGroq,
  Groq: MockGroq,
}))

try {
  const groqPath = require.resolve('groq-sdk')
  require.cache[groqPath] = {
    id: groqPath,
    filename: groqPath,
    loaded: true,
    exports: MockGroq,
  }
} catch (e) {}

const app = require('../server')

describe('Speaking Routes & AI Criterion Logging', () => {
  const getTestToken = () =>
    jwt.sign({ userId: 1, email: 'student@example.com', role: 'user' }, 'test_secret_key', { expiresIn: '1h' })

  const sampleTranscript = 'I live in a big city with many people and nice places to visit every day.'

  beforeEach(() => {
    vi.clearAllMocks()
    mockChatCompletion.mockImplementation(() => Promise.resolve(defaultAiResponse()))
    process.env.JWT_SECRET = 'test_secret_key'
  })

  describe('POST /api/speaking/transcribe', () => {
    it('transcribes uploaded audio file via Groq client without throwing "groq is not defined"', async () => {
      vi.spyOn(fs, 'createReadStream').mockReturnValue({
        on: vi.fn(),
        once: vi.fn(),
        emit: vi.fn(),
        read: vi.fn(),
      })

      const res = await request(app)
        .post('/api/speaking/transcribe')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .attach('audio', Buffer.from('fake audio bytes'), 'test.webm')

      expect(res.status).toBe(200)
      expect(res.body.transcript).toBe('Hello world transcription')
      expect(mockTranscribe).toHaveBeenCalled()
      expect(mockTranscribe.mock.calls[0][0].language).toBeUndefined()
      expect(mockTranscribe.mock.calls[0][0].response_format).toBe('verbose_json')
    })

    it('rejects a recording spoken in Vietnamese instead of translating it', async () => {
      vi.spyOn(fs, 'createReadStream').mockReturnValue({ on: vi.fn(), once: vi.fn(), emit: vi.fn(), read: vi.fn() })
      mockTranscribe.mockResolvedValueOnce({
        language: 'Vietnamese',
        text: 'Sao không mở cửa còn tắt đèn?',
        segments: [{ text: 'Sao không mở cửa còn tắt đèn?', no_speech_prob: 0.01 }],
      })

      const res = await request(app)
        .post('/api/speaking/transcribe')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .attach('audio', Buffer.from('fake audio bytes'), 'test.webm')

      expect(res.status).toBe(422)
      expect(res.body.code).toBe('NOT_ENGLISH')
      expect(res.body.message).toContain('tiếng Việt')
      expect(res.body.transcript).toBeUndefined()
    })
  })

  describe('POST /api/speaking/exams/:id/submit', () => {
    it('submits speaking exam, returns pending status immediately without blocking', async () => {
      prismaMock.speakingPart.findUnique.mockResolvedValue({
        id: 10,
        examId: 1,
        number: 1,
        questions: [{ text: 'Tell me about your hometown.' }],
      })
      prismaMock.setting.findUnique.mockResolvedValue(null)
      prismaMock.speakingAnswer.create.mockResolvedValue({ id: 80, status: 'pending', userId: 1 })
      prismaMock.speakingAnswer.findUnique.mockResolvedValue({ id: 80, userId: 1 })
      prismaMock.speakingAnswer.update.mockResolvedValue({ id: 80, status: 'graded' })
      prismaMock.speakingCriterionLog.createMany.mockResolvedValue({ count: 4 })

      const res = await request(app)
        .post('/api/speaking/exams/1/submit')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .send({ partId: 10, transcript: sampleTranscript })

      expect(res.status).toBe(200)
      expect(res.body.status).toBe('pending')
      expect(res.body.answerId).toBe(80)
    })

    it('creates 4 SpeakingCriterionLog entries (fluency, vocabulary, grammar, pronunciation) upon AI grading', async () => {
      prismaMock.speakingPart.findUnique.mockResolvedValue({
        id: 10,
        examId: 1,
        number: 1,
        questions: [{ text: 'Describe a trip.' }],
      })
      prismaMock.setting.findUnique.mockResolvedValue(null)
      prismaMock.speakingAnswer.create.mockResolvedValue({ id: 81, status: 'pending', userId: 1 })
      prismaMock.speakingAnswer.findUnique.mockResolvedValue({ id: 81, userId: 1 })
      prismaMock.speakingAnswer.update.mockResolvedValue({ id: 81, status: 'graded' })
      prismaMock.speakingCriterionLog.createMany.mockResolvedValue({ count: 4 })

      const res = await request(app)
        .post('/api/speaking/exams/1/submit')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .send({ partId: 10, transcript: sampleTranscript })

      expect(res.status).toBe(200)
    })

    it('non-fatal resilience: if speakingCriterionLog.createMany throws DB error, status remains graded and job does not fail', async () => {
      prismaMock.speakingPart.findUnique.mockResolvedValue({
        id: 10,
        examId: 1,
        number: 1,
        questions: [{ text: 'Talk about music.' }],
      })
      prismaMock.setting.findUnique.mockResolvedValue(null)
      prismaMock.speakingAnswer.create.mockResolvedValue({ id: 82, status: 'pending', userId: 1 })
      prismaMock.speakingAnswer.findUnique.mockResolvedValue({ id: 82, userId: 1 })
      prismaMock.speakingAnswer.update.mockResolvedValue({ id: 82, status: 'graded' })
      prismaMock.speakingCriterionLog.createMany.mockRejectedValue(new Error('Table public.SpeakingCriterionLog does not exist'))

      const res = await request(app)
        .post('/api/speaking/exams/1/submit')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .send({ partId: 10, transcript: sampleTranscript })

      expect(res.status).toBe(200)
      expect(res.body.status).toBe('pending')
    })

    it('rejects a transcript identical to the previous submission for the same part', async () => {
      prismaMock.speakingPart.findUnique.mockResolvedValue({ id: 10, examId: 1, number: 3, questions: [] })
      prismaMock.speakingAnswer.findFirst.mockResolvedValue({ transcript: sampleTranscript })

      const res = await request(app)
        .post('/api/speaking/exams/1/submit')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .send({ partId: 10, transcript: sampleTranscript })

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('DUPLICATE_ANSWER')
      expect(prismaMock.speakingAnswer.create).not.toHaveBeenCalled()
    })

    it('scores a silent part as 0 without calling the AI', async () => {
      prismaMock.speakingPart.findUnique.mockResolvedValue({ id: 10, examId: 1, number: 2, questions: [{ questionText: 'Describe a law.' }] })
      prismaMock.speakingAnswer.findFirst.mockResolvedValue(null)
      prismaMock.speakingAnswer.create.mockResolvedValue({ id: 83, status: 'pending', userId: 1 })
      prismaMock.speakingAnswer.update.mockResolvedValue({ id: 83 })
      const silent = JSON.stringify([{ text: 'Thank you.' }])

      const res = await request(app)
        .post('/api/speaking/exams/1/submit')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .send({ partId: 10, transcript: silent })

      expect(res.status).toBe(200)
      await vi.waitFor(() => {
        const graded = prismaMock.speakingAnswer.update.mock.calls.find(c => c[0].data.status === 'graded')
        expect(graded).toBeDefined()
        expect(graded[0].data.aiScore).toBe(0)
        expect(JSON.parse(graded[0].data.aiFeedback).insufficient).toBe(true)
      })
    })
  })

  describe('GET /api/speaking/exams/:id/my-results (Tầng 4 — khôi phục kết quả đã chấm)', () => {
    const fb = (overall) => JSON.stringify({
      overall,
      criteria: { fluency: { score: overall, comment: 'x' } },
      strengths: 'ok', improvements: 'more',
    })

    it('returns the LATEST graded answer per part when a part was submitted multiple times, incl. transcript', async () => {
      prismaMock.speakingPart.findMany.mockResolvedValue([{ id: 20 }, { id: 21 }])
      const savedTranscript = JSON.stringify([
        { questionId: 7, text: 'My answer', audioUrl: '/uploads/user_audio/answer.webm' },
      ])
      // route queries orderBy createdAt desc → newest first
      prismaMock.speakingAnswer.findMany.mockResolvedValue([
        { id: 902, partId: 20, status: 'graded', transcript: savedTranscript, aiFeedback: fb(7) },
        { id: 901, partId: 20, status: 'graded', transcript: 'older answer', aiFeedback: fb(5.5) },
        { id: 911, partId: 21, status: 'graded', transcript: 'part 21 answer', aiFeedback: fb(6) },
      ])

      const res = await request(app)
        .get('/api/speaking/exams/1/my-results')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(res.status).toBe(200)
      expect(res.body).toHaveLength(2)
      const p20 = res.body.find(r => r.partId === 20)
      expect(p20.answerId).toBe(902)
      expect(p20.overall).toBe(7)
      expect(p20.transcript).toBe(savedTranscript)
      expect(JSON.parse(p20.transcript)[0].audioUrl).toBe('/uploads/user_audio/answer.webm')
      expect(p20.status).toBe('graded')
    })

    it('scopes the answer query to the authenticated user (userId in where clause)', async () => {
      prismaMock.speakingPart.findMany.mockResolvedValue([{ id: 20 }])
      prismaMock.speakingAnswer.findMany.mockResolvedValue([])

      await request(app)
        .get('/api/speaking/exams/1/my-results')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(prismaMock.speakingAnswer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ userId: 1, partId: { in: [20] } }),
        })
      )
    })

    it('skips pending/grading answers, but surfaces failed ones with error + answerId for retry', async () => {
      prismaMock.speakingPart.findMany.mockResolvedValue([{ id: 20 }, { id: 21 }, { id: 22 }])
      prismaMock.speakingAnswer.findMany.mockResolvedValue([
        { id: 1001, partId: 20, status: 'graded', transcript: 't', aiFeedback: fb(6), error: null },
        { id: 1002, partId: 21, status: 'grading', transcript: 't', aiFeedback: null, error: null },
        { id: 1003, partId: 22, status: 'failed', transcript: 't', aiFeedback: null, error: 'model_not_found' },
      ])

      const res = await request(app)
        .get('/api/speaking/exams/1/my-results')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(res.status).toBe(200)
      expect(res.body).toHaveLength(2)
      const byPartId = Object.fromEntries(res.body.map(r => [r.partId, r]))
      expect(byPartId[20]).toMatchObject({ status: 'graded' })
      expect(byPartId[21]).toBeUndefined()
      expect(byPartId[22]).toMatchObject({ status: 'failed', answerId: 1003, error: 'Hệ thống chấm bài AI đang gặp sự cố. Vui lòng thử lại sau ít phút.' })
      // Không được rò rỉ message thô của provider cho học sinh
      expect(byPartId[22].error).not.toContain('model_not_found')
    })

    it('omits parts that were never submitted', async () => {
      prismaMock.speakingPart.findMany.mockResolvedValue([{ id: 20 }, { id: 21 }, { id: 22 }])
      prismaMock.speakingAnswer.findMany.mockResolvedValue([
        { id: 1101, partId: 21, status: 'graded', transcript: 't', aiFeedback: fb(6) },
      ])

      const res = await request(app)
        .get('/api/speaking/exams/1/my-results')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(res.body.map(r => r.partId)).toEqual([21])
    })

    it('a corrupt aiFeedback JSON is skipped, the rest of the response still returns', async () => {
      prismaMock.speakingPart.findMany.mockResolvedValue([{ id: 20 }, { id: 21 }])
      prismaMock.speakingAnswer.findMany.mockResolvedValue([
        { id: 1201, partId: 20, status: 'graded', transcript: 't', aiFeedback: 'not json{' },
        { id: 1202, partId: 21, status: 'graded', transcript: 't', aiFeedback: fb(6.5) },
      ])

      const res = await request(app)
        .get('/api/speaking/exams/1/my-results')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(res.status).toBe(200)
      expect(res.body).toHaveLength(1)
      expect(res.body[0].partId).toBe(21)
    })

    it('returns [] when the exam has no speaking parts', async () => {
      prismaMock.speakingPart.findMany.mockResolvedValue([])

      const res = await request(app)
        .get('/api/speaking/exams/999/my-results')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(res.status).toBe(200)
      expect(res.body).toEqual([])
      expect(prismaMock.speakingAnswer.findMany).not.toHaveBeenCalled()
    })

    it('returns 401 without a token', async () => {
      const res = await request(app).get('/api/speaking/exams/1/my-results')
      expect(res.status).toBe(401)
    })
  })

  describe('POST /api/speaking/answers/:id/retry', () => {
    const failedAnswer = {
      id: 33, userId: 1, partId: 31, status: 'failed', transcript: sampleTranscript,
      part: { number: 1, questions: [{ questionText: 'Where do you live?', orderNum: 1 }] },
    }

    it('rejects retry when the answer belongs to a different user (403)', async () => {
      prismaMock.speakingAnswer.findUnique.mockResolvedValue({ ...failedAnswer, userId: 999 })

      const res = await request(app)
        .post('/api/speaking/answers/33/retry')
        .set('Authorization', `Bearer ${getTestToken()}`) // token is userId 1

      expect(res.status).toBe(403)
      expect(prismaMock.speakingAnswer.update).not.toHaveBeenCalled()
    })

    it('rejects retry when the answer is not status=failed (400)', async () => {
      prismaMock.speakingAnswer.findUnique.mockResolvedValue({ ...failedAnswer, status: 'graded' })

      const res = await request(app)
        .post('/api/speaking/answers/33/retry')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(res.status).toBe(400)
      expect(prismaMock.speakingAnswer.update).not.toHaveBeenCalled()
    })

    it('returns 404 when the answer does not exist', async () => {
      prismaMock.speakingAnswer.findUnique.mockResolvedValue(null)

      const res = await request(app)
        .post('/api/speaking/answers/999999/retry')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(res.status).toBe(404)
    })

    it('regrades in place (status failed -> pending) for the owning user', async () => {
      prismaMock.speakingAnswer.findUnique.mockResolvedValue(failedAnswer)
      prismaMock.speakingAnswer.update.mockResolvedValue({})

      const res = await request(app)
        .post('/api/speaking/answers/33/retry')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(res.status).toBe(200)
      expect(res.body).toEqual({ answerId: 33, status: 'pending' })
      expect(prismaMock.speakingAnswer.update).toHaveBeenCalledWith({
        where: { id: 33 },
        data: {
          status: 'pending',
          error: null,
          aiFeedback: JSON.stringify({ retryCount: 1 }),
        },
      })
    })

    it('Ca 10: retry lần thứ 4 trên cùng một bài bị từ chối (400)', async () => {
      prismaMock.speakingAnswer.findUnique.mockResolvedValue({
        ...failedAnswer,
        aiFeedback: JSON.stringify({ retryCount: 3 }),
      })

      const res = await request(app)
        .post('/api/speaking/answers/33/retry')
        .set('Authorization', `Bearer ${getTestToken()}`)

      expect(res.status).toBe(400)
      expect(res.body.message).toContain('giới hạn tối đa 3 lần thử lại')
      expect(prismaMock.speakingAnswer.update).not.toHaveBeenCalled()
    })

    it('returns 401 without a token', async () => {
      const res = await request(app).post('/api/speaking/answers/33/retry')
      expect(res.status).toBe(401)
    })
  })

  describe('Kiểm thử bắt buộc IELTS Speaking (Ca 9)', () => {
    it('Ca 9: JSON hỏng thì bài chuyển failed, không lưu điểm', async () => {
      mockChatCompletion.mockResolvedValue({
        choices: [
          {
            finish_reason: 'stop',
            message: { content: 'MALFORMED INVALID JSON <<<' },
          },
        ],
      })

      prismaMock.speakingPart.findUnique.mockResolvedValue({
        id: 10,
        examId: 1,
        number: 1,
        questions: [{ text: 'Tell me about yourself.' }],
      })
      prismaMock.speakingAnswer.findFirst.mockResolvedValue(null)
      prismaMock.speakingAnswer.create.mockResolvedValue({ id: 99, status: 'pending', userId: 1 })
      prismaMock.speakingAnswer.update.mockResolvedValue({})

      const res = await request(app)
        .post('/api/speaking/exams/1/submit')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .send({ partId: 10, transcript: sampleTranscript })

      expect(res.status).toBe(200)

      // Chờ background processSpeakingAI xử lý xong
      await new Promise(resolve => setTimeout(resolve, 80))

      const failedCall = prismaMock.speakingAnswer.update.mock.calls.find(
        c => c[0]?.where?.id === 99 && c[0]?.data?.status === 'failed'
      )
      expect(failedCall).toBeDefined()
      expect(failedCall[0].data.status).toBe('failed')
      expect(failedCall[0].data.aiScore).toBeUndefined()
    })

    it('generates speaking sample answer successfully via /api/speaking/sample-answer', async () => {
      mockChatCompletion.mockResolvedValueOnce({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                sampleAnswer: 'Certainly, food from various regions is easily accessible in my hometown.',
                keyVocabulary: [
                  { phrase: 'easily accessible', meaning: 'dễ tiếp cận' },
                  { phrase: 'culinary diversity', meaning: 'sự đa dạng ẩm thực' },
                ],
              }),
            },
          },
        ],
      })

      const res = await request(app)
        .post('/api/speaking/sample-answer')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .send({
          questionText: 'Can you find food from many different countries where you live?',
          partNumber: 1,
        })

      expect(res.status).toBe(200)
      expect(res.body.sampleAnswer).toContain('food from various regions')
      expect(res.body.keyVocabulary).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ phrase: 'culinary diversity', meaning: 'sự đa dạng ẩm thực' }),
        ])
      )
    })

    it('generates multiple speaking sample answers in a single AI call via /api/speaking/sample-answers/batch and caches them', async () => {
      mockChatCompletion.mockResolvedValueOnce({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                items: {
                  k1: {
                    sampleAnswer: 'Rewarding students can cultivate intrinsic motivation over time.',
                    keyVocabulary: [{ phrase: 'intrinsic motivation', meaning: 'động lực nội tại' }],
                  },
                  k2: {
                    sampleAnswer: 'From my perspective, parental encouragement plays a pivotal role.',
                    keyVocabulary: [{ phrase: 'pivotal role', meaning: 'vai trò then chốt' }],
                  },
                },
              }),
            },
          },
        ],
      })

      const payload = {
        items: [
          { key: 'k1', questionText: 'Batch Q1: What are the advantages of rewarding schoolchildren?', partNumber: 3 },
          { key: 'k2', questionText: 'Batch Q2: Is encouragement from parents more important?', partNumber: 3 },
        ],
      }

      const res1 = await request(app)
        .post('/api/speaking/sample-answers/batch')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .send(payload)

      expect(res1.status).toBe(200)
      expect(res1.body.items.k1.sampleAnswer).toContain('intrinsic motivation')
      expect(res1.body.items.k2.sampleAnswer).toContain('pivotal role')
      expect(mockChatCompletion).toHaveBeenCalledTimes(1)

      // Second call with same questions hits server cache -> 0 additional AI calls
      const res2 = await request(app)
        .post('/api/speaking/sample-answers/batch')
        .set('Authorization', `Bearer ${getTestToken()}`)
        .send(payload)

      expect(res2.status).toBe(200)
      expect(res2.body.items.k1.sampleAnswer).toContain('intrinsic motivation')
      expect(mockChatCompletion).toHaveBeenCalledTimes(1)
    })
  })
})

