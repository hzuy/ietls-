import api from '../utils/axios'
import { notifyTrashChanged } from './adminService'

// ─── Exam Series ──────────────────────────────────────────────────────────────
export const getExamSeries = () => api.get('/admin/exam-series').then(r => r.data)
export const createExamSeries = (name) => api.post('/admin/exam-series', { name }).then(r => r.data)
export const updateExamSeries = (id, name) => api.put(`/admin/exam-series/${id}`, { name }).then(r => r.data)
export const deleteExamSeries = (id) => api.delete(`/admin/exam-series/${id}`).then(r => { notifyTrashChanged(); return r.data })

// ─── Books (within series) ────────────────────────────────────────────────────
export const getSeriesBooks = (seriesId) => api.get(`/admin/exam-series/${seriesId}/books`).then(r => r.data)
export const addSeriesBook = (seriesId) => api.post(`/admin/exam-series/${seriesId}/books`).then(r => r.data)
export const deleteSeriesBook = (seriesId, bookNumber) => api.delete(`/admin/exam-series/${seriesId}/books/${bookNumber}`).then(r => { notifyTrashChanged(); return r.data })
export const updateSeriesBookNumber = (seriesId, bookNumber, newNumber) =>
  api.put(`/admin/exam-series/${seriesId}/books/${bookNumber}`, { bookNumber: newNumber }).then(r => r.data)
export const uploadSeriesCover = (seriesId, bookNumber, formData) =>
  api.post(`/admin/exam-series/${seriesId}/covers/${bookNumber}`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)

// ─── Exams ────────────────────────────────────────────────────────────────────
export const getExams = (params) => api.get('/admin/exams', { params }).then(r => r.data)
export const getExamCounts = () => api.get('/admin/exams/counts').then(r => r.data)
export const getExam = (id) => api.get(`/admin/exams/${id}`).then(r => r.data)
export const createReadingExam = (payload) => api.post('/admin/exams/reading', payload).then(r => r.data)
export const createListeningExam = (payload) => api.post('/admin/exams/listening', payload).then(r => r.data)
export const createWritingExam = (payload) => api.post('/admin/exams/writing', payload).then(r => r.data)
export const createSpeakingExam = (payload) => api.post('/admin/exams/speaking', payload).then(r => r.data)
export const updateExam = (id, payload) => api.put(`/admin/exams/${id}`, payload).then(r => r.data)
export const deleteExam = (id) => api.delete(`/admin/exams/${id}`).then(r => { notifyTrashChanged(); return r.data })

// ─── Exam Assets ──────────────────────────────────────────────────────────────
export const uploadImage = (formData) =>
  api.post('/admin/upload-image', formData, { headers: { 'Content-Type': 'multipart/form-data' } }).then(r => r.data)
export const uploadAudio = (formData) =>
  api.post('/admin/upload-audio', formData, { headers: { 'Content-Type': 'multipart/form-data' } }).then(r => r.data)
export const transcribeAudio = (audioUrl) =>
  api.post('/admin/transcribe', { audioUrl }).then(r => r.data)

// ─── Exam List (public-facing) ────────────────────────────────────────────────
export const getReadingExams = () => api.get('/reading/exams').then(r => r.data)
export const getListeningExams = () => api.get('/listening/exams').then(r => r.data)
export const getWritingExams = () => api.get('/writing/exams').then(r => r.data)
export const getSpeakingExams = () => api.get('/speaking/exams').then(r => r.data)

export const getReadingExam = (id) => api.get(`/reading/exams/${id}`).then(r => r.data)
export const getReadingExamWithAnswers = (id) => api.get(`/reading/exams/${id}?withAnswers=true`).then(r => r.data)
export const getListeningExam = (id) => api.get(`/listening/exams/${id}`).then(r => r.data)
export const getListeningExamWithAnswers = (id) => api.get(`/listening/exams/${id}?withAnswers=true`).then(r => r.data)
export const getWritingExam = (id) => api.get(`/writing/exams/${id}`).then(r => r.data)
export const getSpeakingExam = (id) => api.get(`/speaking/exams/${id}`).then(r => r.data)

export const submitReadingExam = (id, answers, submissionKey) => api.post(`/reading/exams/${id}/submit`, { answers, ...(submissionKey ? { submissionKey } : {}) }).then(r => r.data)
export const submitListeningExam = (id, answers, submissionKey) => api.post(`/listening/exams/${id}/submit`, { answers, ...(submissionKey ? { submissionKey } : {}) }).then(r => r.data)
export const submitWritingExam = (id, taskId, essay, autoSubmit = false) => api.post(`/writing/exams/${id}/submit`, { taskId, essay, ...(autoSubmit ? { autoSubmit: true } : {}) }).then(r => r.data)
export const submitSpeakingExam = (id, partId, transcript) => api.post(`/speaking/exams/${id}/submit`, { partId, transcript }).then(r => r.data)

export const getWritingStatus = (answerId) => api.get(`/writing/answers/${answerId}/status`).then(r => r.data)
export const getSpeakingStatus = (answerId) => api.get(`/speaking/answers/${answerId}/status`).then(r => r.data)
export const getSpeakingSampleAnswer = (payload) => api.post('/speaking/sample-answer', payload).then(r => r.data)
export const getSpeakingSampleAnswersBatch = (items) => api.post('/speaking/sample-answers/batch', { items }).then(r => r.data)

// Chấm lại 1 answer đang status='failed', dùng lại essayText/transcript đã lưu —
// không cần người dùng viết/ghi âm lại.
export const retryWritingGrading = (answerId) => api.post(`/writing/answers/${answerId}/retry`).then(r => r.data)
export const retrySpeakingGrading = (answerId) => api.post(`/speaking/answers/${answerId}/retry`).then(r => r.data)

// Tầng 4: khôi phục kết quả đã chấm (status 'graded') của chính user cho 1 đề.
// Trả mảng entry — Writing key theo taskId, Speaking key theo partId.
export const getWritingMyResults = (id, attemptId) => api.get(`/writing/exams/${id}/my-results`, { params: attemptId ? { attemptId } : {} }).then(r => r.data)
export const getSpeakingMyResults = (id, attemptId) => api.get(`/speaking/exams/${id}/my-results`, { params: attemptId ? { attemptId } : {} }).then(r => r.data)

export const getFullTestStatus = (examId) => api.get(`/full-test/status?examId=${examId}`).then(r => r.data)
export const getFullTestResult = (seriesId, bookNumber, testNumber) =>
  api.get(`/full-test/result?seriesId=${seriesId}&bookNumber=${bookNumber}&testNumber=${testNumber}`).then(r => r.data)
