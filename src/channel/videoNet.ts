/**
 * 인터넷 송출의 영상 신호 규칙(2026-12-18 사용자 결정 — 순수 함수, tests/videoNet.test.ts).
 * 파일은 넣은 PC 에만. 재생 조작은 리모컨 이상 누구나 신호로 → 파일 가진 PC 가 '지금 송출 중인 그 영상'일 때만 실행.
 * 상태는 파일 가진 PC 가 알리고, 다른 기기는 받아서 "재생 중 0:42 / 3:10" 표시.
 */
import type { LiveState } from '@shared/types'
import { onAir } from '@/live/nav'
import { isVideoSlide, videoIdOf } from '@shared/video'
import type { VideoCmd, VideoStatus } from '@/media/video'

const CMDS = new Set<string>(['play', 'pause', 'restart'])

/** 받은 재생 신호를 이 PC 가 따를지 — 파일이 있고, BLANK 아니고, 지금 송출 중인(FREEZE 면 고정된) 장이 그 영상일 때만 */
export function acceptVideoRemote(state: LiveState | null | undefined, id: unknown, cmd: unknown, hasFile: (id: string) => boolean): cmd is VideoCmd {
  if (typeof id !== 'string' || typeof cmd !== 'string' || !CMDS.has(cmd) || !hasFile(id) || !state) return false
  const a = onAir(state)
  return !a.blank && isVideoSlide(a.text) && videoIdOf(a.text) === id
}

/** 다른 기기가 알린 상태 → 표시용(내게 파일이 있으면 내 송출 창이 원본이라 무시). 숫자는 검사 — 알림 내용은 누구나 보낼 수 있음 */
export function parseVideoStatus(m: unknown, hasFile: (id: string) => boolean): VideoStatus | null {
  if (!m || typeof m !== 'object') return null
  const o = m as Record<string, unknown>
  if (typeof o.id !== 'string' || !o.id || hasFile(o.id)) return null
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x < 1e7 ? x : 0)
  return { id: o.id, playing: o.playing === true, t: num(o.t), dur: num(o.dur), ended: o.ended === true, blocked: o.blocked === true }
}

/** 내 송출 창 상태를 인터넷으로 보낼지 — 재생·끝남·소리 막힘이 바뀌면 바로, 같으면 1초에 한 번까지 */
export function forwardGate(gapMs = 1000) {
  let lastKey = ''
  let lastAt = -Infinity
  return (s: VideoStatus, now: number): boolean => {
    const key = `${s.id}|${s.playing}|${s.ended}|${s.blocked}`
    if (key === lastKey && now - lastAt < gapMs) return false
    lastKey = key; lastAt = now
    return true
  }
}
