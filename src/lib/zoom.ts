/**
 * 화면 확대 막기(2026-12-29 사용자 요청 — "막 확대된다").
 *  - 원인 1: iOS 사파리는 글자가 16px 보다 작은 입력칸을 누르면 저절로 확대 → viewport 에 maximum-scale=1.
 *    (iOS 는 이 값을 '저절로 확대'에만 지키고 손가락 확대는 계속 허용 — 그래서 보기 화면에도 iOS 면 넣는다)
 *  - 원인 2: 버튼 두 번 빨리 누르기 확대 → style.css 의 touch-action: manipulation(손가락 확대·스크롤은 그대로).
 *  - 손가락 두 개 확대: **컨트롤러·리모컨·홈·송출 창만 막고, 보기 화면(/번호 — 성도가 폰으로 가사 읽는 곳)은 둔다**
 *    (눈이 불편한 분은 확대해서 읽어야 함). 안드로이드는 user-scalable=no 를 지키지만 iOS 는 무시하므로
 *    iOS 는 gesturestart·두 손가락 touchmove 를 막는다.
 */
export const isIOS = (ua = navigator.userAgent, touch = navigator.maxTouchPoints ?? 0): boolean =>
  /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && touch > 1)

/** 보기 화면(확대 허용)인지 — /123456, 예전 /view/ABC123 */
export const isViewerPath = (path: string): boolean => /^\/\d{6}\/?$/.test(path) || /^\/view\//.test(path)

export function viewportContent(path: string, ios: boolean): string {
  const base = 'width=device-width, initial-scale=1'
  if (!isViewerPath(path)) return `${base}, maximum-scale=1, user-scalable=no`
  return ios ? `${base}, maximum-scale=1` : base // iOS: 저절로 확대만 막음(손가락 확대는 iOS 가 계속 허용)
}

let locked = false
const stop = (e: Event) => e.preventDefault()
const twoFinger = (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault() }

/** 주소가 바뀔 때마다 부른다 */
export function applyZoomPolicy(path: string) {
  const ios = isIOS()
  const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]')
  if (meta) meta.content = viewportContent(path, ios)
  const lock = ios && !isViewerPath(path)
  if (lock === locked) return
  locked = lock
  const op = lock ? 'addEventListener' : 'removeEventListener'
  for (const t of ['gesturestart', 'gesturechange']) document[op](t, stop as EventListener, { passive: false } as AddEventListenerOptions)
  document[op]('touchmove', twoFinger as EventListener, { passive: false } as AddEventListenerOptions)
}
