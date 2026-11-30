/**
 * 인터넷이 끊긴 동안 이 PC 와 다른 기기(리모컨 등)가 둘 다 상태를 바꿨을 때, 둘이 어떻게 다른지(2026-11-30 사용자 결정).
 * 다시 연결되면 송출 위치만이 아니라 선곡 전체(곡 추가·빠짐·가사·순서)·BLANK·FREEZE·출력 설정까지 비교한다.
 * 화면에 보이는 것은 곡 제목과 위치뿐 — 가사 본문은 넣지 않는다.
 */
import type { LiveState, SetlistItem } from './types'
import { withoutEnd, posLabel } from './endSlide'

type S = Pick<LiveState, 'setlist' | 'itemIndex' | 'slideIndex' | 'blank' | 'frozen' | 'style'>

/** 키 순서와 상관없이 같은 값이면 같은 글 */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v ?? null)
}

const slidesOf = (it: SetlistItem) => stable(withoutEnd(it.slides))

/** version·origin 을 빼고 내용이 같은지 */
export function sameContent(a: S, b: S): boolean {
  return describeDiff(a, b).length === 0
}

function names(items: SetlistItem[]): string {
  const t = items.map((i) => `「${i.title}」`)
  return t.length > 3 ? `${t.slice(0, 3).join(', ')} 외 ${t.length - 3}곡` : t.join(', ')
}

function where(s: S): string {
  const it = s.setlist[s.itemIndex]
  if (!it || s.slideIndex < 0) return '송출 대기'
  return `「${it.title}」 ${posLabel(it.slides, s.slideIndex)}`
}

function frozenLabel(s: S): string {
  const f = s.frozen
  if (!f) return '꺼짐'
  const it = s.setlist[f.itemIndex]
  return it && f.slideIndex >= 0 ? `켜짐(「${it.title}」 ${posLabel(it.slides, f.slideIndex)})` : '켜짐'
}

/** 이 PC(local)와 서버(server)가 다른 점. 같으면 빈 배열 */
export function describeDiff(local: S, server: S): string[] {
  const out: string[] = []
  const lk = new Map(local.setlist.map((i) => [i.key, i]))
  const sk = new Map(server.setlist.map((i) => [i.key, i]))
  const onlyServer = server.setlist.filter((i) => !lk.has(i.key))
  const onlyLocal = local.setlist.filter((i) => !sk.has(i.key))
  const changed = local.setlist.filter((i) => {
    const o = sk.get(i.key)
    return o && (slidesOf(o) !== slidesOf(i) || o.title !== i.title)
  })
  if (onlyServer.length) out.push(`서버에만 있는 곡: ${names(onlyServer)}`)
  if (onlyLocal.length) out.push(`이 PC 에만 있는 곡: ${names(onlyLocal)}`)
  if (changed.length) out.push(`가사(장)가 다른 곡: ${names(changed)}`)
  const lOrder = local.setlist.filter((i) => sk.has(i.key)).map((i) => i.key).join('|')
  const sOrder = server.setlist.filter((i) => lk.has(i.key)).map((i) => i.key).join('|')
  if (lOrder !== sOrder) out.push('곡 순서가 다름')
  const lw = where(local), sw = where(server)
  // 같은 곡(항목 key)의 같은 장이면 같은 위치 — 앞에 곡이 늘어 번호(itemIndex)만 달라진 것은 차이가 아니다
  const at = (x: S) => (x.slideIndex < 0 ? 'idle' : `${x.setlist[x.itemIndex]?.key}#${x.slideIndex}`)
  if (at(local) !== at(server) || lw !== sw) out.push(`송출 위치 — 이 PC: ${lw} · 서버: ${sw}`)
  if (!!local.blank !== !!server.blank) out.push(`BLANK — 이 PC: ${local.blank ? '켜짐' : '꺼짐'} · 서버: ${server.blank ? '켜짐' : '꺼짐'}`)
  if (stable(local.frozen ?? null) !== stable(server.frozen ?? null)) out.push(`FREEZE — 이 PC: ${frozenLabel(local)} · 서버: ${frozenLabel(server)}`)
  if (stable(local.style) !== stable(server.style)) out.push('출력 설정이 다름')
  return out
}
