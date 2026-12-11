import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import api from './axios'
import { uploadAudioFileDirect } from './audioUpload'

describe('uploadAudioFileDirect', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('uploads large MP3/M4A directly to Cloudinary when signature endpoint returns direct: true', async () => {
    vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: {
        direct: true,
        cloudName: 'demo',
        apiKey: 'pub-key',
        timestamp: 1700000000,
        signature: 'signed-hash',
        folder: 'ielts-app/audio',
        uploadUrl: 'https://api.cloudinary.com/v1_1/demo/video/upload',
      },
    })

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        secure_url: 'https://res.cloudinary.com/demo/video/upload/v1/ielts-app/audio/test.m4a',
        public_id: 'ielts-app/audio/test',
      }),
    })
    global.fetch = fetchMock

    const fallbackUpload = vi.fn()
    const file = new File([new Uint8Array(8192)], 'section1.m4a', { type: 'audio/x-m4a' })

    const res = await uploadAudioFileDirect(file, {
      signatureEndpoint: '/admin/upload-audio/signature',
      fallbackUpload,
    })

    expect(api.post).toHaveBeenCalledWith('/admin/upload-audio/signature')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.cloudinary.com/v1_1/demo/video/upload')
    expect(fallbackUpload).not.toHaveBeenCalled()
    expect(res).toEqual({
      url: 'https://res.cloudinary.com/demo/video/upload/v1/ielts-app/audio/test.m4a',
      audioUrl: 'https://res.cloudinary.com/demo/video/upload/v1/ielts-app/audio/test.m4a',
      filename: 'ielts-app/audio/test',
    })
  })

  it('falls back to legacy multipart upload when Cloudinary is not configured (direct: false)', async () => {
    vi.spyOn(api, 'post').mockResolvedValueOnce({ data: { direct: false } })
    const fallbackUpload = vi.fn().mockResolvedValueOnce({
      audioUrl: '/uploads/audio/local.mp3',
      filename: 'local.mp3',
    })
    const file = new File([new Uint8Array(8192)], 'section1.mp3', { type: 'audio/mpeg' })

    const res = await uploadAudioFileDirect(file, {
      signatureEndpoint: '/admin/upload-audio/signature',
      fallbackUpload,
    })

    expect(fallbackUpload).toHaveBeenCalledTimes(1)
    expect(res.audioUrl).toBe('/uploads/audio/local.mp3')
    expect(res.url).toBe('/uploads/audio/local.mp3')
  })

  it('rejects files smaller than 4KB before hitting network', async () => {
    const postSpy = vi.spyOn(api, 'post')
    const tiny = new File([new Uint8Array(100)], 'broken.mp3', { type: 'audio/mpeg' })

    await expect(
      uploadAudioFileDirect(tiny, {
        signatureEndpoint: '/admin/upload-audio/signature',
        fallbackUpload: vi.fn(),
      })
    ).rejects.toThrow(/4KB/)
    expect(postSpy).not.toHaveBeenCalled()
  })
})
