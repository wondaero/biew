/**
 * 사용 안내(GuideDialog) 열기·자동 표시 규칙(2026-11-29 사용자 결정).
 *  - 홈(/)을 열 때 자동으로 한 번 뜬다. [다시 보지 않기]를 누르면 이 기기에선 자동으로 안 뜬다(localStorage).
 *    쿠키가 아니라 localStorage — 서버에 보낼 값이 아니고 앱의 다른 기기 설정도 모두 localStorage.
 *  - 다시 보기는 언제든 버튼으로(홈 머리 [사용 안내] · 컨트롤러 [?] 단축키 창).
 *  - 안내 내용이 크게 바뀌면 GUIDE_VERSION 을 올린다 → [다시 보지 않기]를 눌렀던 기기에도 한 번 다시 뜬다.
 *  - [다시 보지 않기] 없이 닫으면 다음에 또 뜨지만, 같은 탭에선 한 번만(컨트롤러에서 홈으로 돌아올 때마다 뜨지 않게).
 *  - 자동 표시는 홈에서만 — 컨트롤러(예배 중)·출력·송출 화면에는 절대 자동으로 띄우지 않는다.
 *  - 자동화 브라우저(E2E, navigator.webdriver)에서는 자동으로 띄우지 않는다 — 모든 테스트가 홈 위에 뜬 안내를 닫아야 하므로.
 *    안내 자체의 확인은 e2e:guide 가 `?guide=auto` 로 자동 표시를 켜서 한다.
 */
import { ref } from 'vue'

/** 안내 내용 버전 — 역할 설명 등 내용이 크게 바뀌면 +1 */
export const GUIDE_VERSION = 2 // 2 = 역할 재설계(보기·제어 — 메인·서브·리모컨, 2026-11-30)
const KEY = 'biew.guide.v1'
const SESSION_KEY = 'biew.guide.shown'

export const guideOpen = ref(false)
export const openGuide = () => { guideOpen.value = true }
export const closeGuide = () => { guideOpen.value = false }

/** 이 기기에서 [다시 보지 않기]를 눌렀는지(지금 안내 버전 기준) */
export function guideHidden(): boolean {
  try { return Number(localStorage.getItem(KEY) ?? 0) >= GUIDE_VERSION } catch { return false }
}
export function setGuideHidden(hidden: boolean) {
  try { hidden ? localStorage.setItem(KEY, String(GUIDE_VERSION)) : localStorage.removeItem(KEY) } catch { /* private mode */ }
}

/** 홈을 열 때: 자동으로 띄울 조건이면 띄운다 */
export function maybeAutoShowGuide() {
  const forced = new URLSearchParams(location.search).get('guide') === 'auto'
  if (!forced && navigator.webdriver) return
  if (guideHidden()) return
  try {
    if (sessionStorage.getItem(SESSION_KEY)) return
    sessionStorage.setItem(SESSION_KEY, '1')
  } catch { /* 저장 못 하면 그냥 띄운다 */ }
  guideOpen.value = true
}
