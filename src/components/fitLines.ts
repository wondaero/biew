/**
 * v-fit-lines: 슬라이드 카드 글자를 원래 데이터의 줄바꿈 그대로(임의로 꺾지 않음) 두고,
 * 가장 긴 줄이 폭에 들어가도록(고정 크기 카드면 높이도) 그 요소의 글자 크기만 줄인다(사용자 요청 2026-11-18 —
 * 카드에서 긴 줄이 브라우저 자동 줄바꿈으로 꺾여 4줄이 5줄로 보였음). 출력 화면(FitText)과 같은 규칙.
 *  - 최소 MIN 배율까지만 줄이고, 그래도 넘치면 잘라서(fit-clip) 마우스를 올리면 전체(title).
 *  - 자간 줄이기는 쓰지 않는다(한글은 뭉쳐 읽기 어렵고 효과도 5~10% 수준).
 *  - 요소는 폭을 꽉 채워야 한다(flex: 1 / width: 100%) — clientWidth 가 쓸 수 있는 폭이 되도록.
 *  - 높이 맞춤은 부모(카드)가 aspect-ratio 로 크기가 고정됐을 때만(모바일 한 줄 목록은 높이가 글에 맞춰 늘어남).
 * 값(binding.value)은 글 — 바뀌면 다시 맞춘다. 부모 크기가 바뀌어도(ResizeObserver) 다시.
 */
import type { Directive } from 'vue'

const MIN = 0.55
const targets = new Map<Element, HTMLElement>() // 부모(카드) → 글 요소

/**
 * 맞출 글 요소들을 모아 한 프레임에 한꺼번에(2026-12-14 성능): 카드마다 "크기 바꾸기 → 재기"를 하면 재기마다
 * 브라우저가 화면 전체 배치를 다시 계산한다(카드 156장 = 수백 번, 느린 PC 에서 컨트롤러 열 때 0.5초 멈춤).
 * 그래서 단계별로 전부 쓰고 → 전부 읽는다(배치 계산은 단계 수만큼, 카드 수와 무관). 규칙은 예전 그대로.
 */
const queue = new Set<HTMLElement>()
let scheduled = false
function schedule(el: HTMLElement) {
  queue.add(el)
  if (scheduled) return
  scheduled = true
  requestAnimationFrame(flush)
}

interface Job { el: HTMLElement; base: number; w: number; h: number; k: number }

function flush() {
  scheduled = false
  const els = [...queue].filter((el) => el.isConnected && el.parentElement)
  queue.clear()
  // 1) 쓰기: 원래대로
  for (const el of els) { el.style.fontSize = ''; el.classList.remove('fit-clip') }
  // 2) 읽기: 크기 재기
  const jobs: Job[] = []
  for (const el of els) {
    const box = el.parentElement!
    const base = parseFloat(getComputedStyle(el).fontSize)
    const w = el.clientWidth
    if (!base || !w) continue
    const bs = getComputedStyle(box)
    const h = bs.aspectRatio !== 'auto' ? box.clientHeight - parseFloat(bs.paddingTop) - parseFloat(bs.paddingBottom) : Infinity
    const k = Math.min(1, w / el.scrollWidth, h / el.scrollHeight)
    if (k >= 1) { el.removeAttribute('title'); continue }
    jobs.push({ el, base, w, h, k })
  }
  if (!jobs.length) return
  // 3) 쓰기: 한 번 줄이기
  for (const j of jobs) j.el.style.fontSize = `${j.base * Math.max(j.k, MIN)}px`
  // 4) 읽기: 다시 재서 미세 조정(줄 높이 반올림 등)
  for (const j of jobs) j.k = Math.max(Math.min(j.k, j.k * Math.min(j.w / j.el.scrollWidth, j.h / j.el.scrollHeight)), MIN)
  // 5) 쓰기
  for (const j of jobs) j.el.style.fontSize = `${j.base * j.k}px`
  // 6) 읽기 → 그래도 넘치면 자르고 마우스 올리면 전체
  const clip = jobs.map((j) => j.el.scrollWidth > j.w + 1 || j.el.scrollHeight > j.h + 1)
  jobs.forEach((j, i) => {
    if (clip[i]) { j.el.classList.add('fit-clip'); j.el.title = j.el.textContent ?? '' }
    else j.el.removeAttribute('title')
  })
}

const ro = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver((entries) => { for (const e of entries) { const el = targets.get(e.target); if (el) schedule(el) } })
  : null
// 웹폰트(Pretendard 등)가 늦게 로드되면 글자 폭이 바뀌므로 전부 다시
document.fonts?.addEventListener?.('loadingdone', () => { for (const el of targets.values()) schedule(el) })

export const vFitLines: Directive<HTMLElement, string> = {
  mounted(el) {
    const box = el.parentElement
    if (box) { targets.set(box, el); ro?.observe(box) }
    schedule(el) // ResizeObserver 첫 알림과 같은 프레임에 합쳐짐
  },
  updated(el, b) { if (b.value !== b.oldValue) schedule(el) },
  beforeUnmount(el) {
    const box = el.parentElement
    if (box) { targets.delete(box); ro?.unobserve(box) }
    queue.delete(el)
  },
}
