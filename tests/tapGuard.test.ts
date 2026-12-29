import { describe, it, expect } from 'vitest'
import { isRealTap, createTapGuard } from '../src/lib/tapGuard'

const base = { pointerType: 'touch', moved: 0, scrollDelta: 0, held: 100, sinceScroll: Infinity, cancelled: false }
describe('isRealTap', () => {
  it('가볍게 탭 = 누르기', () => expect(isRealTap(base)).toBe(true))
  it('마우스는 언제나 누르기', () => expect(isRealTap({ ...base, pointerType: 'mouse', moved: 50, scrollDelta: 30 })).toBe(true))
  it('10px 이상 밀면 아님', () => expect(isRealTap({ ...base, moved: 12 })).toBe(false))
  it('목록이 움직였으면 아님', () => expect(isRealTap({ ...base, scrollDelta: -20 })).toBe(false))
  it('길게 누르면 아님', () => expect(isRealTap({ ...base, held: 700 })).toBe(false))
  it('관성 스크롤 멈추려 손 댄 것은 아님', () => expect(isRealTap({ ...base, sinceScroll: 60 })).toBe(false))
  it('스크롤이 멈추고 조금 지나면 누르기', () => expect(isRealTap({ ...base, sinceScroll: 400 })).toBe(true))
  it('브라우저가 스크롤로 가져가면 아님', () => expect(isRealTap({ ...base, cancelled: true })).toBe(false))
})

describe('createTapGuard', () => {
  const ev = (x: number, y: number, pointerType = 'touch') => ({ clientX: x, clientY: y, pointerType }) as PointerEvent
  it('흐름: 스크롤 직후 탭은 거절, 시간이 지나면 허용, pointerdown 없으면 허용', () => {
    let t = 0
    const box = { scrollTop: 0 } as HTMLElement
    const g = createTapGuard(() => box, () => t)
    expect(g.accept()).toBe(true) // 키보드
    t = 1000; g.onScroll(); t = 1050; g.onDown(ev(5, 5)); t = 1100
    expect(g.accept()).toBe(false)
    t = 2000; g.onDown(ev(5, 5)); g.onMove(ev(7, 8)); t = 2080
    expect(g.accept()).toBe(true)
    t = 3000; g.onDown(ev(5, 5)); box.scrollTop = 40; t = 3100
    expect(g.accept()).toBe(false)
  })
})
