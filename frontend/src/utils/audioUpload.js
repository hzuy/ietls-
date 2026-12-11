import api from './axios'

/**
 * Tải file audio lên bằng cơ chế Signed Direct-to-Cloudinary Upload để vượt giới hạn
 * 4,5 MB của Vercel Serverless Functions (hỗ trợ file MP3/M4A lên tới 50 MB).
 *
 * Nếu backend chưa cấu hình Cloudinary (môi trường local không dùng cloud), tự động
 * quay về endpoint multipart truyền thống (`fallbackUpload`).
 */
export async function uploadAudioFileDirect(file, { signatureEndpoint, fallbackUpload }) {
  if (!file) throw new Error('Chưa chọn file audio')
  if (typeof file.size === 'number' && file.size > 0 && file.size < 4096) {
    throw new Error('File audio quá nhỏ hoặc bị hỏng (dung lượng dưới 4KB). Vui lòng chọn file audio hợp lệ.')
  }

  let sigData = null
  try {
    const res = await api.post(signatureEndpoint)
    sigData = res?.data ?? null
  } catch (err) {
    const status = err?.response?.status
    // Chỉ fallback khi endpoint signature chưa tồn tại (404/405); lỗi 401/403 phải báo thẳng.
    if (status && status !== 404 && status !== 405) {
      throw err
    }
  }

  if (sigData?.direct && sigData.uploadUrl) {
    const cloudFd = new FormData()
    cloudFd.append('file', file)
    cloudFd.append('api_key', sigData.apiKey)
    cloudFd.append('timestamp', String(sigData.timestamp))
    cloudFd.append('signature', sigData.signature)
    cloudFd.append('folder', sigData.folder)

    const cloudRes = await fetch(sigData.uploadUrl, {
      method: 'POST',
      body: cloudFd,
    })

    const cloudJson = await cloudRes.json().catch(() => ({}))
    if (!cloudRes.ok || !cloudJson?.secure_url) {
      const msg = cloudJson?.error?.message || `Upload audio lên Cloudinary thất bại (HTTP ${cloudRes.status})`
      throw new Error(msg)
    }

    return {
      url: cloudJson.secure_url,
      audioUrl: cloudJson.secure_url,
      filename: cloudJson.public_id || file.name,
    }
  }

  const fd = new FormData()
  fd.append('audio', file)
  const fallbackRes = await fallbackUpload(fd)
  const resolvedUrl = fallbackRes?.audioUrl || fallbackRes?.url
  return {
    url: resolvedUrl,
    audioUrl: resolvedUrl,
    filename: fallbackRes?.filename || file.name,
  }
}
