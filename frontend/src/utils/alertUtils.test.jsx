import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { ToastProvider } from '../context/ToastContext'
import { showAlert, registerAlertHandler } from './alertUtils'

describe('alertUtils + ToastProvider bridge', () => {
  afterEach(() => {
    registerAlertHandler(null)
    vi.restoreAllMocks()
  })

  it('routes showAlert calls to ToastProvider instead of window.alert when mounted', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    render(
      <ToastProvider>
        <div>App</div>
      </ToastProvider>
    )

    act(() => {
      showAlert.error('Thiếu thông tin bắt buộc')
      showAlert.warning('Cảnh báo nhẹ')
      showAlert.success('Đã lưu')
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('Thiếu thông tin bắt buộc')
    expect(screen.getByText('Cảnh báo nhẹ')).toBeInTheDocument()
    expect(screen.getByText('Đã lưu')).toBeInTheDocument()
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('falls back to window.alert when no ToastProvider is mounted', () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    showAlert('Thông báo fallback')
    expect(alertSpy).toHaveBeenCalledWith('Thông báo fallback')
  })
})
