/**
 * GenCG(.gcg) 텍스트 추출.
 *
 * 글 상자 모델(2026-12-13, 실제 1069곡 구조로 확인 — 장 6425개 중 98% 가 고정 간격만으로, 나머지도 글자 수 검증으로 맞음):
 *   한 장의 글 = 글 상자 [u32 N][글자 단위 × (N-1)][끝 단위 하나 — 읽지 않음]
 *   글자 단위 = 10B 레코드 [UTF-16LE 코드 2B][u32 a][u32 b] (a = 서식 번호, b = 1 · a+1 · a-1)
 *             + 그 서식이 상자 안에서 처음 나오면 뒤에 서식 묶음(대개 101B 또는 38B, 글꼴에 따라 다름).
 *   보통 장은 첫 글자만 서식 묶음이 붙고 나머지는 (0,1) 레코드가 10B 간격으로 이어진다.
 *   글자마다 서식이 다른 장은 글자마다 묶음이 붙는다. 장 안에서 서식이 바뀌면(첫 줄 괄호 메모 등) 그 자리에만 붙는다.
 *   0x000D 는 줄바꿈. 다음 글자 단위는 +10/+48/+111 을 먼저 보고, 아니면 가까운 단위를 찾는다 —
 *   머리 48B 앞 표식(FF FF FF)이 있고 N 개가 정확히 이어져야 상자로 인정하므로(글자 수 검증) 잡음에서 장을 지어내지 않는다.
 *   b 는 대개 1 · a+1 · a-1 이지만 같은 값이 고정된 상자도 있어(예: 33) 0 이 아닌 작은 수면 받는다.
 *
 * 예전 파서(legacy, doc/gcg_parse.py 기준 — (0,1) 레코드가 3개 이상 연달아 있는 구간 = 한 장)는 이 모델의 일부만 읽었다:
 *   첫 글자를 늘 버림("줄 앞 한 글자 잘림") · 글자마다 서식인 장을 통째로 건너뜀("장이 빠짐") ·
 *   장 안에서 서식이 바뀌면 두 장으로 쪼개거나 짧은 쪽을 버림 · 2글자 이하 장을 버림.
 *   legacy 는 import 가 DB 의 예전 결과와 대조할 때만 쓴다.
 *
 * 메모 줄(notes): 장 맨 끝, 공백으로 오른쪽에 밀어 둔 줄(대개 빈 줄 다음 괄호 — 작사·출처 표시로 보임)은 가사에 넣지 않고 센다.
 *   예전 파서 결과(=지금 DB)에도 없던 글이다. 넣기로 하면 stripNotes 를 끄면 됨.
 * 모르는 모양 알림(orphans): 다 읽은 뒤 상자 밖에 남은 '글자 레코드처럼 생긴 한글' 수. 0 이 아니면 import 요약 "확인 필요".
 * 안전망(fallback): 상자로 못 읽었지만 예전 규칙(3개 이상 연속)으로 읽히는 구간은 그대로 장으로 넣는다(예전보다 나빠지지 않게).
 *
 * 한 화면 = 한 장(2026-12-13 사용자 결정): GenCG 한 화면에 상자가 여러 개면(85곡 139화면 — 가사 + 한 글자 표시, 화면마다 같은 상자 등)
 *   파일 순서대로 줄바꿈으로 이어 한 장으로. ▶ 한 번 = GenCG 한 화면. 상자 위치(오른쪽 구석 등)는 사라지고 아래 줄로 붙는다.
 *   예전 파서·지금까지의 DB 는 상자마다 한 장이었다.
 *
 * Python 기준과 다른 점(의도적): trim 후 빈 상자는 emptyBlocks 로 센다 · 서로게이트 쌍은 String.fromCharCode 로 결합.
 */
export const GCG_MAGIC = '\x13Compix Media, Inc.'
const RECORD = 10
const MIN_RUN = 3
const MAX_N = 5000
const MAX_STYLE = 2048
const COMMON_STRIDES = [10, 48, 111]
/** 이만큼 이상 공백으로 밀린 맨 끝 줄 = 메모 */
const NOTE_INDENT = 8
/**
 * 상자 사이가 이보다 가까우면 같은 화면(페이지). 실제 파일: 화면 사이 약 22KB(미리보기 그림으로 보임), 같은 화면 상자 사이 ≤ 300B.
 * 미리보기가 없는 다른 판의 파일이면 화면이 합쳐질 수 있음 — import 요약의 장 수로 확인할 것.
 */
export const PAGE_GAP = 2000

export interface GcgParseResult {
  slides: string[]
  emptyBlocks: number
  hasMagic: boolean
  /** 읽은 글 상자 수(빈 상자 포함) */
  boxes: number
  /** 상자가 여러 개인 화면 수(한 장으로 묶음) */
  multiBoxPages: number
  /** 상자로 못 읽어 예전 규칙으로 읽은 장 수 — 0 이 아니면 모르는 모양 */
  fallback: number
  /** 상자 밖에 남은 '글자 레코드처럼 생긴 한글' 수 — 0 이 아니면 모르는 모양(확인 필요) */
  orphans: number
  /** 가사에서 뺀 메모 줄 수(장 끝, 공백으로 오른쪽에 밀린 줄) */
  notes: number
}

const u32 = (d: Uint8Array, j: number) => (d[j]! | (d[j + 1]! << 8) | (d[j + 2]! << 16) | (d[j + 3]! << 24)) >>> 0
const code = (d: Uint8Array, j: number) => d[j]! | (d[j + 1]! << 8)

/** 예전 규칙의 레코드: [코드≠0][0][1] */
function isRecord(d: Uint8Array, j: number): boolean {
  return (
    (d[j] !== 0 || d[j + 1] !== 0) &&
    d[j + 2] === 0 && d[j + 3] === 0 && d[j + 4] === 0 && d[j + 5] === 0 &&
    d[j + 6] === 1 && d[j + 7] === 0 && d[j + 8] === 0 && d[j + 9] === 0
  )
}

/** 글자 단위 레코드: 글이 될 수 있는 코드 + 서식 번호 a + b(1 · a+1 · a-1) */
function isUnit(d: Uint8Array, j: number): boolean {
  if (j < 0 || j + RECORD > d.length) return false
  const c = code(d, j)
  if (!(c === 0x0d || (c >= 0x20 && c < 0xfffe))) return false
  const a = u32(d, j + 2), b = u32(d, j + 6)
  return a < MAX_N && b >= 1 && b < MAX_N
}

/** p 에 글 상자가 있으면 글자 코드들과 끝(마지막 읽은 단위 다음) */
function readBox(d: Uint8Array, p: number): { codes: number[]; end: number } | null {
  if (p + 4 + RECORD > d.length || !hasBoxMark(d, p)) return null
  const N = u32(d, p)
  if (N < 2 || N > MAX_N) return null
  let j = p + 4
  if (!isUnit(d, j)) return null
  const codes = [code(d, j)]
  while (codes.length < N - 1) {
    let s = 0
    for (const c of COMMON_STRIDES) if (isUnit(d, j + c)) { s = c; break }
    // 1바이트 앞 자리도 단위처럼 보일 수 있다([묶음 끝 바이트][코드 낮은 바이트]…, a·b 가 256 배) — 바로 뒤도 단위면 그쪽이 진짜
    if (!s) for (let t = RECORD + 1; t <= RECORD + MAX_STYLE; t++) if (isUnit(d, j + t)) { s = isUnit(d, j + t + 1) ? t + 1 : t; break }
    if (!s) return null
    j += s
    codes.push(code(d, j))
  }
  return { codes, end: j + RECORD }
}

/**
 * 글 상자 머리 앞 표식: 48B 앞에 FF FF FF (실제 상자 6130개 모두 — 2026-12-13).
 * 글자 단위 규칙(b ≥ 1)이 넓어서, 표식 없이 받으면 1바이트 어긋난 머리가 글자 수까지 우연히 맞는 일이 생긴다(테스트로 겪음).
 */
function hasBoxMark(d: Uint8Array, p: number): boolean {
  return p >= 48 && d[p - 48] === 0xff && d[p - 47] === 0xff && d[p - 46] === 0xff
}

const isHangul = (c: number) => c >= 0xac00 && c <= 0xd7a3
/** 글자 레코드처럼 생긴 한글: [한글][a][a+1 · 1] (a 는 작은 수) */
function looksLikeChar(d: Uint8Array, j: number): boolean {
  if (j + RECORD > d.length || !isHangul(code(d, j))) return false
  const a = u32(d, j + 2), b = u32(d, j + 6)
  return a < 100000 && (b === a + 1 || b === 1)
}

export function hasGcgMagic(d: Uint8Array): boolean {
  if (d.length < GCG_MAGIC.length) return false
  for (let k = 0; k < GCG_MAGIC.length; k++) if (d[k] !== GCG_MAGIC.charCodeAt(k)) return false
  return true
}

const toText = (codes: readonly number[]) => {
  let t = ''
  for (const c of codes) t += c === 0x0d ? '\n' : String.fromCharCode(c)
  return t
}

/** 앞뒤의 빈 줄(공백만 있는 줄 포함) 제거 + 맨 끝 메모 줄 떼기 */
function clean(raw: string, stripNotes: boolean): { text: string; notes: number } {
  const lines = raw.split('\n')
  const blank = (l: string) => l.trim() === ''
  let notes = 0
  const trimEnd = () => { while (lines.length && blank(lines[lines.length - 1]!)) lines.pop() }
  trimEnd()
  if (stripNotes) {
    while (lines.length > 1) {
      const last = lines[lines.length - 1]!
      const indent = last.length - last.trimStart().length
      if (indent < NOTE_INDENT) break
      lines.pop(); notes++; trimEnd()
    }
  }
  while (lines.length && blank(lines[0]!)) lines.shift()
  return { text: lines.join('\n'), notes }
}

/** legacy = 예전 규칙(비교용 — import 가 DB 의 옛 결과와 대조할 때) */
export function parseGcg(d: Uint8Array, opts: { legacy?: boolean; stripNotes?: boolean } = {}): GcgParseResult {
  if (opts.legacy) return parseLegacy(d)
  const stripNotes = opts.stripNotes ?? true
  const slides: string[] = []
  let emptyBlocks = 0, boxes = 0, fallback = 0, notes = 0
  let multiBoxPages = 0
  const used: [number, number][] = []
  /** 지금 화면(페이지)에 모은 상자 글 — 상자 사이가 PAGE_GAP 안이면 같은 화면 */
  let page: string[] = [], pageEnd = -Infinity, pageBoxes = 0
  const flush = () => {
    if (pageBoxes > 1) multiBoxPages++
    const t = page.join('\n')
    if (t) slides.push(t)
    else if (pageBoxes) emptyBlocks++
    page = []; pageBoxes = 0
  }
  const add = (raw: string, start: number, end: number, own = false) => {
    if (own || start - pageEnd >= PAGE_GAP) flush()
    const r = clean(raw, stripNotes)
    notes += r.notes
    if (r.text) page.push(r.text)
    pageBoxes++
    pageEnd = end
    if (own) { flush(); pageEnd = -Infinity }
  }

  const n = d.length
  for (let p = 0; p + 4 + RECORD <= n; p++) {
    const box = readBox(d, p)
    if (box) {
      boxes++
      add(toText(box.codes), p, box.end)
      used.push([Math.max(0, p - 64), box.end]) // 머리 앞 64B 는 상자 정보(값이 우연히 한글 범위일 때가 있음 — orphans 에서 뺌)
      p = box.end - 1
      continue
    }
    // 안전망: 예전 규칙(3개 이상 연속 레코드)
    if (isRecord(d, p)) {
      let j = p
      while (j + RECORD <= n && isRecord(d, j)) j += RECORD
      if ((j - p) / RECORD >= MIN_RUN) {
        const cs: number[] = []
        for (let k = p; k < j; k += RECORD) cs.push(code(d, k))
        fallback++
        add(toText(cs), p, j, true)
        used.push([p, j])
        p = j - 1
      }
    }
  }

  flush()

  let orphans = 0, u = 0
  for (let j = 0; j + RECORD <= n; j++) {
    while (u < used.length && used[u]![1] <= j) u++
    if (u < used.length && used[u]![0] <= j) { j = used[u]![1] - 1; continue }
    if (looksLikeChar(d, j)) { orphans++; j += RECORD - 1 }
  }
  return { slides, emptyBlocks, hasMagic: hasGcgMagic(d), boxes, multiBoxPages, fallback, orphans, notes }
}

/** 예전 규칙 그대로: [코드≠0][0][1] 레코드 3개 이상 연속 = 한 장, 앞뒤 줄바꿈 trim */
function parseLegacy(d: Uint8Array): GcgParseResult {
  const slides: string[] = []
  let emptyBlocks = 0
  const n = d.length
  let i = 0
  while (i < n - RECORD) {
    let j = i
    const cs: number[] = []
    while (j + RECORD <= n && isRecord(d, j)) { cs.push(code(d, j)); j += RECORD }
    if (cs.length >= MIN_RUN) {
      const txt = toText(cs).replace(/^\n+|\n+$/g, '')
      if (txt) slides.push(txt)
      else emptyBlocks++
      i = j
    } else i += 1
  }
  return { slides, emptyBlocks, hasMagic: hasGcgMagic(d), boxes: 0, multiBoxPages: 0, fallback: 0, orphans: 0, notes: 0 }
}
