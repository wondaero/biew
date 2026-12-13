/** 테스트용 합성 .gcg 생성 (Lorem ipsum). npm run fixture -- <출력폴더> */
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { GCG_MAGIC, PAGE_GAP } from '../shared/gcg/parse.ts'

const cc = (ch: string) => (ch === '\n' ? 0x0d : ch.charCodeAt(0))
const concat = (ps: Uint8Array[]) => {
  const b = new Uint8Array(ps.reduce((a, p) => a + p.length, 0))
  let o = 0
  for (const p of ps) { b.set(p, o); o += p.length }
  return b
}
const rec = (c: number, a: number, b: number) =>
  new Uint8Array([c & 0xff, c >> 8, a & 0xff, a >> 8, 0, 0, b & 0xff, b >> 8, 0, 0])

/** 예전 규칙의 레코드 [코드][0][1] 연달아(머리 없음 — 안전망·legacy 확인용) */
export function encodeSlide(text: string): Uint8Array {
  return concat([...text].map((ch) => rec(cc(ch), 0, 1)))
}

export interface BoxOpts {
  /** 글자마다 서식 번호 a(같은 번호는 같은 서식). 없으면 전부 0 = 보통 장 */
  styles?: number[]
  /** 글자마다 b(없으면 a=0 → 1, 아니면 a+1) */
  bs?: number[]
  /** 서식 묶음 길이(글자 단위 뒤에 붙는 바이트 수) */
  styleLen?: number
  /** 머리 앞 표식(FF FF FF) 넣기 — 실제 파일은 늘 있음 */
  mark?: boolean
}

/**
 * 실제 GenCG 글 상자(shared/gcg/parse.ts 설명): [표식 48B — 첫 3바이트 FF][u32 N][글자 단위 × (N-1)][끝 단위].
 * 글자 단위 = [코드][a][b] + (그 서식이 처음 나오면) 서식 묶음.
 */
export function encodeBox(text: string, o: BoxOpts = {}): Uint8Array {
  const chars = [...text]
  const styles = o.styles ?? chars.map(() => 0)
  const styleLen = o.styleLen ?? 101
  const seen = new Set<number>()
  const parts: Uint8Array[] = []
  const mark = new Uint8Array(48)
  if (o.mark ?? true) mark.set([0xff, 0xff, 0xff], 0)
  parts.push(mark)
  const n = chars.length + 1
  parts.push(new Uint8Array([n & 0xff, n >> 8, 0, 0]))
  chars.forEach((ch, k) => {
    const a = styles[k]!
    const b = o.bs?.[k] ?? (a === 0 ? 1 : a + 1)
    parts.push(rec(cc(ch), a, b))
    if (!seen.has(a)) { seen.add(a); parts.push(new Uint8Array(styleLen).map((_, i) => ((i * 13 + a) & 0x3f) | 0x40)) }
  })
  parts.push(rec(0, 2, 1)) // 끝 단위(코드 0 — 읽지 않음)
  return concat(parts)
}

/** 글자마다 서식이 다른 상자: a = 2, 4, 6 … */
export const encodePerChar = (text: string, styleLen = 101) =>
  encodeBox(text, { styles: [...text].map((_, k) => 2 * k + 2), styleLen })

/** 화면 사이 미리보기 그림 흉내(실제 약 22KB — PAGE_GAP 보다 길게) */
export const thumb = (seed = 0, n = PAGE_GAP + 400) => new Uint8Array(n).map((_, k) => (k * 37 + seed) & 0xff)

/** 헤더 + 화면마다 [글 상자 + 미리보기] 형태의 가짜 파일 */
export function buildGcg(slides: string[]): Uint8Array {
  const parts: Uint8Array[] = [new TextEncoder().encode(GCG_MAGIC), new Uint8Array(64).fill(0x41)]
  slides.forEach((s, k) => { parts.push(encodeBox('\n' + s + '\n')); parts.push(thumb(k)) })
  return concat(parts)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] ?? 'out/fixtures'
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '001 Lorem 찬양.gcg'), buildGcg(['Lorem ipsum dolor\nsit amet', 'Consectetur adipiscing\nelit sed do', 'Lorem ipsum dolor\nsit amet']))
  await writeFile(join(dir, '002 Empty.gcg'), buildGcg([]))
  await writeFile(join(dir, '003 한글 더미.gcg'.normalize('NFD')), buildGcg(['가나다라 마바사\n아자차카']))
  console.log(`fixtures → ${dir}`)
}
