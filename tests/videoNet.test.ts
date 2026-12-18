import { describe, it, expect } from 'vitest'
import { acceptVideoRemote, parseVideoStatus, forwardGate } from '../src/channel/videoNet'
import { emptyLiveState, type LiveState } from '../shared/types'
import { videoSlide } from '../shared/video'

const st = (over: Partial<LiveState> = {}): LiveState => ({
  ...emptyLiveState('t'),
  setlist: [
    { key: 'a', songId: 's', title: 'Lorem', slides: ['Lorem ipsum'] },
    { key: 'v', songId: 'video', title: 'clip', slides: [videoSlide('V1')] },
  ],
  itemIndex: 1, slideIndex: 0, ...over,
})
const has = (id: string) => id === 'V1'

describe('acceptVideoRemote', () => {
  it('파일 있고 송출 중인 그 영상이면 따름', () => {
    expect(acceptVideoRemote(st(), 'V1', 'play', has)).toBe(true)
    expect(acceptVideoRemote(st(), 'V1', 'restart', has)).toBe(true)
  })
  it('다른 장·BLANK·대기·파일 없음·이상한 명령은 무시', () => {
    expect(acceptVideoRemote(st({ itemIndex: 0 }), 'V1', 'play', has)).toBe(false)
    expect(acceptVideoRemote(st({ blank: true }), 'V1', 'play', has)).toBe(false)
    expect(acceptVideoRemote(st({ slideIndex: -1 }), 'V1', 'play', has)).toBe(false)
    expect(acceptVideoRemote(st(), 'V2', 'play', has)).toBe(false)
    expect(acceptVideoRemote(st(), 'V1', 'delete', has)).toBe(false)
    expect(acceptVideoRemote(st(), 3, 'play', has)).toBe(false)
    expect(acceptVideoRemote(null, 'V1', 'play', has)).toBe(false)
  })
  it('FREEZE 면 고정된 장 기준', () => {
    const s = st({ itemIndex: 0, frozen: { itemIndex: 1, slideIndex: 0, text: videoSlide('V1') } as LiveState['frozen'] })
    expect(acceptVideoRemote(s, 'V1', 'pause', has)).toBe(true)
  })
})

describe('parseVideoStatus', () => {
  it('파일 없는 기기만 받고 숫자 검사', () => {
    expect(parseVideoStatus({ id: 'V2', playing: true, t: 42, dur: 190, ended: false, blocked: false }, has))
      .toEqual({ id: 'V2', playing: true, t: 42, dur: 190, ended: false, blocked: false })
    expect(parseVideoStatus({ id: 'V1', playing: true, t: 1, dur: 2 }, has)).toBeNull() // 내 파일 → 내 송출 창이 원본
    expect(parseVideoStatus({ id: 'V2', playing: 'yes', t: -5, dur: NaN }, has)).toEqual({ id: 'V2', playing: false, t: 0, dur: 0, ended: false, blocked: false })
    expect(parseVideoStatus(null, has)).toBeNull()
  })
})

describe('forwardGate', () => {
  it('상태가 바뀌면 바로, 같으면 1초에 한 번', () => {
    const g = forwardGate()
    const s = { id: 'V1', playing: true, t: 0, dur: 9, ended: false, blocked: false }
    expect(g(s, 0)).toBe(true)
    expect(g({ ...s, t: 0.5 }, 500)).toBe(false)
    expect(g({ ...s, t: 1 }, 1000)).toBe(true)
    expect(g({ ...s, playing: false }, 1100)).toBe(true)
  })
})
