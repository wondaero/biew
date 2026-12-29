// 곡 목록 줄 누르기(2026-12-29): 줄 탭 = 선곡 추가, 오른쪽 [✎ 수정] = 편집기. 폰에서 목록을 밀거나·관성 스크롤을 멈추려 손을 대거나·
// 길게 누르면 들어가지 않아야 함(src/lib/tapGuard.ts). + 화면별 확대 정책(src/lib/zoom.ts). 로컬 송출, Lorem 곡 60개. 서버·계정 안 씀.
import puppeteer from 'puppeteer-core'
import { CHROME, ensureServer } from './_lib.mjs'
const server = await ensureServer('dev', 5179)
const BASE = 'http://localhost:5179'
let pass = 0, fail = 0
const check = (n, ok, d = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✔' : '✖'} ${n}${!ok && d ? `  — ${d}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const count = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('biew.live.v1:LOCAL')).setlist.length)
const viewport = (p) => p.$eval('meta[name=viewport]', (m) => m.content)

const b = await puppeteer.launch({ executablePath: CHROME, headless: true })
try {
  const m = await (await b.createBrowserContext()).newPage()
  await m.setUserAgent(IPHONE)
  await m.evaluateOnNewDocument(() => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 }))
  await m.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await m.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
  await m.evaluate(async () => {
    localStorage.setItem('biew.guide.v1', '9')
    localStorage.setItem('biew.live.v1:LOCAL', JSON.stringify({ version: Date.now(), origin: 'e2e', itemIndex: 0, slideIndex: 0, blank: false, frozen: null, style: {}, setlist: [] }))
    await new Promise((res, rej) => {
      const r = indexedDB.open('biew', 4)
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('songs', { keyPath: 'id' }); d.createObjectStore('meta'); d.createObjectStore('pending', { keyPath: 'id' }); d.createObjectStore('media', { keyPath: 'id' }); d.createObjectStore('history', { keyPath: 'id' }).createIndex('scope', 'scope') }
      r.onsuccess = () => { const t = r.result.transaction('songs', 'readwrite'); const now = new Date().toISOString(); for (let i = 0; i < 60; i++) t.objectStore('songs').put({ id: 'lib-' + i, title: `Lorem ${String(i).padStart(2, '0')}`, slides: i % 2 ? ['Lorem ipsum', 'Sed do'] : ['.', 'Lorem ipsum'], source_file: null, updated_at: now, deleted_at: null }); t.oncomplete = () => { r.result.close(); res() }; t.onerror = rej }
      r.onerror = rej
    })
  })
  await m.goto(BASE + '/local', { waitUntil: 'networkidle0' })
  check('컨트롤러: 손가락 확대 금지', (await viewport(m)).includes('user-scalable=no'), await viewport(m))
  check('두 번 누르기 확대 끔(touch-action)', (await m.evaluate(() => getComputedStyle(document.documentElement).touchAction)) === 'manipulation')
  await m.$$eval('nav.dock button', (bs) => bs.find((x) => x.textContent?.includes('곡 목록'))?.click())
  await m.waitForSelector('.srch input.search')
  await m.$eval('.srch input.search', (e) => { e.value = 'Lorem'; e.dispatchEvent(new Event('input')) })
  await m.waitForSelector('.srch ol.hits li .edit')
  await sleep(300)

  const cdp = await m.createCDPSession()
  const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  // 지금 목록 안에 보이는 줄 중 k번째(스크롤한 뒤에도 화면 안의 줄을 누르게)
  const rowPt = (k) => m.$$eval('.srch ol.hits li', (ls, k) => { const box = ls[0].parentElement.getBoundingClientRect(); const vis = ls.filter((l) => { const r = l.getBoundingClientRect(); return r.top >= box.top && r.bottom <= box.bottom }); const r = vis[k].querySelector('.title').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 } }, k)
  const tapAt = async ({ x, y }, hold = 60) => { await touch('touchStart', x, y); await sleep(hold); await touch('touchEnd'); await sleep(250) }
  const scrollTop = () => m.$eval('.srch ol.hits', (e) => e.scrollTop)

  const okRows = await m.$$eval('.srch ol.hits li', (ls) => ls.map((l) => !!l.querySelector('.badge.ok')))
  check('검수 뱃지: 첫 장 "." 인 곡만(짝수 번호 곡)', okRows.length === 60 && okRows.every((v, i) => v === (i % 2 === 0)), okRows.slice(0, 6).join(','))
  check('목록이 스크롤 가능(60곡)', await m.$eval('.srch ol.hits', (e) => e.scrollHeight > e.clientHeight + 100))
  await tapAt(await rowPt(1))
  check('줄 탭 → 선곡에 추가', (await count(m)) === 1, String(await count(m)))
  check('추가한 줄이 초록으로 깜빡', !!(await m.$('.srch ol.hits li.flash')))
  await sleep(800)

  // 밀어서 스크롤 — 들어가면 안 됨
  const s0 = await scrollTop()
  const p0 = await rowPt(6)
  await touch('touchStart', p0.x, p0.y)
  for (let k = 1; k <= 8; k++) { await touch('touchMove', p0.x, p0.y - k * 25); await sleep(16) }
  await touch('touchEnd'); await sleep(30)
  check('밀기 → 목록이 스크롤됨', (await scrollTop()) > s0 + 50, `${s0} → ${await scrollTop()}`)
  // 스크롤 직후(관성 멈추려) 탭 — 들어가면 안 됨
  await touch('touchStart', p0.x, p0.y); await sleep(40); await touch('touchEnd'); await sleep(300)
  check('밀기 + 스크롤 직후 탭 → 선곡 그대로', (await count(m)) === 1, String(await count(m)))
  // 조금 꾸물거려도(5px 이하 흔들림) 탭은 탭
  await sleep(400)
  const p1 = await rowPt(3)
  await touch('touchStart', p1.x, p1.y); await touch('touchMove', p1.x + 3, p1.y + 2); await sleep(60); await touch('touchEnd'); await sleep(300)
  check('스크롤이 멈춘 뒤 탭(살짝 흔들림) → 추가', (await count(m)) === 2, String(await count(m)))
  // 길게 누르기 — 들어가면 안 됨
  await sleep(400)
  await tapAt(await rowPt(4), 700)
  check('길게 누르기 → 선곡 그대로', (await count(m)) === 2, String(await count(m)))
  // [✎ 수정] → 편집기, 선곡 그대로
  const ep = await m.$$eval('.srch ol.hits li', (ls) => { const box = ls[0].parentElement.getBoundingClientRect(); const l = ls.find((l) => l.getBoundingClientRect().top >= box.top); const r = l.querySelector('.edit').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
  await tapAt(ep); await sleep(300)
  check('[✎ 수정] → 편집기 열림, 선곡 그대로', !!(await m.$('.dialog textarea')) && (await count(m)) === 2)
  await m.keyboard.press('Escape'); await sleep(300)

  // 보기 화면은 손가락 확대 허용(눈이 불편한 분), iOS 는 입력칸 저절로 확대만 막음
  await m.goto(BASE + '/123456', { waitUntil: 'domcontentloaded' }); await sleep(500)
  check('보기 화면: 손가락 확대 허용(iOS — 저절로 확대만 막음)', (await viewport(m)) === 'width=device-width, initial-scale=1, maximum-scale=1', await viewport(m))
  const a = await (await b.createBrowserContext()).newPage()
  await a.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await a.goto(BASE + '/123456', { waitUntil: 'domcontentloaded' }); await sleep(500)
  check('보기 화면(안드로이드·PC): 제한 없음', (await viewport(a)) === 'width=device-width, initial-scale=1', await viewport(a))
  await a.goto(BASE + '/', { waitUntil: 'domcontentloaded' }); await sleep(500)
  check('홈: 손가락 확대 금지', (await viewport(a)).includes('user-scalable=no'), await viewport(a))

  // PC 마우스: 클릭 = 추가(가드 영향 없음)
  const p = await (await b.createBrowserContext()).newPage()
  await p.setViewport({ width: 1400, height: 900 })
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
  await p.evaluate(() => { localStorage.setItem('biew.guide.v1', '9'); localStorage.setItem('biew.live.v1:LOCAL', JSON.stringify({ version: Date.now(), origin: 'e2e', itemIndex: 0, slideIndex: 0, blank: false, frozen: null, style: {}, setlist: [] })) })
  await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('biew', 4); r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('songs', { keyPath: 'id' }); d.createObjectStore('meta'); d.createObjectStore('pending', { keyPath: 'id' }); d.createObjectStore('media', { keyPath: 'id' }); d.createObjectStore('history', { keyPath: 'id' }).createIndex('scope', 'scope') }; r.onsuccess = () => { const t = r.result.transaction('songs', 'readwrite'); t.objectStore('songs').put({ id: 'lib-0', title: 'Lorem pc', slides: ['Lorem'], source_file: null, updated_at: new Date().toISOString(), deleted_at: null }); t.oncomplete = () => { r.result.close(); res() } } }))
  await p.goto(BASE + '/local', { waitUntil: 'networkidle0' })
  await p.click('.side-actions .find'); await p.waitForSelector('.srch input.search')
  await p.type('.srch input.search', 'Lorem'); await p.waitForSelector('.srch ol.hits li .edit')
  await p.click('.srch ol.hits li .title'); await sleep(300)
  check('PC: 줄 클릭 → 추가', (await count(p)) === 1)
} catch (e) { fail++; console.error('✖ 중단:', e.message) } finally {
  await b.close()
  console.log(`\n${fail ? '✖' : '✔'} ${pass} 통과 / ${fail} 실패`)
  await server.stop()
  process.exit(fail ? 1 : 0)
}
