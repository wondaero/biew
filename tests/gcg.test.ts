import { describe, it, expect } from 'vitest'
import { Buffer } from 'node:buffer'
import iconv from 'iconv-lite'
import { parseGcg } from '../shared/gcg/parse'
import { decodeFileName } from '../shared/gcg/filename'
import { buildGcg, encodeSlide, encodePerChar, encodeRealSlide, END_MARK } from '../scripts/make-fixture'

describe('parseGcg', () => {
  it('슬라이드를 순서대로 추출하고 앞뒤 줄바꿈을 trim', () => {
    const slides = ['Lorem ipsum\ndolor sit', 'Amet consectetur']
    const r = parseGcg(buildGcg(slides))
    expect(r.hasMagic).toBe(true)
    expect(r.slides).toEqual(slides)
  })
  it('연속 중복 슬라이드는 유지', () => {
    expect(parseGcg(buildGcg(['Lorem', 'Lorem', 'Ipsum'])).slides).toEqual(['Lorem', 'Lorem', 'Ipsum'])
  })
  it('레코드 2개 이하는 무시', () => {
    const raw = (t: string) => new Uint8Array([9, ...encodeSlide(t), 9, 9, 9, 9, 9, 9, 9, 9, 9, 9])
    expect(parseGcg(raw('ab')).slides).toEqual([])
    expect(parseGcg(raw('abc')).slides).toEqual(['abc'])
  })
  it('줄바꿈만 있는 묶음은 emptyBlocks', () => {
    const d = new Uint8Array([...buildGcg([]), ...encodeSlide('\n\n\n'), 9, 9, 9])
    const r = parseGcg(d)
    expect(r.slides).toEqual([])
    expect(r.emptyBlocks).toBe(1)
  })
  it('한글(BMP) 처리', () => {
    expect(parseGcg(buildGcg(['가나다\n라마바'])).slides).toEqual(['가나다\n라마바'])
  })
})

describe('parseGcg — 예전 파서가 빠뜨리던 장(2026-12-13)', () => {
  const join = (...ps: Uint8Array[]) => { const b = new Uint8Array(ps.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of ps) { b.set(p, o); o += p.length } return b }
  const noise = (n: number, seed: number) => new Uint8Array(n).map((_, k) => (k * 37 + seed) & 0xff)
  it('글자마다 서식이 붙은 장을 순서대로 읽음(보통 장과 섞여도)', () => {
    const d = join(buildGcg([]), encodePerChar('\nLorem ipsum\ndolor sit\n'), noise(80, 1), encodeSlide('\nAmet consectetur\n'), END_MARK, noise(80, 2), encodePerChar('Sed do', 57, 0x77), noise(40, 3))
    const r = parseGcg(d)
    expect(r.slides).toEqual(['Lorem ipsum\ndolor sit', 'Amet consectetur', 'Sed do'])
    expect(r.perChar).toBe(2)
  })
  it('서식 묶음이 중간에 다르거나 끝 표시가 없으면 장으로 안 봄', () => {
    const bad = encodePerChar('Lorem ipsum')
    bad[111 * 4 + 20] = bad[111 * 4 + 20]! ^ 0xff // 5번째 글자의 서식 묶음 한 바이트
    expect(parseGcg(join(buildGcg([]), bad, noise(40, 4))).perChar).toBe(0)
    const noEnd = encodePerChar('Lorem ipsum').subarray(0, 111 * 11) // 끝 표시 잘림
    expect(parseGcg(join(buildGcg([]), noEnd, noise(40, 5))).perChar).toBe(0)
  })
  it('2글자 이하 보통 장: 끝 표시가 바로 뒤에 있으면 한 장', () => {
    const r = parseGcg(join(buildGcg([]), encodeSlide('ab'), END_MARK, noise(40, 6)))
    expect(r.slides).toEqual(['ab'])
    expect(r.shortRuns).toBe(1)
  })
  it('첫 글자 레코드(따로 서식)를 되찾음 — "줄 앞 한 글자 잘림"', () => {
    const d = join(buildGcg([]), encodeRealSlide('Lorem ipsum\ndolor sit'), noise(80, 7), encodeRealSlide('\nAmet consectetur\n'), noise(80, 8))
    const r = parseGcg(d)
    expect(r.slides).toEqual(['Lorem ipsum\ndolor sit', 'Amet consectetur'])
    expect(r.leads).toBe(1) // 줄바꿈 첫 글자는 세지 않음(글이 안 바뀜)
    expect(parseGcg(d, { legacy: true }).slides).toEqual(['orem ipsum\ndolor sit', 'Amet consectetur'])
  })
  it('첫 글자 + 글자마다 서식 몸통(끝 표시 [a][a-1], 마지막 서식 묶음만 다름)', () => {
    const d = join(buildGcg([]), encodeRealSlide('Lorem ipsum\ndolor\n', true), noise(80, 9), encodeRealSlide('Sed do eiusmod'), noise(40, 10))
    const r = parseGcg(d)
    expect(r.slides).toEqual(['Lorem ipsum\ndolor', 'Sed do eiusmod'])
    expect(r.perChar).toBe(1)
    expect(r.leads).toBe(2)
  })
  it('잡음만 있는 파일에서 장을 지어내지 않음', () => {
    let x = 12345
    const rnd = new Uint8Array(1 << 20).map(() => ((x = (x * 1103515245 + 12345) >>> 0) >>> 16) & 0xff)
    const r = parseGcg(rnd)
    expect(r.perChar + r.shortRuns).toBe(0)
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
