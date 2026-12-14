/**
 * 영상 장(2026-12-14 사용자 결정 — 로컬 송출 전용, 일회성).
 *  - 장 글 = `biew-video:<id>` 표시(그림 장 biew-media: 과 같은 방식 — 이동·FREEZE·장 수가 가사와 똑같이 동작).
 *  - 영상 파일은 **어디에도 저장하지 않는다**(IndexedDB·서버 X). 컨트롤러 창 메모리에만 있고, 같은 PC 출력 창에는
 *    BroadcastChannel 로 파일 자체(Blob)를 넘긴다(src/media/video.ts). 컨트롤러를 새로고침하면 사라진다 → "영상 없음".
 *  - 송출하면 첫 화면에서 멈춰 있고, 컨트롤러 [▶ 재생]을 눌러야 재생(사용자 결정). 소리는 출력 창에서.
 *  - 선곡 기록엔 남기지 않는다(일회성).
 */
export const VIDEO_PREFIX = 'biew-video:'
/** 영상 선곡 항목의 songId(곡 원본 없음 — 곡 편집·원본 저장·↻ 최신 대상 아님) */
export const VIDEO_SONG_ID = 'video'

export const videoSlide = (id: string) => VIDEO_PREFIX + id
export const isVideoSlide = (t: string | null | undefined): t is string => typeof t === 'string' && t.startsWith(VIDEO_PREFIX)
export const videoIdOf = (t: string) => t.slice(VIDEO_PREFIX.length)

/** 영상 항목인지(장 중에 영상이 있음) */
export function isVideoItem(it: { songId: string; slides: readonly string[] } | null | undefined): boolean {
  return !!it && (it.songId === VIDEO_SONG_ID || it.slides.some(isVideoSlide))
}

/** 선곡에서 영상 항목 빼기(기록에 남기지 않음) */
export function withoutVideo<T extends { songId: string; slides: readonly string[] }>(setlist: readonly T[]): T[] {
  return setlist.filter((it) => !isVideoItem(it))
}

/** 상태가 가리키는 영상 id 전부(FREEZE 화면 포함) — 안 쓰는 영상 메모리 해제용 */
export function referencedVideos(s: { setlist: readonly { slides: readonly string[] }[]; frozen?: { text?: unknown } | null }): Set<string> {
  const out = new Set<string>()
  for (const it of s.setlist) for (const t of it.slides) if (isVideoSlide(t)) out.add(videoIdOf(t))
  const ft = s.frozen?.text
  if (typeof ft === 'string' && isVideoSlide(ft)) out.add(videoIdOf(ft))
  return out
}

/** 0:05 / 3:40 */
export function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const s = Math.floor(sec)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}
