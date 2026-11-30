import { describe, it, expect } from 'vitest'
import { describeDiff, sameContent } from '../shared/stateDiff'
import { DEFAULT_STYLE } from '../shared/types'
import { END_SLIDE } from '../shared/endSlide'

const song = (key: string, title: string, slides: string[]) => ({ key, songId: 's-' + title, title, slides: [...slides, END_SLIDE] })
const base = () => ({
  setlist: [song('a', 'Lorem', ['A1', 'A2']), song('b', 'Ipsum', ['B1'])],
  itemIndex: 0, slideIndex: 1, blank: false, frozen: null, style: { ...DEFAULT_STYLE },
})

describe('다시 연결될 때 이 PC ↔ 서버 비교', () => {
  it('내용이 같으면 다른 점 없음(version·origin·키 순서 무시)', () => {
    const a = base(), b = { ...base(), style: Object.fromEntries(Object.entries(DEFAULT_STYLE).reverse()) as typeof DEFAULT_STYLE }
    expect(sameContent(a, b)).toBe(true)
  })
  it('송출 위치만 다름', () => {
    const s = { ...base(), slideIndex: 0 }
    expect(describeDiff(base(), s)).toEqual(['송출 위치 — 이 PC: 「Lorem」 2/2 · 서버: 「Lorem」 1/2'])
  })
  it('곡 추가·빠짐·가사·순서 모두 잡음', () => {
    const local = base()
    const server = base()
    server.setlist = [song('b', 'Ipsum', ['B1', 'B2']), song('a', 'Lorem', ['A1', 'A2']), song('c', 'Dolor', ['C1'])]
    local.setlist.push(song('d', 'Amet', ['D1']))
    server.itemIndex = 1
    const d = describeDiff(local, server)
    expect(d).toContain('서버에만 있는 곡: 「Dolor」')
    expect(d).toContain('이 PC 에만 있는 곡: 「Amet」')
    expect(d).toContain('가사(장)가 다른 곡: 「Ipsum」')
    expect(d).toContain('곡 순서가 다름')
    expect(d.some((x) => x.startsWith('송출 위치'))).toBe(false) // 같은 곡 같은 장
  })
  it('BLANK·FREEZE·출력 설정·송출 대기', () => {
    const s = { ...base(), blank: true, slideIndex: -1, frozen: { itemIndex: 0, slideIndex: 0, blank: false, text: 'A1' }, style: { ...DEFAULT_STYLE, topMargin: 9 } }
    const d = describeDiff(base(), s)
    expect(d).toContain('송출 위치 — 이 PC: 「Lorem」 2/2 · 서버: 송출 대기')
    expect(d).toContain('BLANK — 이 PC: 꺼짐 · 서버: 켜짐')
    expect(d).toContain('FREEZE — 이 PC: 꺼짐 · 서버: 켜짐(「Lorem」 1/2)')
    expect(d).toContain('출력 설정이 다름')
  })
  it('곡 끝 빈 장 유무는 차이로 보지 않음', () => {
    const s = base()
    s.setlist[0]!.slides = ['A1', 'A2']
    expect(sameContent(base(), s)).toBe(true)
  })
})
