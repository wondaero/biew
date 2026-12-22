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

/**
 * 두 번째 모니터 자리(2026-12-22 — 팝업 차단 수정).
 * 예전엔 버튼을 누르면 먼저 모니터 정보를 기다린(await) 뒤 창을 열었다 → 권한 확인이 늦거나 묻는 창이 뜨면
 * '사용자가 누른 직후'가 지나 브라우저가 팝업으로 막음(주소창 팝업 차단 아이콘). 그래서
 *  - 권한이 이미 있으면 컨트롤러를 열 때·창에 돌아올 때 미리 알아 둔다(묻지 않음),
 *  - 버튼은 창을 **기다림 없이 바로** 연다(미리 알아 둔 자리, 없으면 보통 창),
 *  - 아직 권한이 없으면 열면서 함께 물어보고, 허락되면 연 창을 두 번째 모니터로 옮긴다.
 */
type Spot = { left: number; top: number; width: number; height: number }
let spot: Spot | null = null
const DEFAULT_FEATURES = 'popup,width=1280,height=720'
type WM = Window & { getScreenDetails?: () => Promise<ScreenDetails> }

async function readSpot(): Promise<Spot | null> {
  const w = window as WM
  if (typeof w.getScreenDetails !== 'function') return null
  try {
    const sd = await w.getScreenDetails()
    const other = sd.screens.find((s) => s !== sd.currentScreen) ?? sd.screens.find((s) => !s.isPrimary)
    return other ? { left: other.availLeft, top: other.availTop, width: other.availWidth, height: other.availHeight } : null
  } catch { return null } // 권한 거부 → 보통 창
}

async function granted(): Promise<boolean> {
  for (const name of ['window-management', 'window-placement']) {
    try { return (await navigator.permissions.query({ name } as unknown as PermissionDescriptor)).state === 'granted' } catch { /* 이 이름을 모름 → 다음 */ }
  }
  return false
}

/** 권한이 이미 있을 때만 두 번째 모니터 자리를 미리 알아 둔다(묻는 창 안 띄움) — 컨트롤러를 열 때·창으로 돌아올 때 */
export async function prepareOutputPlacement() {
  if (typeof (window as WM).getScreenDetails !== 'function') return
  if (await granted()) spot = await readSpot()
}

const featuresOf = (s: Spot | null) => s ? `popup,left=${s.left},top=${s.top},width=${s.width},height=${s.height}` : DEFAULT_FEATURES

/** 창을 연 직후: 자리를 몰랐으면 지금 물어보고(필요하면 권한 묻는 창) 알게 되면 그 창을 옮긴다 */
function placeLater(w: Window, known: boolean, ask: Promise<Spot | null> | null) {
  if (known || !ask) return
  void ask.then((s) => {
    if (!s) return
    spot = s
    try { if (!w.closed) { w.moveTo(s.left, s.top); w.resizeTo(s.width, s.height) } } catch { /* 옮기기 거부 — 다음에 열 때부터 그 자리 */ }
  })
}

const placedMsg = (placed: boolean) => placed
  ? '두 번째 모니터에 송출 창을 띄웠습니다. 송출 창을 한 번 클릭하면 전체화면이 됩니다.'
  : '새 창으로 열었습니다. 빔 모니터로 옮긴 뒤 창을 클릭하거나 F11 을 눌러 전체화면으로 바꿔 주세요.'
const BLOCKED = '팝업이 차단되었습니다. 주소창 왼쪽 아이콘 → 사이트 설정 → 팝업 및 리디렉션을 허용으로 바꿔 주세요.'

/** 메인·서브 PC 의 송출 창(/output/<번호>) — 같은 PC 컨트롤러에서 직접 받아 인터넷이 끊겨도 계속. 다른 채널 창이 열려 있으면 이 채널로 바꾼다.
 *  **버튼 클릭에서 기다림 없이 바로 부를 것**(앞에 await 를 두면 팝업 차단) */
export function openOutputWindow(code: string): OpenResult {
  if (win && !win.closed) {
    if (winCode !== code) { win.location.href = `/output/${code}`; winCode = code }
    win.focus()
    return { ok: true, placed: !!spot, message: '이미 열려 있는 송출 창으로 이동했습니다.' }
  }
  const known = !!spot
  const ask = known ? null : readSpot() // 창을 열기 전에 시작(누른 직후라 권한 묻는 창도 뜰 수 있음)
  win = window.open(`/output/${code}`, 'biew-output', featuresOf(spot))
  winCode = code
  if (!win) return { ok: false, placed: false, message: BLOCKED }
  placeLater(win, known, ask)
  return { ok: true, placed: known, message: placedMsg(known) }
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
export function openStageWindow(code: string): OpenResult {
  const url = `${viewPath(code)}?out=1`
  if (stageWin && !stageWin.closed) { stageWin.focus(); return { ok: true, placed: !!spot, message: '이미 열려 있는 송출 창입니다.' } }
  const known = !!spot
  const ask = known ? null : readSpot()
  stageWin = window.open(url, 'biew-stage', featuresOf(spot))
  if (!stageWin) return { ok: false, placed: false, message: BLOCKED }
  placeLater(stageWin, known, ask)
  return { ok: true, placed: known, message: `${placedMsg(known)} (인터넷을 거치므로 끊기면 멈춥니다)` }
}

/** 리모컨 PC 송출 창이 열려 있는지(이 컨트롤러가 연 창만 알 수 있음) */
export function stageWindowOpen() { return !!stageWin && !stageWin.closed }
export function closeStageWindow() {
  if (stageWin && !stageWin.closed) stageWin.close()
  stageWin = null
}
