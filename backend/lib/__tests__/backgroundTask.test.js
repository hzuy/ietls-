import { describe, it, expect, vi, afterEach } from 'vitest'
import { runBackground } from '../backgroundTask'

describe('runBackground', () => {
  afterEach(() => {
    delete process.env.VERCEL
  })

  it('resolves background promise normally outside Vercel', async () => {
    const onError = vi.fn()
    const result = await runBackground(Promise.resolve('ok'), onError)
    expect(result).toBe('ok')
    expect(onError).not.toHaveBeenCalled()
  })

  it('catches errors and forwards to onError handler', async () => {
    const onError = vi.fn()
    const err = new Error('boom')
    await runBackground(Promise.reject(err), onError)
    expect(onError).toHaveBeenCalledWith(err)
  })
})
