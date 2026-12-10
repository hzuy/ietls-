import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'

/**
 * useBrowserHistoryGuard — Chặn thao tác nhấn nút Back (<) hoặc Alt+Left Arrow
 * trên trình duyệt khi đang làm bài thi.
 *
 * Thay vì dùng window.confirm (blocking native dialog), hook này trả về
 * { showModal, stay, leave } để caller tự render React Modal đẹp hơn.
 *
 * @param {boolean} enabled — Chỉ kích hoạt khi bài thi đang trong tiến trình làm bài.
 * @param {() => void} [onBeforeExit] — Callback chạy đồng bộ để lưu nháp trước khi rời đi.
 * @param {string} [defaultFallbackPath='/full-test'] — Đường dẫn mặc định khi cần fallback an toàn.
 * @returns {{ showModal: boolean, stay: () => void, leave: (targetPath?: string) => void }}
 */
/**
 * Kiểm tra xem trang có vừa được F5 / reload qua Navigation Timing API không
 */
function isPageReloaded() {
  try {
    const navEntry = window.performance?.getEntriesByType?.('navigation')?.[0]
    if (navEntry && navEntry.type) return navEntry.type === 'reload'
    return window.performance?.navigation?.type === 1
  } catch {
    return false
  }
}

/**
 * Kiểm tra xem đây có phải entry đầu tiên trong session (link trực tiếp, tab mới)
 */
function isDirectOrFirstEntry(capturedIdx) {
  if (window.history.length <= 2) return true
  const routerIdx = capturedIdx !== undefined ? capturedIdx : window.history.state?.idx
  if (routerIdx == null || routerIdx <= 0) return true
  return false
}

export function useBrowserHistoryGuard(enabled, onBeforeExit, defaultFallbackPath = '/full-test') {
  const navigate = useNavigate()
  const [showModal, setShowModal] = useState(false)
  const isExitingRef = useRef(false)
  const handlePopStateRef = useRef(null)
  const initialRouterIdxRef = useRef(undefined)
  const onBeforeExitRef = useRef(onBeforeExit)
  // Sync ref mỗi render để không cần đưa vào deps effect
  useEffect(() => {
    onBeforeExitRef.current = onBeforeExit
  })

  useEffect(() => {
    if (!enabled) return

    isExitingRef.current = false
    const currentState = window.history.state && typeof window.history.state === 'object' ? window.history.state : null
    if (initialRouterIdxRef.current === undefined) {
      initialRouterIdxRef.current = currentState?.idx
    }

    const pushSentinel = () => {
      const baseState = window.history.state && typeof window.history.state === 'object' ? window.history.state : {}
      window.history.pushState({ ...baseState, __examGuardSentinel: true }, '', window.location.href)
    }

    // Đẩy một entry sentinel vào history để bắt sự kiện popstate
    pushSentinel()

    // Chromium (Chrome/Brave) có cơ chế "History Manipulation Intervention":
    // entry pushState trước khi user tương tác có thể bị bỏ qua khi bấm Back (<).
    // Khi trang mở chưa có userActivation, làm mới sentinel ngay ở tương tác đầu tiên.
    const needsActivationRefresh = Boolean(
      typeof navigator !== 'undefined' &&
      navigator.userActivation &&
      !navigator.userActivation.hasBeenActive
    )
    let activated = false
    const handleFirstInteraction = () => {
      if (activated || isExitingRef.current) return
      activated = true
      pushSentinel()
      window.removeEventListener('pointerdown', handleFirstInteraction, true)
      window.removeEventListener('keydown', handleFirstInteraction, true)
    }
    if (needsActivationRefresh) {
      window.addEventListener('pointerdown', handleFirstInteraction, true)
      window.addEventListener('keydown', handleFirstInteraction, true)
    }

    const handlePopState = () => {
      // Nếu đang trong quá trình chủ động thoát (kích hoạt bởi leave), bỏ qua hoàn toàn popstate
      if (isExitingRef.current) return

      // Chèn lại sentinel ngay lập tức để giữ URL hiện tại trong lúc modal hiện
      pushSentinel()
      // Lưu nháp ngay khi phát hiện ý định thoát (trước khi user xác nhận)
      try { onBeforeExitRef.current?.() } catch { /* lỗi lưu không chặn modal */ }
      setShowModal(true)
    }

    handlePopStateRef.current = handlePopState
    window.addEventListener('popstate', handlePopState)
    return () => {
      window.removeEventListener('popstate', handlePopState)
      if (needsActivationRefresh) {
        window.removeEventListener('pointerdown', handleFirstInteraction, true)
        window.removeEventListener('keydown', handleFirstInteraction, true)
      }
    }
  }, [enabled])

  // Ở lại: đóng modal, tiếp tục làm bài
  const stay = useCallback(() => {
    setShowModal(false)
  }, [])

  // Thoát: đánh dấu cờ thoát, gỡ listener, lưu nháp, đóng modal và phân luồng điều hướng dứt điểm
  const leave = useCallback((targetPath) => {
    // 1. Đánh dấu ngay cờ bypass để các popstate tiếp theo (do history.go kích hoạt) bị bỏ qua
    isExitingRef.current = true
    // 2. Gỡ bỏ listener trên window ngay lập tức
    if (handlePopStateRef.current) {
      window.removeEventListener('popstate', handlePopStateRef.current)
    }
    // 3. Đảm bảo bản nháp mới nhất được lưu trước khi rời phòng thi
    try { onBeforeExitRef.current?.() } catch { /* lỗi lưu không chặn điều hướng */ }
    // 4. Đóng modal
    setShowModal(false)

    // 5. Phân luồng điều hướng dứt điểm cho nút Back trình duyệt:
    const destination = targetPath || defaultFallbackPath || '/full-test'

    // Nếu vừa F5 reload, stack không đủ sâu/direct link, hoặc có targetPath:
    // history.go(-2) sẽ làm kẹt thí sinh trong phòng thi -> navigate replace dứt điểm
    if (isPageReloaded() || isDirectOrFirstEntry(initialRouterIdxRef.current) || Boolean(targetPath)) {
      navigate(destination, { replace: true })
    } else {
      // Stack đủ sâu (> 2) và không phải reload: lùi 2 bước để vượt qua sentinel về đúng trang trước khi vào thi
      window.history.go(-2)
    }
  }, [navigate, defaultFallbackPath])

  // Mở/đóng modal chủ động từ UI (ví dụ nút Header Back) — tự động lưu nháp khi mở
  const setShowExitModal = useCallback((val) => {
    if (val) {
      try { onBeforeExitRef.current?.() } catch { /* lỗi lưu không chặn modal */ }
    }
    setShowModal(val)
  }, [])

  return { showModal, setShowModal, setShowExitModal, stay, leave }
}

