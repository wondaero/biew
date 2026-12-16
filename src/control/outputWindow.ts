/**
 * 송출 창 열기.
 * 1) Window Management API 로 두 번째 모니터를 찾아 그 영역을 꽉 채우는 팝업
 * 2) 불가하면 일반 새 창 + F11 안내
 * 전체화면 자체는 브라우저 정책상 송출 창 안에서 클릭 1번이 필요하다.
 */
import { viewPath } from '@/channel/api'

type ScreenDetailed = Screen & { availLeft: number; availTop: number; isPrimary: boolean; label?: string }
type ScreenDetails = { screens: ScreenDetailed[]; currentScreen: ScreenDetailed }

export interface OpenResult { ok: boolean; placed: boolean; message: string }

let win: Window | null = null
let winCode: string | null = null

/** 로컬 → 인터넷 전환 뒤: 열려 있는 송출 창은 스스로 새 채널로 갈아탔으므로 기록만 맞춘다 */
export function retargetOutputWindow(code: string) { if (win && !win.closed) winCode = code }

/** 두 번째 모니터가 있으면 그 영역을 채우는 창 옵션 */
async function placement(): Promise<{ features: string; placed: boolean }> {
  let features = 'popup,width=1280,height=720'
  let placed = false
  const w = window as Window & { getScreenDetails?: () => Promise<ScreenDetails> }
  if (typeof w.getScreenDetails === 'function') {
    try {
      const sd = await w.getScreenDetails()
      const other = sd.screens.find((s) => s !== sd.currentScreen) ?? sd.screens.find((s) => !s.isPrimary)
      if (other) {
        features = `popup,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`
        placed = true
      }
    } catch { /* 권한 거부 → 일반 창 */ }
  }
  return { features, placed }
}

const placedMsg = (placed: boolean) => placed
  ? '두 번째 모니터에 송출 창을 띄웠습니다. 송출 창을 한 번 클릭하면 전체화면이 됩니다.'
  : '새 창으로 열었습니다. 빔 모니터로 옮긴 뒤 창을 클릭하거나 F11 을 눌러 전체화면으로 바꿔 주세요.'
const BLOCKED = '팝업이 차단되었습니다. 주소창의 팝업 차단 아이콘에서 허용해 주세요.'

/** 메인·서브 PC 의 송출 창(/output/<번호>) — 같은 PC 컨트롤러에서 직접 받아 인터넷이 끊겨도 계속. 다른 채널 창이 열려 있으면 이 채널로 바꾼다 */
export async function openOutputWindow(code: string): Promise<OpenResult> {
  const { features, placed } = await placement()
  if (win && !win.closed) {
    if (winCode !== code) { win.location.href = `/output/${code}`; winCode = code }
    win.focus()
    return { ok: true, placed, message: '이미 열려 있는 송출 창으로 이동했습니다.' }
  }
  win = window.open(`/output/${code}`, 'biew-output', features)
  winCode = code
  if (!win) return { ok: false, placed: false, message: BLOCKED }
  return { ok: true, placed, message: placedMsg(placed) }
}

/** 이 컨트롤러가 연 송출 창 참조로도 닫기(BroadcastChannel 요청과 함께 — 둘 중 되는 쪽) */
export function closeOutputWindow() {
  if (win && !win.closed) win.close()
  win = null; winCode = null
}

/**
 * 리모컨 PC 의 송출 창(2026-11-30): 보기 화면(?out=1 — 권한이 없어지면 안내 없이 검은 화면)을 새 창으로.
 * 같은 PC 컨트롤러가 아니라 서버를 거치므로 인터넷이 끊기면 멈춘다.
 */
let stageWin: Window | null = null
export async function openStageWindow(code: string): Promise<OpenResult> {
  const { features, placed } = await placement()
  const url = `${viewPath(code)}?out=1`
  if (stageWin && !stageWin.closed) { stageWin.focus(); return { ok: true, placed, message: '이미 열려 있는 송출 창입니다.' } }
  stageWin = window.open(url, 'biew-stage', features)
  if (!stageWin) return { ok: false, placed: false, message: BLOCKED }
  return { ok: true, placed, message: `${placedMsg(placed)} (인터넷을 거치므로 끊기면 멈춥니다)` }
}

/** 리모컨 PC 송출 창이 열려 있는지(이 컨트롤러가 연 창만 알 수 있음) */
export function stageWindowOpen() { return !!stageWin && !stageWin.closed }
export function closeStageWindow() {
  if (stageWin && !stageWin.closed) stageWin.close()
  stageWin = null
}
