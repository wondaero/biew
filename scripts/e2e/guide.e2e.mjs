// 사용 안내 E2E: 홈 자동 표시(?guide=auto — 자동화 브라우저에선 평소엔 안 뜸)·같은 탭 한 번만·다시 보지 않기·버튼으로 다시 보기·
// 단계 넘기기(←/→)·뒤로가기 = 닫기·컨트롤러 ? → 전체 사용 안내·폰 전체 화면(가로 넘침 없음). 서버·계정 불필요.
import puppeteer from 'puppeteer-core'
import { CHROME, ensureServer } from './_lib.mjs'
const server = await ensureServer('dev', 5179)
const BASE = 'http://localhost:5179'
let pass = 0, fail = 0
const check = (n, ok, d = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✔' : '✖'} ${n}${!ok && d ? `  — ${d}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 5000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch {} await sleep(100) } return false }
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true })
try {
  const ctx = await browser.createBrowserContext()
  const p = await ctx.newPage()
  await p.setViewport({ width: 1280, height: 800 })
  const shown = () => p.$('.guide-dlg')

  await p.goto(BASE + '/', { waitUntil: 'networkidle0' })
  await sleep(400)
  check('자동화 브라우저: 평소엔 자동으로 안 뜸', !(await shown()))

  await p.goto(BASE + '/?guide=auto', { waitUntil: 'networkidle0' })
  check('홈 처음 열기 → 자동 표시', await until(shown))
  const title = () => p.$eval('.guide-dlg h3', (e) => e.textContent)
  const t1 = await title()
  await p.keyboard.press('ArrowRight')
  check('→ = 다음 단계', await until(async () => (await title()) !== t1))
  await p.keyboard.press('ArrowLeft')
  check('← = 이전 단계', await until(async () => (await title()) === t1))
  const n = await p.$$eval('.guide-dlg .dots button', (b) => b.length)
  check('PC: 6단계(단축키 포함)', n === 6, String(n))
  await p.evaluate(() => history.back())
  check('뒤로가기 = 안내만 닫힘(홈 그대로)', await until(async () => !(await shown())) && (await p.evaluate(() => location.pathname)) === '/')

  await p.goto(BASE + '/?guide=auto', { waitUntil: 'networkidle0' })
  await sleep(400)
  check('같은 탭에선 한 번만(다시 열어도 안 뜸)', !(await shown()))

  await p.click('.guide-btn')
  check('홈 [사용 안내] 버튼 → 열림', await until(shown))
  await p.click('.guide-dlg .never')
  check('[다시 보지 않기] → 닫힘 + 저장', await until(async () => !(await shown())) && (await p.evaluate(() => localStorage.getItem('biew.guide.v1'))) === '1')
  await p.evaluate(() => sessionStorage.clear())
  await p.goto(BASE + '/?guide=auto', { waitUntil: 'networkidle0' })
  await sleep(400)
  check('다시 보지 않기 후: 새 탭(세션)에서도 자동으로 안 뜸', !(await shown()))
  await p.click('.guide-btn')
  check('그래도 버튼으로는 열림', await until(shown))
  check('열린 안내엔 [자동으로 다시 보기]', (await p.$eval('.guide-dlg .never', (b) => b.textContent)).includes('자동으로 다시'))
  for (let i = 0; i < 5; i++) await p.click('.guide-dlg footer .primary')
  check('마지막 단계 [닫기]', (await p.$eval('.guide-dlg footer .primary', (b) => b.textContent)).trim() === '닫기')
  await p.click('.guide-dlg footer .primary')
  check('[닫기] → 닫힘', await until(async () => !(await shown())))

  // 버전이 올라간 경우(저장값 < GUIDE_VERSION) → 다시 뜸
  await p.evaluate(() => { localStorage.setItem('biew.guide.v1', '0'); sessionStorage.clear() })
  await p.goto(BASE + '/?guide=auto', { waitUntil: 'networkidle0' })
  check('안내 버전이 바뀌면 다시 자동 표시', await until(shown))
  await p.keyboard.press('Escape')
  check('Esc = 닫기', await until(async () => !(await shown())))

  // 컨트롤러(로컬 송출): 자동으로 안 뜨고, ? → [전체 사용 안내], 열린 동안 → 가 송출을 넘기지 않음
  await p.evaluate(() => { localStorage.removeItem('biew.guide.v1'); sessionStorage.clear() })
  await p.goto(BASE + '/local?guide=auto', { waitUntil: 'networkidle0' })
  await p.waitForSelector('.control')
  await sleep(400)
  check('컨트롤러엔 자동으로 안 뜸', !(await shown()))
  await p.$$eval('button', (bs) => bs.find((b) => b.textContent.trim() === '?')?.click())
  await p.waitForSelector('.help .guide-open')
  await p.click('.help .guide-open')
  check('컨트롤러 ? → 전체 사용 안내', await until(shown) && !(await p.$('.help')))
  await p.keyboard.press('Escape')
  await until(async () => !(await shown()))

  // 폰: 전체 화면, 가로 넘침 없음, 단축키 단계 없음(모바일 OS)
  const m = await (await browser.createBrowserContext()).newPage()
  await m.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36')
  await m.setViewport({ width: 280, height: 640, isMobile: true, hasTouch: true })
  await m.goto(BASE + '/?guide=auto', { waitUntil: 'networkidle0' })
  check('폰: 자동 표시', await until(() => m.$('.guide-dlg')))
  const box = await m.$eval('.guide-dlg', (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height } })
  check('폰: 전체 화면', box.w === 280 && box.h >= 630, JSON.stringify(box))
  const steps = await m.$$eval('.guide-dlg .dots button', (b) => b.length)
  check('폰: 5단계(단축키 없음)', steps === 5, String(steps))
  let over = []
  for (let i = 0; i < steps; i++) {
    const o = await m.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('.guide-dlg *')].some((e) => e.getBoundingClientRect().right > innerWidth + 1))
    if (o) over.push(i + 1)
    await m.click('.guide-dlg footer .primary')
    await sleep(100)
  }
  check('폰 280px: 모든 단계 가로 넘침 없음', !over.length, `넘침 단계 ${over}`)
  await m.screenshot({ path: 'out/e2e/guide-w280.png' }).catch(() => {})
} finally {
  await browser.close()
  await server.stop()
  console.log(`\n${pass} 통과 / ${fail} 실패`)
  process.exit(fail ? 1 : 0)
}
