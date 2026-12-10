let vercelWaitUntil = null
try {
  ({ waitUntil: vercelWaitUntil } = require('@vercel/functions'))
} catch {
  // @vercel/functions không có sẵn ở môi trường ngoài Vercel — chạy fire-and-forget bình thường
}

/**
 * Chạy tác vụ nền sau khi HTTP response đã trả về.
 * Trên Vercel Fluid Compute, đăng ký promise với `waitUntil` để runtime giữ
 * function sống cho tới khi tác vụ chấm AI nền hoàn tất.
 */
function runBackground(promise, onError) {
  const safe = Promise.resolve(promise).catch((err) => {
    if (typeof onError === 'function') onError(err)
  })
  if (process.env.VERCEL && typeof vercelWaitUntil === 'function') {
    vercelWaitUntil(safe)
  }
  return safe
}

module.exports = { runBackground }
