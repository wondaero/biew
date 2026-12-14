// 성능 측정(Lorem 더미만) — 배포용 빌드(vite preview), CPU N배 느리게(기본 4 = 느린 교회 PC 가정).
// 곡 목록 1,100곡 + 선곡 12곡×12장. 측정: 컨트롤러 첫 화면, 카드 클릭 → 출력 창 반영, → 키 → 컨트롤러 반영, 곡 검색 입력 반응, 긴 작업(50ms+), JS 메모리.
// 사용: npm run build && node scripts/e2e/perf.mjs [CPU배수]
import puppeteer from 'puppeteer-core'
import { CHROME, ensureServer } from './_lib.mjs'
const CPU = Number(process.argv[2] ?? 4)
const server = await ensureServer('preview', 5199)
const BASE = 'http://localhost:5199'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const W = 'Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua'.split(' ')
let seed = 1
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const line = () => Array.from({ length: 4 + Math.floor(rnd() * 4) }, () => W[Math.floor(rnd() * W.length)]).join(' ')
const slide = () => Array.from({ length: 2 + Math.floor(rnd() * 3) }, line).join('\n')
const songs = Array.from({ length: 1100 }, (_, i) => ({ id: `perf-${i}`, title: `${W[i % W.length]} ${W[(i * 7) % W.length]} ${i}`, slides: Array.from({ length: 6 + (i % 10) }, slide), source_file: null, updated_at: '2026-01-01T00:00:00Z', deleted_at: null }))
const setlist = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, songId: `perf-${i * 3}`, title: songs[i * 3].title, slides: Array.from({ length: 12 }, slide) }))
const live = { version: Date.now(), origin: 'perf', itemIndex: 0, slideIndex: 0, blank: false, frozen: null, style: {}, setlist }
const stat = (a) => { const s = [...a].sort((x, y) => x - y); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))]; return `중앙 ${q(0.5).toFixed(0)}ms · 90% ${q(0.9).toFixed(0)}ms · 최대 ${s[s.length - 1].toFixed(0)}ms (n=${s.length})` }

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] })
try {
  const ctx = await browser.createBrowserContext()
  const p = await ctx.newPage()
  await p.setViewport({ width: 1400, height: 900 })
  await p.evaluateOnNewDocument(() => {
    window.__long = []
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration))).observe({ type: 'longtask', buffered: true }) } catch {}
  })
  // 앱이 저장소를 만들게 한 뒤 곡·선곡 심기
  await p.goto(BASE + '/local', { waitUntil: 'networkidle0' })
  await p.evaluate(async (songs, live) => {
    localStorage.setItem('biew.live.v1:LOCAL', JSON.stringify(live))
    await new Promise((res, rej) => {
      const r = indexedDB.open('biew')
      r.onsuccess = () => { const t = r.result.transaction('songs', 'readwrite'); const st = t.objectStore('songs'); songs.forEach((s) => st.put(s)); t.oncomplete = () => { r.result.close(); res() }; t.onerror = rej }
      r.onerror = rej
    })
  }, songs, live)
  const cdp = await p.createCDPSession()
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU })
  console.log(`CPU ${CPU}배 느리게 · 곡 ${songs.length} · 선곡 ${setlist.length}곡×12장\n`)

  // 1) 첫 화면
  const t0 = Date.now()
  await p.goto(BASE + '/local', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('.cell .card')
  const tCards = Date.now() - t0
  await p.waitForNetworkIdle({ idleTime: 500 }).catch(() => {})
  const nav = await p.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; const lcp = performance.getEntriesByType('largest-contentful-paint').pop(); return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, cards: document.querySelectorAll('.cell .card').length } })
  console.log(`① 컨트롤러 열기: 카드 보이기까지 ${tCards}ms · DOMContentLoaded ${nav.dcl.toFixed(0)}ms · 카드 ${nav.cards}장`)
  const longOpen = await p.evaluate(() => window.__long.splice(0))
  console.log(`   열 때 긴 작업 ${longOpen.length}개, 합계 ${longOpen.reduce((a, b) => a + b, 0).toFixed(0)}ms, 최대 ${Math.max(0, ...longOpen).toFixed(0)}ms`)

  // 2) 출력 창
  const o = await ctx.newPage()
  await o.setViewport({ width: 960, height: 540 })
  await o.goto(BASE + '/output/LOCAL', { waitUntil: 'networkidle0' })
  await o.evaluate(() => { window.__chg = []; new MutationObserver(() => window.__chg.push(performance.timeOrigin + performance.now())).observe(document.body, { subtree: true, childList: true, characterData: true }) })
  const ocdp = await o.createCDPSession(); await ocdp.send('Emulation.setCPUThrottlingRate', { rate: CPU })
  await p.bringToFront()
  const lat = [], ctl = []
  const cards = await p.$$('.cell:not(.end-cell) .card')
  for (let n = 0; n < 25; n++) {
    const idx = (n * 37 + 5) % cards.length
    await cards[idx].scrollIntoView()
    await o.evaluate(() => (window.__chg = []))
    const tc = await p.evaluate((i) => { const c = document.querySelectorAll('.cell:not(.end-cell) .card')[i]; const t = performance.timeOrigin + performance.now(); c.click(); return t }, idx)
    await sleep(400)
    const ch = await o.evaluate(() => window.__chg[0] ?? null)
    if (ch) lat.push(ch - tc)
  }
  console.log(`② 카드 클릭 → 출력 창 화면 바뀜: ${lat.length ? stat(lat) : '측정 실패'}`)

  // 3) → 키 → 컨트롤러 카드 표시
  await p.evaluate(() => document.activeElement?.blur())
  for (let n = 0; n < 25; n++) {
    const t = await p.evaluate(() => new Promise((res) => {
      const before = document.querySelector('.card.live')
      const t0 = performance.now()
      const mo = new MutationObserver(() => { const now = document.querySelector('.card.live'); if (now && now !== before) { mo.disconnect(); requestAnimationFrame(() => res(performance.now() - t0)) } })
      mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] })
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      setTimeout(() => { mo.disconnect(); res(-1) }, 2000)
    }))
    if (t >= 0) ctl.push(t)
  }
  console.log(`③ → 키 → 컨트롤러 송출 표시(다음 그리기까지): ${ctl.length ? stat(ctl) : '측정 실패'}`)
  const longNav = await p.evaluate(() => window.__long.splice(0))
  console.log(`   이동 중 긴 작업 ${longNav.length}개, 최대 ${Math.max(0, ...longNav).toFixed(0)}ms`)

  // 4) 곡 검색
  await p.keyboard.press('/')
  await p.waitForSelector('input[type="search"]')
  await sleep(800)
  const typ = []
  for (const q of ['lor', 'dolor', 'magna 1', 'tempor 99', 'xyz']) {
    await p.$eval('input[type="search"]', (e) => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })) })
    await sleep(200)
    for (let k = 1; k <= q.length; k++) {
      const t = await p.evaluate((v) => new Promise((res) => {
        const e = document.querySelector('input[type="search"]'); const t0 = performance.now()
        e.value = v; e.dispatchEvent(new Event('input', { bubbles: true }))
        requestAnimationFrame(() => setTimeout(() => res(performance.now() - t0)))
      }), q.slice(0, k))
      typ.push(t)
    }
  }
  console.log(`④ 곡 검색 글자 입력 → 결과 그리기: ${stat(typ)}`)
  const longS = await p.evaluate(() => window.__long.splice(0))
  console.log(`   검색 중 긴 작업 ${longS.length}개, 최대 ${Math.max(0, ...longS).toFixed(0)}ms`)

  const mem = await p.evaluate(() => performance.memory ? (performance.memory.usedJSHeapSize / 1048576).toFixed(1) : '?')
  const omem = await o.evaluate(() => performance.memory ? (performance.memory.usedJSHeapSize / 1048576).toFixed(1) : '?')
  const dom = await p.evaluate(() => document.getElementsByTagName('*').length)
  console.log(`⑤ JS 메모리: 컨트롤러 ${mem}MB · 출력 창 ${omem}MB · 컨트롤러 DOM ${dom}개`)
} finally { await browser.close(); await server.stop() }
