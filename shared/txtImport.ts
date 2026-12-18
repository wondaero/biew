/**
 * 로컬 txt 가져오기(2026-12-13 사용자 결정 — 다른 교회도 쓸 수 있게, DB 없이 PC 의 텍스트 파일로 가사).
 *  - 여러 파일을 한 번에 → 파일 이름 자연 정렬 순서로 **선곡에만** 붙는다(곡 목록엔 저장 안 함).
 *  - 곡 이름 = 파일 이름(.txt 뺌), 장 = 빈 줄 하나로 나눔(바깥 txt 의 흔한 방식 — 곡 편집기는 2026-12-18 부터 빈 줄 둘, textToSlidesByBlank).
 *  - 인코딩: UTF-8(BOM 무시), 아니면 EUC-KR/CP949(윈도우 메모장 옛 저장 방식).
 *  - 선곡 항목 songId = `file:<id>` — 곡 목록에 없다는 표시. 제목 줄 [곡 목록에 저장]으로 새 곡 등록하면 그 곡 id 로 바뀜.
 */
import { textToSlidesByBlank } from './slidesText'
import { naturalCompare } from './media'

export const FILE_SONG_PREFIX = 'file:'

export const isFileSongId = (id: string): boolean => id.startsWith(FILE_SONG_PREFIX)

/** 파일 이름 → 곡 이름(경로·확장자 .txt 제거, 앞뒤 공백 제거) */
export function fileTitle(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name
  return base.replace(/\.txt$/i, '').trim() || base.trim()
}

/** 바이트 → 글. UTF-8 이 아니면 EUC-KR(CP949) 로. 받는 쪽이 EUC-KR 을 모르면 UTF-8 로 대체 문자 허용 */
export function decodeText(bytes: Uint8Array): string {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      text = new TextDecoder('euc-kr').decode(bytes)
    } catch {
      text = new TextDecoder('utf-8').decode(bytes)
    }
  }
  return text.replace(/^﻿/, '')
}

export interface TxtSong { name: string; title: string; slides: string[] }
export interface TxtResult { songs: TxtSong[]; empty: string[]; skipped: string[] }

/** 파일들(이름 + 바이트) → 곡들. txt 가 아닌 것은 skipped, 가사가 없는 것은 empty */
export function parseTxtFiles(files: readonly { name: string; bytes: Uint8Array }[]): TxtResult {
  const out: TxtResult = { songs: [], empty: [], skipped: [] }
  const sorted = [...files].sort((a, b) => naturalCompare(a.name, b.name))
  for (const f of sorted) {
    if (!/\.txt$/i.test(f.name)) { out.skipped.push(f.name); continue }
    const slides = textToSlidesByBlank(decodeText(f.bytes))
    if (!slides.length) { out.empty.push(f.name); continue }
    out.songs.push({ name: f.name, title: fileTitle(f.name), slides })
  }
  return out
}
