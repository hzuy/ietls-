const express = require('express')
const path = require('path')
const fs = require('fs')
const { sendServerError } = require('../../lib/httpErrors')
const router = express.Router()
const authMiddleware = require('../../middleware/auth')
const validate = require('../../middleware/validate')
const { teacherOnly } = require('../../lib/roles')
const { transcribeUploadSchema } = require('../../validators/contentValidator')
const { upload, imageUpload } = require('../../lib/adminUploads')
const { transcribeAudio } = require('../../services/deepgramService')
const {
  getCloudinaryUploadSignature,
  uploadAudio,
  uploadImage,
  resolveAudioForTranscription,
} = require('../../services/storageService')

// ─── DIRECT CLOUDINARY UPLOAD SIGNATURE (vượt giới hạn 4.5MB của Vercel) ─────
router.post('/upload-audio/signature', authMiddleware, teacherOnly, (req, res) => {
  const sig = getCloudinaryUploadSignature({ folder: 'audio', resourceType: 'video' })
  if (!sig) return res.json({ direct: false })
  res.json({ direct: true, ...sig })
})

// ─── UPLOAD AUDIO ────────────────────────────────────────────────────────────
router.post('/upload-audio', authMiddleware, teacherOnly, upload.single('audio'), async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'Không có file' })
  if (req.file.size < 4096) {
    try { if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path) } catch {}
    return res.status(400).json({ message: 'File audio quá nhỏ hoặc bị hỏng (dung lượng dưới 4KB). Vui lòng chọn file audio hợp lệ.' })
  }
  try {
    const { url: audioUrl, filename } = await uploadAudio(req.file, { subdir: 'audio', folder: 'audio' })
    res.json({ audioUrl, filename })
  } catch (error) {
    sendServerError(res, error, 'Lỗi upload audio')
  }
})

// ─── UPLOAD IMAGE ────────────────────────────────────────────────────────────
router.post('/upload-image', authMiddleware, teacherOnly, imageUpload.single('image'), async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'Không có file' })
  try {
    const { url: imageUrl, filename } = await uploadImage(req.file, { subdir: 'questions', folder: 'questions' })
    res.json({ imageUrl, filename })
  } catch (error) {
    sendServerError(res, error, 'Lỗi upload ảnh')
  }
})

// ─── TRANSCRIBE AUDIO (Deepgram) ───────────────────────────────────────────
router.post('/transcribe', authMiddleware, teacherOnly, validate(transcribeUploadSchema), async (req, res) => {
  let audioResolution = null
  try {
    const { audioUrl } = req.body

    audioResolution = await resolveAudioForTranscription(audioUrl)
    const { filePath } = audioResolution

    if (fs.existsSync(filePath)) {
      const stat = fs.statSync(filePath)
      if (stat.size < 4096) {
        return res.status(400).json({
          message: 'File audio quá nhỏ (dưới 4KB) hoặc bị hỏng, không chứa dữ liệu âm thanh hợp lệ.'
        })
      }
    }

    if (process.env.NODE_ENV !== 'production') console.log('[Transcribe] Bắt đầu phiên âm Deepgram:', path.basename(filePath))

    // Call deepgramService which now supports absolute paths
    const utterances = await transcribeAudio(filePath)

    if (process.env.NODE_ENV !== 'production') console.log('[Transcribe] Xong, độ dài script:', utterances.length)
    res.json({ transcript: utterances })
  } catch (error) {
    if (process.env.NODE_ENV !== 'production') console.error('[Transcribe] Error:', error.message)
    const safeClientError = error.code === 'INVALID_AUDIO_SOURCE'
    const message = safeClientError
      ? 'Nguồn audio không hợp lệ, không được hỗ trợ hoặc vượt quá giới hạn cho phép.'
      : 'Không thể phiên âm file audio. Vui lòng kiểm tra định dạng hoặc thử lại sau.'
    res.status(safeClientError ? 400 : 500).json({ message })
  } finally {
    if (audioResolution?.cleanup) audioResolution.cleanup()
  }
})

module.exports = router
