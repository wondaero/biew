/** 테스트용 합성 .gcg 생성 (Lorem ipsum). npm run fixture -- <출력폴더> */
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { GCG_MAGIC } from '../shared/gcg/parse.ts'

export function encodeSlide(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 10)
  for (let k = 0; k < text.length; k++) {
    const c = text[k] === '\n' ? 0x0d : text.charCodeAt(k)
    out.set([c & 0xff, c >> 8, 0, 0, 0, 0, 1, 0, 0, 0], k * 10)
  }
  return out
}

/** 보통 장의 끝 표시 [00 00][2][1] */
export const END_MARK = new Uint8Array([0, 0, 2, 0, 0, 0, 1, 0, 0, 0])

/**
 * 글자마다 서식이 붙은 장(GenCG — shared/gcg/parse.ts 설명): 글자마다 [코드][a][a+1] + 서식 묶음, a = 2, 4, …,
 * 끝 표시 [00 00][a][1]. 서식 묶음은 아무 바이트(한 장 안에선 같음)
 */
export function encodePerChar(text: string, styleLen = 101, styleByte = 0x25): Uint8Array {
  const style = new Uint8Array(styleLen).map((_, k) => (k * 13 + styleByte) & 0xff)
  const stride = 10 + styleLen
  const out = new Uint8Array(text.length * stride + 10)
  const u32 = (o: number, v: number) => out.set([v & 0xff, (v >> 8) & 0xff, 0, 0], o)
  for (let k = 0; k < text.length; k++) {
    const c = text[k] === '\n' ? 0x0d : text.charCodeAt(k)
    const o = k * stride
    out.set([c & 0xff, c >> 8], o); u32(o + 2, 2 * k + 2); u32(o + 6, 2 * k + 3)
    out.set(style, o + 10)
  }
  const e = text.length * stride
  u32(e + 2, 2 * text.length + 2); u32(e + 6, 1)
  return out
}

/** 헤더 + 잡음 + (슬라이드 사이 잡음) 형태의 가짜 파일 */
export function buildGcg(slides: string[], noise = 64): Uint8Array {
  const parts: Uint8Array[] = [new TextEncoder().encode(GCG_MAGIC), new Uint8Array(noise).fill(0x41)]
  for (const s of slides) {
    parts.push(encodeSlide('\n' + s + '\n'))
    parts.push(new Uint8Array(noise).map((_, k) => (k * 37) & 0xff)) // RGB565 흉내
  }
  const total = parts.reduce((a, p) => a + p.length, 0)
  const buf = new Uint8Array(total)
  let o = 0
  for (const p of parts) { buf.set(p, o); o += p.length }
  return buf
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] ?? 'out/fixtures'
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '001 Lorem 찬양.gcg'), buildGcg(['Lorem ipsum dolor\nsit amet', 'Consectetur adipiscing\nelit sed do', 'Lorem ipsum dolor\nsit amet']))
  await writeFile(join(dir, '002 Empty.gcg'), buildGcg([]))
  await writeFile(join(dir, '003 한글 더미.gcg'.normalize('NFD')), buildGcg(['가나다라 마바사\n아자차카']))
  console.log(`fixtures → ${dir}`)
}
