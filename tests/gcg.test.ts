import { describe, it, expect } from 'vitest'
import { Buffer } from 'node:buffer'
import iconv from 'iconv-lite'
import { parseGcg } from '../shared/gcg/parse'
import { decodeFileName } from '../shared/gcg/filename'
import { buildGcg, encodeBox, encodeSlide, encodePerChar, thumb } from '../scripts/make-fixture'

describe('parseGcg — 글 상자 모델', () => {
  const join = (...ps: Uint8Array[]) => { const b = new Uint8Array(ps.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of ps) { b.set(p, o); o += p.length } return b }
  const noise = (n: number, seed: number) => new Uint8Array(n).map((_, k) => (k * 37 + seed) & 0xff)
  /** 화면마다 상자 하나 */
  const file = (...ps: Uint8Array[]) => join(buildGcg([]), ...ps.flatMap((p, k) => [p, thumb(k)]))

  it('장을 순서대로, 앞뒤 빈 줄은 trim', () => {
    const slides = ['Lorem ipsum\ndolor sit', 'Amet consectetur']
    const r = parseGcg(buildGcg(slides))
    expect(r.hasMagic).toBe(true)
    expect(r.slides).toEqual(slides)
    expect([r.boxes, r.fallback, r.orphans]).toEqual([2, 0, 0])
  })
  it('연속 중복 장은 유지', () => {
    expect(parseGcg(buildGcg(['Lorem', 'Lorem', 'Ipsum'])).slides).toEqual(['Lorem', 'Lorem', 'Ipsum'])
  })
  it('한글(BMP)', () => {
    expect(parseGcg(buildGcg(['가나다\n라마바'])).slides).toEqual(['가나다\n라마바'])
  })
  it('빈 상자(줄바꿈·공백만)는 emptyBlocks', () => {
    const r = parseGcg(file(encodeBox('\n  \n\n')))
    expect(r.slides).toEqual([])
    expect(r.emptyBlocks).toBe(1)
  })
  it('첫 글자(서식 묶음이 붙음)를 버리지 않음 — 예전 파서는 "줄 앞 한 글자 잘림"', () => {
    const d = file(encodeBox('Lorem ipsum\ndolor'))
    expect(parseGcg(d).slides).toEqual(['Lorem ipsum\ndolor'])
    expect(parseGcg(d, { legacy: true }).slides).toEqual(['orem ipsum\ndolor'])
  })
  it('글자마다 서식이 다른 상자 — 예전 파서는 통째로 빠뜨림', () => {
    const d = file(encodeBox('Amet'), encodePerChar('\nLorem ipsum\ndolor\n'), encodeBox('Sed do'))
    expect(parseGcg(d).slides).toEqual(['Amet', 'Lorem ipsum\ndolor', 'Sed do'])
    expect(parseGcg(d, { legacy: true }).slides).toEqual(['met', 'ed do'])
  })
  it('장 안에서 서식이 바뀌어도 한 장 — 예전 파서는 두 장으로 쪼갬', () => {
    const t = '(Lorem)\nipsum dolor sit'
    const styles = [...t].map((_, k) => (k === 7 ? 2 : 0)) // 줄바꿈 하나만 다른 서식(실제 파일 모양)
    const d = file(encodeBox(t, { styles }))
    expect(parseGcg(d).slides).toEqual([t])
    expect(parseGcg(d, { legacy: true }).slides).toEqual(['Lorem)', 'ipsum dolor sit'])
  })
  it('b 값이 1·a±1 이 아니어도(같은 값 고정) 읽음', () => {
    const t = 'Lorem ipsum'
    const d = file(encodeBox(t, { styles: [...t].map((_, k) => 32 + k), bs: [...t].map(() => 33), styleLen: 38 }))
    expect(parseGcg(d).slides).toEqual([t])
  })
  it('흔치 않은 서식 묶음 길이도 글자 수로 검증해 읽음', () => {
    expect(parseGcg(file(encodePerChar('Lorem ipsum', 326))).slides).toEqual(['Lorem ipsum'])
  })
  it('짧은 상자(1~2글자)도 읽음 · 머리 앞 표식이 없으면 상자가 아님', () => {
    expect(parseGcg(file(encodeBox('ab'), encodeBox('ㅎ'))).slides).toEqual(['ab', 'ㅎ'])
    expect(parseGcg(file(encodeBox('Lorem', { mark: false }))).boxes).toBe(0)
  })
  it('한 화면에 상자가 여러 개면 한 장(파일 순서, 줄바꿈으로)', () => {
    const d = join(buildGcg([]), encodeBox('Lorem ipsum'), noise(200, 1), encodeBox('가'), thumb(1), encodeBox('\n  \n'), noise(150, 2), encodeBox('Dolor sit'), thumb(2), encodeBox('Amet'), thumb(3))
    const r = parseGcg(d)
    expect(r.slides).toEqual(['Lorem ipsum\n가', 'Dolor sit', 'Amet'])
    expect([r.boxes, r.multiBoxPages, r.emptyBlocks]).toEqual([5, 2, 0])
  })
  it('맨 끝 오른쪽으로 밀린 줄 = 메모(가사에서 뺌, 끄면 넣음)', () => {
    const t = 'Lorem ipsum\ndolor\n\n                    (Lorem 12)'
    const r = parseGcg(file(encodeBox(t)))
    expect(r.slides).toEqual(['Lorem ipsum\ndolor'])
    expect(r.notes).toBe(1)
    expect(parseGcg(file(encodeBox(t)), { stripNotes: false }).slides).toEqual([t])
    // 가운데 줄이 들여써져 있어도 맨 끝이 아니면 가사
    expect(parseGcg(file(encodeBox('Lorem\n          ipsum\ndolor'))).slides).toEqual(['Lorem\n          ipsum\ndolor'])
  })
  it('글자 수가 안 맞는 상자는 버리고, 예전 규칙(3개 이상 연속)으로는 읽힘 = fallback', () => {
    const box = encodeBox('Lorem ipsum')
    box[48] = 40 // 머리 N 을 틀리게
    const r = parseGcg(file(box))
    expect(r.boxes).toBe(0)
    expect(r.fallback).toBe(1)
    expect(r.slides).toEqual(['orem ipsum'])
  })
  it('상자 밖 한글 글자 레코드 = orphans(모르는 모양 알림)', () => {
    const lone = (c: string) => new Uint8Array([c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8, 0, 0, 0, 0, 1, 0, 0, 0])
    const r = parseGcg(join(buildGcg(['Lorem ipsum']), noise(50, 11), lone('가'), noise(50, 12), lone('나'), noise(50, 13)))
    expect(r.slides).toEqual(['Lorem ipsum'])
    expect(r.orphans).toBe(2)
    expect(parseGcg(buildGcg(['가나다 라마'])).orphans).toBe(0)
  })
  it('망가진 파일: 어느 자리에서 잘려도 오류 없이 끝남', () => {
    const full = file(encodeBox('Lorem'), encodePerChar('Lorem ipsum\ndolor'), encodeBox('가나다 라마바', { styles: [0, 0, 2, 0, 0, 0, 0] }))
    for (let cut = 0; cut <= full.length; cut++) {
      const r = parseGcg(full.subarray(0, cut))
      expect(Array.isArray(r.slides)).toBe(true)
    }
    for (const n of [0, 1, 9, 10, 11, 14]) expect(parseGcg(new Uint8Array(n)).slides).toEqual([])
    expect(() => parseGcg(new Uint8Array(200_000).fill(0xff))).not.toThrow()
    expect(() => parseGcg(join(...Array.from({ length: 5000 }, () => encodeSlide('가'))))).not.toThrow()
  })
  it('잡음만 있는 파일에서 장을 지어내지 않음', () => {
    let x = 12345
    const rnd = new Uint8Array(1 << 20).map(() => ((x = (x * 1103515245 + 12345) >>> 0) >>> 16) & 0xff)
    const r = parseGcg(rnd)
    expect(r.slides).toEqual([])
    expect(r.orphans).toBeLessThan(3)
  })
})

describe('decodeFileName', () => {
  const cp = (b: Buffer) => iconv.decode(b, 'cp949')
  it('NFD → NFC', () => {
    const nfd = '한글 더미.gcg'.normalize('NFD')
    expect(decodeFileName(Buffer.from(nfd), cp)).toBe('한글 더미.gcg'.normalize('NFC'))
  })
  it('CP949 바이트 복구', () => {
    expect(decodeFileName(iconv.encode('주님 찬양.gcg', 'cp949'), cp)).toBe('주님 찬양.gcg')
  })
})
