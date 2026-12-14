/**
 * 영상 장 실행부(규칙은 shared/video.ts). **저장하지 않는다** — 이 창 메모리(Blob + object URL)에만.
 *  - 컨트롤러: 파일을 고르면 재생 가능 검사(probeVideo) → putVideo → 출력 창에 파일을 넘김(liveStore.shareVideo).
 *  - 출력 창: 받은 파일을 putVideo. 송출 중 영상이 없으면 컨트롤러에 다시 달라고(video-need).
 *  - 재생 명령(video-cmd)은 컨트롤러 → 출력 창, 상태(video-status)는 출력 창 → 컨트롤러. 모두 같은 PC 창끼리(BroadcastChannel).
 */
import { shallowReactive, ref } from 'vue'

export interface VideoEntry { url: string; blob: Blob; name: string }
/** id → 영상(이 창 메모리) */
export const videos = shallowReactive(new Map<string, VideoEntry>())

export function putVideo(id: string, blob: Blob, name: string) {
  if (videos.has(id)) return
  videos.set(id, { url: URL.createObjectURL(blob), blob, name })
}
/** 선곡·FREEZE 가 더는 가리키지 않는 영상은 메모리에서 해제 */
export function dropVideosExcept(keep: Set<string>) {
  for (const [id, v] of [...videos]) if (!keep.has(id)) { URL.revokeObjectURL(v.url); videos.delete(id) }
}

export type VideoCmd = 'play' | 'pause' | 'restart'
/** 가장 최근 재생 명령(받은 창의 영상 장이 따른다). n 은 같은 명령을 두 번 눌러도 반응하게 */
export const videoCmd = ref<{ id: string; cmd: VideoCmd; n: number } | null>(null)
let cmdN = 0
export function applyVideoCmd(id: string, cmd: VideoCmd) { videoCmd.value = { id, cmd, n: ++cmdN } }

export interface VideoStatus { id: string; playing: boolean; t: number; dur: number; ended: boolean; blocked: boolean }
/** 컨트롤러: 출력 창이 보낸 재생 상태(at = 받은 시각) */
export const videoStatus = ref<(VideoStatus & { at: number }) | null>(null)

/** 출력 창 전용 — 이 창이 소리 내는 '진짜' 재생을 하는지(컨트롤러 모니터는 소리 없는 따라 하기) */
export const isOutputWindow = ref(false)
/** 출력 창: 상태 보내기·파일 요청(OutputView 가 연결) */
export const outputLink: { report: ((s: VideoStatus) => void) | null; need: ((id: string) => void) | null } = { report: null, need: null }
/** 출력 창을 사용자가 눌렀음(소리 막힘 풀기 — 브라우저는 그 창을 한 번 눌러야 소리 재생을 허락) */
export const outputGesture = ref(0)

export class VideoImportError extends Error {}

/** 이 브라우저에서 재생되는 영상인지(첫 화면까지 읽어 봄). 안 되면 VideoImportError */
export function probeVideo(file: File, timeoutMs = 20000): Promise<{ duration: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    v.muted = true
    v.preload = 'auto'
    let done = false
    const finish = (err?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      const d = v.duration
      v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url)
      if (err) reject(new VideoImportError(err))
      else resolve({ duration: Number.isFinite(d) ? d : 0 })
    }
    const bad = `"${file.name}" 은(는) 이 브라우저에서 재생할 수 없는 영상입니다 — mp4(H.264)로 바꿔서 넣으세요(아이폰 .mov·HEVC 는 안 될 수 있음)`
    v.onloadeddata = () => finish(v.videoWidth > 0 ? undefined : bad)
    v.onerror = () => finish(bad)
    const timer = setTimeout(() => finish(`"${file.name}" 을(를) 읽는 데 너무 오래 걸립니다 — 다른 파일로 해 보세요`), timeoutMs)
    v.src = url
  })
}
