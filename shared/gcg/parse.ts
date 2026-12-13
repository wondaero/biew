/**
 * GenCG(.gcg) 텍스트 추출. 기준 구현: doc/gcg_parse.py
 *
 * 텍스트 레코드(10B): [UTF-16LE 코드 2B][00 00 00 00][01 00 00 00]
 * - 코드 0x0000 은 레코드로 인정하지 않음
 * - 0x000D 는 줄바꿈
 * - 3개 이상 연속된 구간 = 슬라이드 1장, 앞뒤 줄바꿈 trim
 *
 * 글자마다 서식이 붙은 장(2026-12-13 발견 — 사용자 제보 "찬양하세" 8장 중 앞 3장이 빠짐):
 *   GenCG 는 장 안의 글자에 서식이 따로 있으면 글자마다 [코드 2B][위치 a 4B][a+1 4B] 뒤에 서식 묶음(곡마다 길이 다름,
 *   한 장 안에선 바이트가 똑같음)을 둔다. a = 2, 4, 6 … 로 늘고, 장 끝은 [코드][a][1] 끝 표시.
 *   보통 장도 같은 모양이다 — 글자 레코드 [코드][0][1] 가 연달아 있고 끝 표시 [00 00][2][1].
 *   → 글자마다 서식(perChar): (2,3) 레코드에서 시작해 같은 간격·같은 서식 묶음·a 가 2씩 늘고 끝 표시로 닫혀야 한 장.
 *   → 2글자 이하 보통 장(shortRuns): 바로 뒤에 끝 표시가 있을 때만 한 장(끝 표시 없는 2개 이하는 예전처럼 무시 —
 *     바이너리 속 우연을 막으려고 3개 규칙을 둔 것).
 *
 * Python 기준과 다른 점(의도적):
 * - trim 후 빈 문자열이 되는 묶음은 슬라이드로 넣지 않고 emptyBlocks 로 센다.
 * - 서로게이트 쌍은 String.fromCharCode 로 자연스럽게 결합된다.
 */
export const GCG_MAGIC = '\x13Compix Media, Inc.'
const RECORD = 10
const MIN_RUN = 3

export interface GcgParseResult {
  slides: string[]
  emptyBlocks: number
  hasMagic: boolean
  /** 글자마다 서식이 붙은 장 수(예전 파서가 빠뜨리던 것) */
  perChar: number
  /** 끝 표시로 확인한 2글자 이하 보통 장 수(예전 파서가 빠뜨리던 것) */
  shortRuns: number
}

const u32 = (d: Uint8Array, j: number) => (d[j]! | (d[j + 1]! << 8) | (d[j + 2]! << 16) | (d[j + 3]! << 24)) >>> 0
const code = (d: Uint8Array, j: number) => d[j]! | (d[j + 1]! << 8)
/** 장 끝 표시: [아무 코드][a][1] */
const isEnd = (d: Uint8Array, j: number, a: number) => j + RECORD <= d.length && u32(d, j + 2) === a && u32(d, j + 6) === 1
const MAX_STYLE = 4096

/** 글자마다 서식이 붙은 장 — i 가 (2,3) 레코드일 때. 성공하면 글자 코드들과 끝 표시 다음 위치 */
function perCharRun(d: Uint8Array, i: number): { codes: number[]; end: number } | null {
  if (i + RECORD > d.length || code(d, i) === 0 || u32(d, i + 2) !== 2 || u32(d, i + 6) !== 3) return null
  // 간격 = 다음 글자(4,5) 또는 끝 표시(4,1)까지
  let stride = 0
  for (let j = i + RECORD + 1; j + RECORD <= d.length && j - i <= RECORD + MAX_STYLE; j++) {
    if (u32(d, j + 2) === 4 && (u32(d, j + 6) === 5 || u32(d, j + 6) === 1)) { stride = j - i; break }
  }
  if (!stride) return null
  const style = d.subarray(i + RECORD, i + stride)
  const sameStyle = (j: number) => { for (let k = 0; k < style.length; k++) if (d[j + RECORD + k] !== style[k]) return false; return true }
  const codes: number[] = []
  for (let j = i, a = 2; j + RECORD <= d.length; j += stride, a += 2) {
    if (isEnd(d, j, a)) return codes.length ? { codes, end: j + RECORD } : null
    if (code(d, j) === 0 || u32(d, j + 2) !== a || u32(d, j + 6) !== a + 1 || !sameStyle(j)) return null
    codes.push(code(d, j))
  }
  return null
}

function isRecord(d: Uint8Array, j: number): boolean {
  return (
    (d[j] !== 0 || d[j + 1] !== 0) &&
    d[j + 2] === 0 && d[j + 3] === 0 && d[j + 4] === 0 && d[j + 5] === 0 &&
    d[j + 6] === 1 && d[j + 7] === 0 && d[j + 8] === 0 && d[j + 9] === 0
  )
}

export function hasGcgMagic(d: Uint8Array): boolean {
  if (d.length < GCG_MAGIC.length) return false
  for (let k = 0; k < GCG_MAGIC.length; k++) if (d[k] !== GCG_MAGIC.charCodeAt(k)) return false
  return true
}

/** legacy = 2026-12-13 이전 규칙(비교용 — import 가 DB 의 옛 결과와 대조할 때) */
export function parseGcg(d: Uint8Array, opts: { legacy?: boolean } = {}): GcgParseResult {
  const slides: string[] = []
  let emptyBlocks = 0, perChar = 0, shortRuns = 0
  const push = (cs: readonly number[]) => {
    let txt = ''
    for (const c of cs) txt += c === 0x0d ? '\n' : String.fromCharCode(c)
    txt = txt.replace(/^\n+|\n+$/g, '')
    if (txt) slides.push(txt)
    else emptyBlocks++
    return !!txt
  }
  const n = d.length
  let i = 0
  const codes: number[] = []
  while (i < n - RECORD) {
    let j = i
    codes.length = 0
    while (j + RECORD <= n && isRecord(d, j)) {
      codes.push(d[j]! | (d[j + 1]! << 8))
      j += RECORD
    }
    if (codes.length >= MIN_RUN) {
      push(codes)
      i = j
      continue
    }
    if (opts.legacy) { i += 1; continue }
    if (codes.length && j + RECORD <= n && code(d, j) === 0 && isEnd(d, j, 2)) {
      if (push(codes)) shortRuns++
      i = j + RECORD
      continue
    }
    const pc = perCharRun(d, i)
    if (pc) {
      if (push(pc.codes)) perChar++
      i = pc.end
      continue
    }
    i += 1
  }
  return { slides, emptyBlocks, hasMagic: hasGcgMagic(d), perChar, shortRuns }
}
