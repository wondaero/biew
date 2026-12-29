/**
 * 스크롤 목록의 줄 '누르기'와 '스크롤'을 구분(2026-12-29 사용자 요청 — 곡 목록에서 줄을 누르면 선곡에 들어가므로,
 * 폰에서 목록을 밀다가 곡이 들어가면 안 된다). 마우스·키보드는 언제나 누르기.
 * 손가락은 아래를 모두 만족해야 누르기:
 *  - 움직임 10px 미만(그 이상이면 미는 것) · 브라우저가 스크롤로 가져가지 않음(pointercancel)
 *  - 누르는 동안 목록이 4px 넘게 움직이지 않음
 *  - 0.5초 안에 뗌(길게 누르고 있으면 망설이거나 미는 중)
 *  - 누르기 0.15초 전까지 목록이 미끄러지고 있지 않았음(관성 스크롤을 멈추려 손을 댄 것은 누르기 아님)
 */
export const TAP_MOVE = 10
export const TAP_SCROLL = 4
export const TAP_HOLD = 500
export const TAP_AFTER_SCROLL = 150

export interface TapInfo {
  pointerType: string
  moved: number
  scrollDelta: number
  held: number
  /** 누른 순간 기준, 마지막 스크롤이 얼마 전이었나(ms). 스크롤이 없었으면 Infinity */
  sinceScroll: number
  cancelled: boolean
}

export function isRealTap(t: TapInfo): boolean {
  if (t.pointerType !== 'touch') return true
  return !t.cancelled && t.moved < TAP_MOVE && Math.abs(t.scrollDelta) <= TAP_SCROLL && t.held < TAP_HOLD && t.sinceScroll >= TAP_AFTER_SCROLL
}

/** 목록(스크롤 상자)에 붙여 쓴다: down/move/cancel 은 목록에, scroll 도 목록에, accept() 는 줄 click 에서 */
export function createTapGuard(box: () => HTMLElement | null | undefined, now: () => number = () => performance.now()) {
  let lastScroll = -Infinity
  let p: { type: string; x: number; y: number; t: number; top: number; moved: number; since: number; cancelled: boolean } | null = null
  return {
    onScroll() { lastScroll = now() },
    onDown(e: PointerEvent) {
      const t = now()
      p = { type: e.pointerType, x: e.clientX, y: e.clientY, t, top: box()?.scrollTop ?? 0, moved: 0, since: t - lastScroll, cancelled: false }
    },
    onMove(e: PointerEvent) {
      if (p) p.moved = Math.max(p.moved, Math.hypot(e.clientX - p.x, e.clientY - p.y))
    },
    onCancel() { if (p) p.cancelled = true },
    /** 줄 click 에서 — 누르기로 볼지. 앞선 pointerdown 이 없으면(키보드 Enter 등) 누르기 */
    accept(): boolean {
      const q = p
      p = null
      if (!q) return true
      return isRealTap({ pointerType: q.type, moved: q.moved, scrollDelta: (box()?.scrollTop ?? 0) - q.top, held: now() - q.t, sinceScroll: q.since, cancelled: q.cancelled })
    },
  }
}
