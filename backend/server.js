const express = require('express')
const cors = require('cors')
const compression = require('compression')
const multer = require('multer')
const path = require('path')
require('dotenv').config() // Reloaded with Cloudinary config

const authRoutes = require('./routes/auth')
const readingRoutes = require('./routes/reading')
const listeningRoutes = require('./routes/listening')
const writingRoutes = require('./routes/writing')
const speakingRoutes = require('./routes/speaking')
const adminRoutes = require('./routes/admin')
const fulltestRoutes = require('./routes/fulltest')
const practiceRoutes = require('./routes/practice')
const samplesRoutes  = require('./routes/samples')
const homeRoutes = require('./routes/home')
const userRoutes = require('./routes/user')
const statsRoutes = require('./routes/stats')
const chatbotMod = require('./routes/chatbot')
const reportsRoutes = require('./routes/reports')
const publicSettingsRoutes = require('./routes/publicSettings')

const { uploadsDir } = require('./lib/adminUploads')

// Một số bundler CJS/ESM (như Rolldown trên Vercel) bọc export mặc định vào `.default`.
// Helper này mở gói an toàn cho cả Express router (`module.exports = router`) lẫn
// module xuất `{ router, ... }` (như `routes/chatbot.js`).
function unwrapRouter(mod, name) {
  const m = mod && typeof mod === 'object' && mod.default !== undefined ? mod.default : mod
  const fn = typeof m === 'function' ? m : (m && typeof m.router === 'function' ? m.router : null)
  if (!fn) {
    const keys = mod && typeof mod === 'object' ? Object.getOwnPropertyNames(mod).join(',') : 'none'
    throw new TypeError(`Invalid Express router for ${name} (type=${typeof mod}, ownKeys=${keys})`)
  }
  return fn
}

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1)

// Build CORS allowlist:
//   - Always include localhost (dev)
//   - Support comma-separated FRONTEND_URL plus Vercel preview/production URLs
const CORS_ORIGINS = [
  'http://localhost:5173',
]
if (process.env.FRONTEND_URL) {
  for (const origin of process.env.FRONTEND_URL.split(',')) {
    const trimmed = origin.trim()
    if (trimmed) CORS_ORIGINS.push(trimmed)
  }
}
if (process.env.VERCEL_URL) {
  CORS_ORIGINS.push(`https://${process.env.VERCEL_URL}`)
}
if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
  CORS_ORIGINS.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`)
}

app.use(cors({
  origin: CORS_ORIGINS,
  credentials: true
}))
app.use(compression())
app.use(express.json({ limit: '10mb' }))

// Serve uploaded files (audio, thumbnails, diagrams, covers)
app.use('/uploads', express.static(uploadsDir))

// Fallback: nếu file không có ở local disk (dev hoặc Vercel serverless),
// tự động chuyển tiếp (302 redirect) sang remote production server (hzuy.net)
if (process.env.NODE_ENV !== 'production' || process.env.REMOTE_UPLOADS_URL || process.env.VERCEL) {
  const remoteUploadsUrl = (process.env.REMOTE_UPLOADS_URL || 'https://hzuy.net/uploads').replace(/\/$/, '')
  app.use('/uploads', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    const cleanPath = req.path.replace(/^\/+/, '')
    // Chặn path traversal an toàn
    if (cleanPath.includes('..')) return next()
    return res.redirect(302, `${remoteUploadsUrl}/${cleanPath}`)
  })
}

app.use('/api/auth', unwrapRouter(authRoutes, 'auth'))
app.use('/api/reading', unwrapRouter(readingRoutes, 'reading'))
app.use('/api/listening', unwrapRouter(listeningRoutes, 'listening'))
app.use('/api/writing', unwrapRouter(writingRoutes, 'writing'))
app.use('/api/speaking', unwrapRouter(speakingRoutes, 'speaking'))
app.use('/api/admin', unwrapRouter(adminRoutes, 'admin'))
app.use('/api/full-test', unwrapRouter(fulltestRoutes, 'full-test'))
app.use('/api/practice', unwrapRouter(practiceRoutes, 'practice'))
app.use('/api/samples', unwrapRouter(samplesRoutes, 'samples'))
app.use('/api/home', unwrapRouter(homeRoutes, 'home'))
app.use('/api/user', unwrapRouter(userRoutes, 'user'))
app.use('/api/stats', unwrapRouter(statsRoutes, 'stats'))
app.use('/api/chatbot', unwrapRouter(chatbotMod, 'chatbot'))
app.use('/api/reports', unwrapRouter(reportsRoutes, 'reports'))
app.use('/api/public-settings', unwrapRouter(publicSettingsRoutes, 'public-settings'))

app.get('/', (req, res) => res.json({ message: 'IELTS App API đang chạy!' }))

// ─── Upload error handler ────────────────────────────────────────────────────
// Lỗi từ multer (vượt size, sai định dạng file) mặc định lọt thành HTML/plain 500,
// khiến frontend chỉ thấy "Lỗi lưu" chung chung. Bắt riêng, trả JSON { message }.
// Mọi lỗi khác giữ nguyên (chuyển tiếp cho error handler mặc định của Express).
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ message: 'File vượt quá dung lượng cho phép' })
    }
    return res.status(400).json({ message: err.message || 'Lỗi tải file' })
  }
  if (err && err.code === 'INVALID_FILE_TYPE') {
    return res.status(400).json({ message: err.message })
  }
  next(err)
})

const PORT = process.env.PORT || 3001
if (require.main === module) {
  const { printDbBanner } = require('./lib/dbInfo')
  printDbBanner('server.js')

  // TC-048: phục hồi job chấm Writing bị bỏ rơi bởi lần restart trước.
  const { startGradingRecovery } = require('./lib/gradingRecovery')
  const prisma = require('./lib/prisma')
  const recovery = startGradingRecovery(prisma)
  const httpServer = require('node:http').createServer(app)
  recovery.ready.then(() => httpServer.listen(PORT, () => console.log(`Server chạy tại http://localhost:${PORT}`)))

  // Không có handler này, cổng đã bị chiếm (vd tiến trình server cũ chưa tắt
  // hẳn) sẽ ném lỗi 'error' không bắt được — trên Windows qua nodemon, thông
  // báo dễ bị chìm/khó nhận biết, khiến tưởng nhầm server mới đã chạy trong
  // khi thực ra request đang rơi vào tiến trình cũ (đã có sự cố thật do việc
  // này: tiến trình cũ trỏ production trả lời thay tiến trình mới trỏ dev).
  httpServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n❌ Cổng ${PORT} đã có tiến trình khác đang dùng — rất có thể là một server cũ chưa tắt hẳn.`)
      console.error(`   Kiểm tra và tắt tiến trình đó trước khi chạy lại (đừng giả định server mới đã chạy đúng).\n`)
    } else {
      console.error('\n❌ Lỗi khởi động server:', err.message, '\n')
    }
    process.exit(1)
  })
}

module.exports = app
