/**
 * 편집기 텍스트 ↔ 슬라이드 배열.
 * **빈 줄 두 개 이상(엔터 3번) = 슬라이드 구분, 빈 줄 하나 = 그 장 안의 빈 줄**(2026-12-18 사용자 결정 —
 * "창세기 1장 1절 / (빈 줄) / 본문" 처럼 한 장 안에 띄우기. 예전엔 빈 줄 하나 = 구분이라 불가능했음).
 * 곡은 장 배열로 저장되므로(IndexedDB·DB) 저장된 곡은 그대로 — 편집기에서 보이는 모양만 바뀐다.
 * 공백만 있는 줄도 빈 줄. 각 줄 끝 공백 제거, 슬라이드 앞뒤 빈 줄 제거.
 * 연속 중복 슬라이드는 의도된 것이므로 그대로 둔다.
 * txt 가져오기는 예전 규칙(`textToSlidesByBlank` — 바깥 txt 파일은 대개 빈 줄 하나로 나눔).
 */


const tidy = (s: string) => s.split('\n').map((l) => l.replace(/[ \t　]+$/, '')).join('\n').replace(/^\n+|\n+$/g, '')

export function textToSlides(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n(?:[ \t　]*\n){2,}/)
    .map(tidy)
    .filter((s) => s.trim().length > 0)
}

/** 예전 규칙: 빈 줄 하나 = 슬라이드 구분(txt 가져오기용) */
export function textToSlidesByBlank(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t　]*\n/)
    .map(tidy)
    .filter((s) => s.trim().length > 0)
}

export function slidesToText(slides: string[]): string {
  return slides.join('\n\n\n')
}


/**
 * 각 슬라이드가 원문 텍스트의 어디에 있는지 [start, end) — textToSlides 와 같은 순서/개수.
 * 편집기에서 커서 위치 ↔ 미리보기 슬라이드 연결에 사용.
 */
export function slideRanges(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = []
  const sep = /\r?\n(?:[ \t　]*\r?\n){2,}/g
  let pos = 0
  const push = (a: number, b: number) => {
    const chunk = text.slice(a, b)
    if (!chunk.trim()) return
    const lead = chunk.length - chunk.replace(/^(?:[ \t　]*\r?\n)+/, '').length
    const trail = chunk.length - chunk.replace(/[\s　]+$/, '').length
    out.push({ start: a + lead, end: b - trail })
  }
  for (let m; (m = sep.exec(text)); ) {
    push(pos, m.index)
    pos = m.index + m[0].length
  }
  push(pos, text.length)
  return out
}

/** 커서 위치가 속한(또는 바로 앞의) 슬라이드 번호 */
export function slideIndexAt(ranges: { start: number; end: number }[], caret: number): number {
  let idx = -1
  for (let i = 0; i < ranges.length; i++) if (ranges[i]!.start <= caret) idx = i
  return idx
}
