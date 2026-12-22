// [송출 창 닫기] E2E(로컬 송출, Lorem 더미) — 송출 창이 있을 때만 버튼·확인창 취소하면 그대로·확인하면 닫힘·
// 컨트롤러를 새로고침해 창 참조가 없어도(BroadcastChannel 요청) 닫힘·닫으면 '송출 창 없음' 표시.
import puppeteer from 'puppeteer-core'
import { CHROME, ensureServer } from './_lib.mjs'
const server = await ensureServer('dev', 5179)
const BASE = 'http://localhost:5179'
let pass = 0, fail = 0
const check = (n, ok, d = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✔' : '✖'} ${n}${!ok && d ? `\n    ${d}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch {} await sleep(150) } return false }
const seed = { version: Date.now(), origin: 'e2e', itemIndex: 0, slideIndex: 0, blank: false, frozen: null, style: {},
  setlist: [{ key: 'k0', songId: 'x0', title: 'Lorem A', slides: ['Lorem ipsum', 'Dolor sit'] }] }

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true })
try {
  const p = await browser.newPage()
  let answer = false, asked = ''
  p.on('dialog', (d) => { asked = d.message(); answer ? d.accept() : d.dismiss() })
  await p.setViewport({ width: 1400, height: 900 })
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
  await p.evaluate((s) => localStorage.setItem('biew.live.v1:LOCAL', JSON.stringify(s)), seed)
  await p.goto(BASE + '/local', { waitUntil: 'networkidle0' })
  await p.waitForSelector('.cell .card')
  check('송출 창 없으면 [송출 창 닫기] 없음', !(await p.$('.close-out')))

  const openOut = async () => {
    const tgt = browser.waitForTarget((t) => t.url().includes('/output/LOCAL'))
    await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '송출 창 열기').click())
    return (await tgt).page()
  }
  const outOpen = async () => (await browser.pages()).some((x) => x.url().includes('/output/LOCAL'))
  await openOut()
  await p.bringToFront()
  check('송출 창 열면 [송출 창 닫기] 보임', await until(() => p.$('.close-out')))

  await p.click('.close-out')
  await sleep(800)
  check('확인창에 바탕화면 경고', asked.includes('바탕화면'))
  check('취소하면 송출 창 그대로', await outOpen())

  answer = true
  await p.click('.close-out')
  check('확인하면 송출 창 닫힘', await until(async () => !(await outOpen()), 5000))
  check('닫은 뒤 "송출 창 없음"·버튼 숨김', await until(async () => !(await p.$('.close-out')) && (await p.$eval('.conn', (e) => e.textContent)).includes('없음'), 6000))

  // 컨트롤러를 새로고침해 창 참조가 없어도 닫히는지
  await openOut()
  await p.bringToFront()
  await p.reload({ waitUntil: 'networkidle0' })
  check('새로고침 뒤에도 [송출 창 닫기] 보임', await until(() => p.$('.close-out'), 8000))
  await p.click('.close-out')
  check('새로고침 뒤에도 닫힘(창 참조 없이)', await until(async () => !(await outOpen()), 5000))

  // 팝업 차단 회귀(2026-12-22): 두 번째 모니터 정보가 늦게 오거나(권한 묻는 창) 안 와도, 버튼은 기다림 없이 바로 창을 연다.
  // 예전 코드는 그 정보를 기다린 뒤 열어서, 늦으면 '누른 직후'가 지나 브라우저가 팝업으로 막았음
  const q = await browser.newPage()
  q.on('dialog', (d) => d.accept())
  await q.setViewport({ width: 1400, height: 900 })
  await q.evaluateOnNewDocument(() => { window.getScreenDetails = () => new Promise(() => {}) }) // 영영 안 옴
  await q.goto(BASE + '/local', { waitUntil: 'networkidle0' })
  await q.waitForSelector('.cell .card')
  const t0 = Date.now()
  const tgt = browser.waitForTarget((t) => t.url().includes('/output/LOCAL'), { timeout: 3000 }).catch(() => null)
  await q.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '송출 창 열기').click())
  const got = await tgt
  check('모니터 정보가 안 와도 송출 창이 바로 열림(1초 안)', !!got && Date.now() - t0 < 1000, got ? `${Date.now() - t0}ms` : '안 열림')
  await q.close()
  for (const x of await browser.pages()) if (x.url().includes('/output/LOCAL')) await x.close()

  // 그래도 막혔을 때(2026-12-22 사용자 요청): 사라지는 토스트 대신 남는 알림 줄 + [송출 창 열기] — 그 버튼 = 새 클릭이라 열림
  const r = await browser.newPage()
  await r.setViewport({ width: 1400, height: 900 })
  await r.evaluateOnNewDocument(() => { let n = 0; const o = window.open; window.open = function (...a) { return n++ < 2 ? null : o.apply(this, a) } }) // 두 번 막힘
  await r.goto(BASE + '/local', { waitUntil: 'networkidle0' })
  await r.waitForSelector('.cell .card')
  const clickTop = () => r.evaluate(() => [...document.querySelectorAll('header button')].find((b) => b.textContent.trim() === '송출 창 열기').click())
  await clickTop()
  check('막히면 알림 줄(버튼 포함)이 뜨고 토스트는 없음', await until(() => r.$('.pop-blocked button.primary')) && !(await r.$('.toast')))
  await sleep(8000)
  check('알림 줄은 시간이 지나도 남아 있음', !!(await r.$('.pop-blocked')))
  await r.click('.pop-blocked button.primary')
  check('두 번째도 막히면 확장·사이트 설정·직접 주소 안내', await until(async () => (await r.$eval('.pop-blocked', (e) => e.textContent)).includes('chrome://extensions') && (await r.$eval('.pop-blocked', (e) => e.textContent)).includes('/output/LOCAL')))
  const tgt2 = browser.waitForTarget((t) => t.url().includes('/output/LOCAL'), { timeout: 4000 }).catch(() => null)
  await r.click('.pop-blocked button.primary')
  check('알림 줄 버튼으로 송출 창 열림', !!(await tgt2))
  await r.bringToFront()
  check('열리면 알림 줄 사라짐', await until(async () => !(await r.$('.pop-blocked'))))
} catch (e) { fail++; console.log('✖ 중단:', e.message) }
finally { await browser.close(); await server.stop() }
console.log(`${fail ? '✖' : '✔'} ${pass} 통과 / ${fail} 실패`)
process.exit(fail ? 1 : 0)
