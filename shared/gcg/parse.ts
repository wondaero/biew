/**
 * GenCG(.gcg) 텍스트 추출. 기준 구현: doc/gcg_parse.py
 *
 * 텍스트 레코드(10B): [UTF-16LE 코드 2B][00 00 00 00][01 00 00 00]
 * - 코드 0x0000 은 레코드로 인정하지 않음
 * - 0x000D 는 줄바꿈
 * - 3개 이상 연속된 구간 = 슬라이드 1장, 앞뒤 줄바꿈 trim
 *
 * 2026-12-13 보완(사용자 제보 두 곡 — "장이 빠짐", "줄 앞 글자가 잘림"). 파일 두 개의 구조로 확인한 GenCG 의 실제 모양:
 *   한 장 = [첫 글자 레코드 (0,1)] + 서식 묶음 + 몸통.
 *   몸통 = 보통: 글자 레코드 (0,1) 연달아 + 끝 표시 [코드][2][1]
 *        또는 글자마다 서식: 글자마다 [코드][a][a+1] + 서식 묶음(한 장 안에선 바이트가 똑같음), a = 2, 4, 6 …,
 *        끝 표시 [코드][a][1] 또는 [코드][a][a-1].
 *   예전 파서(파이썬 포함)는 몸통의 보통 레코드만 읽었다 →
 *   ① 첫 글자 레코드를 늘 버림 — 보통은 줄바꿈이라 티가 안 나지만 글자면 "줄 앞 한 글자 잘림"(lead)
 *   ② 글자마다 서식 몸통은 통째로 건너뜀 — "장이 빠짐"(perChar)
 *   ③ 2글자 이하 몸통도 버림(3개 규칙) — 끝 표시가 바로 뒤에 있을 때만 읽음(shortRuns)
 *   잘못 읽지 않게: 글자마다 서식은 (2,3) 시작·같은 간격·같은 서식 묶음·a 가 2씩·끝 표시까지 모두 맞아야 하고,
 *   첫 글자는 몸통 바로 앞(지난 장 뒤, 4KB 안)의 가장 가까운 (0,1) 레코드 — 글자마다 서식이면 간격도 같아야 함.
 *
 * 모르는 모양 알림(orphans, 2026-12-13 사용자 요청 "예외 처리를 잘하게"): 위 버그는 모두 파서가 오류 없이 글자를 버린 것이라
 *   아무도 몰랐다. 그래서 다 읽은 뒤, 어느 장에도 들어가지 않은 '글자 레코드처럼 생긴 한글'([한글 코드][작은 a][a+1 · 1]) 수를 센다.
 *   0 이 아니면 모르는 모양이 남은 것 → import 요약 "확인 필요"에 곡 이름이 뜬다(그 파일을 보고 파서 보완).
 *   한글만 세는 건 잡음(그림 바이트)과 구분하려고 — 영어만 있는 장의 새 모양은 못 잡는다.
 *   장 몸통 뒤의 둘째 글 층([코드][a][1 · a-1] 이 10B 간격으로 연달아 — 대개 공백뿐, 어떤 장엔 오른쪽에 밀어 둔 괄호 메모)은
 *   가사에 넣지 않고 공백·줄바꿈 말고 글이 있으면 notes 로 센다(화면에 나오는 글인지 사용자 확인 전 — 2026-12-13).
 *
 * Python 기준과 다른 점(의도적):
 * - trim 후 빈 문자열이 되는 묶음은 슬라이드로 넣지 않고 emptyBlocks 로 센다.
 * - 서로게이트 쌍은 String.fromCharCode 로 자연스럽게 결합된다.
 * - 위 ①②③.
 */
export const GCG_MAGIC = '\x13Compix Media, Inc.'
const RECORD = 10
const MIN_RUN = 3
const MAX_STYLE = 4096

export interface GcgParseResult {
  slides: string[]
  emptyBlocks: number
  hasMagic: boolean
  /** 글자마다 서식이 붙은 장 수(예전 파서가 통째로 빠뜨리던 것) */
  perChar: number
  /** 끝 표시로 확인한 2글자 이하 장 수(예전 파서가 빠뜨리던 것) */
  shortRuns: number
  /** 첫 글자를 되찾은 장 수 — 줄바꿈이 아닌 글자만(예전 파서가 "앞 한 글자"를 자르던 것) */
  leads: number
  /** 어느 장에도 안 들어간 '글자 레코드처럼 생긴 한글' 수 — 0 이 아니면 모르는 모양(확인 필요) */
  orphans: number
  /** 둘째 글 층에 글(공백·줄바꿈 아님)이 있는 수 — 메모일 수 있음, 가사엔 안 넣음 */
  notes: number
}

/** 둘째 글 층: j 부터 [코드≠0][a][b] 가 같은 (a,b) 로 10B 간격 3개 이상(a ≥ 2, b = 1 또는 a-1). 길이(레코드 수)·글 여부 */
function layerRun(d: Uint8Array, j: number): { n: number; text: boolean } | null {
  if (j + RECORD > d.length || code(d, j) === 0) return null
  const a = u32(d, j + 2), b = u32(d, j + 6)
  if (a < 2 || a > 100000 || (b !== 1 && b !== a - 1)) return null
  let k = j, n = 0, text = false
  while (k + RECORD <= d.length && code(d, k) !== 0 && u32(d, k + 2) === a && u32(d, k + 6) === b) {
    const c = code(d, k)
    if (c !== 0x20 && c !== 0x0d) text = true
    n++; k += RECORD
  }
  return n >= MIN_RUN ? { n, text } : null
}

const isHangul = (c: number) => c >= 0xac00 && c <= 0xd7a3
/** 글자 레코드처럼 생긴 한글: [한글][a][a+1] 또는 [한글][a][1] (a 는 작은 수) */
function looksLikeChar(d: Uint8Array, j: number): boolean {
  if (j + RECORD > d.length || !isHangul(code(d, j))) return false
  const a = u32(d, j + 2), b = u32(d, j + 6)
  return a < 100000 && (b === a + 1 || b === 1)
}

const u32 = (d: Uint8Array, j: number) => (d[j]! | (d[j + 1]! << 8) | (d[j + 2]! << 16) | (d[j + 3]! << 24)) >>> 0
const code = (d: Uint8Array, j: number) => d[j]! | (d[j + 1]! << 8)

function isRecord(d: Uint8Array, j: number): boolean {
  return (
    (d[j] !== 0 || d[j + 1] !== 0) &&
    d[j + 2] === 0 && d[j + 3] === 0 && d[j + 4] === 0 && d[j + 5] === 0 &&
    d[j + 6] === 1 && d[j + 7] === 0 && d[j + 8] === 0 && d[j + 9] === 0
  )
}

/** 끝 표시: [아무 코드][a][1] 또는 [아무 코드][a][a-1] */
function isEnd(d: Uint8Array, j: number, a: number): boolean {
  if (j < 0 || j + RECORD > d.length || u32(d, j + 2) !== a) return false
  const b = u32(d, j + 6)
  return b === 1 || b === a - 1
}

/** 글이 될 수 있는 코드(첫 글자 확인용) — 줄바꿈·공백 이상, 서로게이트 반쪽·제어 문자 아님 */
const isTextCode = (c: number) => c === 0x0d || (c >= 0x20 && c < 0xd800) || (c >= 0xe000 && c < 0xfffe)

export function hasGcgMagic(d: Uint8Array): boolean {
  if (d.length < GCG_MAGIC.length) return false
  for (let k = 0; k < GCG_MAGIC.length; k++) if (d[k] !== GCG_MAGIC.charCodeAt(k)) return false
  return true
}

/** 글자마다 서식 몸통 — i 가 (2,3) 레코드일 때. 성공하면 글자 코드들·간격·끝 표시 다음 위치 */
function perCharRun(d: Uint8Array, i: number): { codes: number[]; stride: number; end: number } | null {
  if (i + RECORD > d.length || code(d, i) === 0 || u32(d, i + 2) !== 2 || u32(d, i + 6) !== 3) return null
  // 간격 = 다음 글자(4,5) 또는 끝 표시(4,·)까지
  let stride = 0
  for (let j = i + RECORD + 1; j + RECORD <= d.length && j - i <= RECORD + MAX_STYLE; j++) {
    if (u32(d, j + 2) === 4 && (u32(d, j + 6) === 5 || isEnd(d, j, 4))) { stride = j - i; break }
  }
  if (!stride) return null
  const style = d.subarray(i + RECORD, i + stride)
  const sameStyle = (j: number) => { for (let k = 0; k < style.length; k++) if (d[j + RECORD + k] !== style[k]) return false; return true }
  const codes: number[] = []
  for (let j = i, a = 2; j + RECORD <= d.length; j += stride, a += 2) {
    if (a > 2 && isEnd(d, j, a)) return { codes, stride, end: j + RECORD }
    if (code(d, j) === 0 || u32(d, j + 2) !== a || u32(d, j + 6) !== a + 1) return null
    codes.push(code(d, j))
    // 마지막 글자 뒤 서식 묶음은 조금 다를 수 있음(실제 파일에서 1바이트) — 바로 뒤가 끝 표시일 때만 허용
    if (!sameStyle(j)) return isEnd(d, j + stride, a + 2) ? { codes, stride, end: j + stride + RECORD } : null
  }
  return null
}

/** 몸통 바로 앞의 첫 글자 레코드 (0,1) — from(지난 장 끝) 뒤, 가장 가까운 것. gap 을 주면 그 간격만 */
function findLead(d: Uint8Array, body: number, from: number, gap?: number): number {
  for (let s = gap ?? RECORD + 1; s <= (gap ?? RECORD + MAX_STYLE); s++) {
    const j = body - s
    if (j < from) return -1
    if (isRecord(d, j) && isTextCode(code(d, j))) return j
  }
  return -1
}

/** legacy = 2026-12-13 이전 규칙(비교용 — import 가 DB 의 옛 결과와 대조할 때) */
export function parseGcg(d: Uint8Array, opts: { legacy?: boolean } = {}): GcgParseResult {
  const slides: string[] = []
  let emptyBlocks = 0, perChar = 0, shortRuns = 0, leads = 0
  const n = d.length
  let i = 0
  let lastEnd = 0 // 지난 장이 끝난 자리 — 첫 글자를 그 앞에서 찾지 않게
  const codes: number[] = []
  /** 장으로 읽은 바이트 구간 [시작, 끝) — orphans 셀 때 뺌 */
  const used: [number, number][] = []

  const push = (cs: readonly number[], body: number, gap?: number) => {
    let all = cs
    if (!opts.legacy) {
      const lead = findLead(d, body, lastEnd, gap)
      if (lead >= 0) {
        used.push([lead, lead + RECORD])
        all = [code(d, lead), ...cs]
        if (code(d, lead) !== 0x0d) leads++
      }
    }
    let txt = ''
    for (const c of all) txt += c === 0x0d ? '\n' : String.fromCharCode(c)
    txt = txt.replace(/^\n+|\n+$/g, '')
    if (txt) slides.push(txt)
    else emptyBlocks++
    return !!txt
  }

  while (i < n - RECORD) {
    let j = i
    codes.length = 0
    while (j + RECORD <= n && isRecord(d, j)) {
      codes.push(d[j]! | (d[j + 1]! << 8))
      j += RECORD
    }
    if (codes.length >= MIN_RUN) {
      push(codes, i)
      used.push([i, j])
      i = lastEnd = j
      continue
    }
    if (opts.legacy) { i += 1; continue }
    if (codes.length && isEnd(d, j, 2)) {
      if (push(codes, i)) shortRuns++
      used.push([i, j + RECORD])
      i = lastEnd = j + RECORD
      continue
    }
    const pc = perCharRun(d, i)
    if (pc) {
      if (push(pc.codes, i, pc.stride)) perChar++
      used.push([i, pc.end])
      i = lastEnd = pc.end
      continue
    }
    i += 1
  }
  let orphans = 0, notes = 0
  if (!opts.legacy) {
    used.sort((x, y) => x[0] - y[0])
    let u = 0
    for (let j = 0; j + RECORD <= n; j++) {
      while (u < used.length && used[u]![1] <= j) u++
      if (u < used.length && used[u]![0] <= j) { j = used[u]![1] - 1; continue } // 읽은 구간은 건너뜀
      const layer = layerRun(d, j)
      if (layer) { if (layer.text) notes++; j += layer.n * RECORD - 1; continue }
      if (looksLikeChar(d, j)) { orphans++; j += RECORD - 1 }
    }
  }
  return { slides, emptyBlocks, hasMagic: hasGcgMagic(d), perChar, shortRuns, leads, orphans, notes }
}
