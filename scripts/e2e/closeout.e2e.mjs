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
} catch (e) { fail++; console.log('✖ 중단:', e.message) }
finally { await browser.close(); await server.stop() }
console.log(`${fail ? '✖' : '✔'} ${pass} 통과 / ${fail} 실패`)
process.exit(fail ? 1 : 0)
