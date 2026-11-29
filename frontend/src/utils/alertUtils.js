let toastHandler = null

export function registerAlertHandler(handler) {
  toastHandler = typeof handler === 'function' ? handler : null
}

/**
 * Unified Alert Utility
 * Tự động chuyển tiếp sang ToastProvider (thông báo nổi góc trên-phải) khi đã mount;
 * chỉ fallback về window.alert() trong môi trường độc lập không có ToastProvider.
 *
 * @param {string|object} message - Nội dung thông báo hoặc đối tượng lỗi (Error, AxiosError)
 * @param {'info' | 'success' | 'error' | 'warning'} [type='info'] - Phân loại thông báo
 */
export const showAlert = (message, type = 'info') => {
  if (typeof window === 'undefined' || !message) return

  let text = ''
  if (typeof message === 'string') {
    text = message
  } else if (typeof message === 'object') {
    text = message.response?.data?.message || message.message || JSON.stringify(message)
  } else {
    text = String(message)
  }

  if (toastHandler) {
    toastHandler(text, type)
    return
  }

  if (typeof window.alert === 'function') {
    window.alert(text)
  }
}

showAlert.success = (msg) => showAlert(msg, 'success')
showAlert.error = (msg) => showAlert(msg, 'error')
showAlert.warning = (msg) => showAlert(msg, 'warning')
showAlert.info = (msg) => showAlert(msg, 'info')

export default showAlert
