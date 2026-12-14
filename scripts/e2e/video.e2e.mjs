// 영상 장 E2E(로컬 송출 전용·일회성) — 테스트 영상은 브라우저에서 직접 만든다(캔버스 + 삐 소리, 더미). 서버·계정 안 씀.
// 넣기(재생 불가 파일 거름)·카드 첫 화면·송출 = 첫 화면 멈춤·[▶ 재생]/[⏸]/[⏮]·출력 창 재생·소리 막힘 → 출력 창 클릭으로 풀림·
// 다른 장으로 가면 멈춤·출력 창 새로고침해도 파일 다시 받음·컨트롤러 새로고침하면 "영상 없음"·기록에 안 남음.
import puppeteer from 'puppeteer-core'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { CHROME, OUT, ensureServer } from './_lib.mjs'
const server = await ensureServer('dev', 5179)
const BASE = 'http://localhost:5179'
let pass = 0, fail = 0
const check = (n, ok, d = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✔' : '✖'} ${n}${!ok && d ? `\n    ${d}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch {} await sleep(150) } return false }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biew-vid-'))

const seed = () => ({ version: Date.now(), origin: 'e2e', itemIndex: 0, slideIndex: 0, blank: false, frozen: null, style: {},
  setlist: [{ key: 'k0', songId: 'x0', title: 'Lorem A', slides: ['Lorem ipsum', 'Dolor sit'] }] })
const state = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('biew.live.v1:LOCAL')))
const outVideo = (o) => o.evaluate(() => { const v = document.querySelector('.output video'); return v ? { paused: v.paused, t: v.currentTime, muted: v.muted, ended: v.ended, w: v.videoWidth } : null })

/** 브라우저에서 4초짜리 webm(움직이는 색 + 440Hz) 만들기 */
async function makeVideo(page) {
  const b64 = await page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 })
    const g = c.getContext('2d')
    const ac = new AudioContext(); const osc = ac.createOscillator(); const dst = ac.createMediaStreamDestination(); osc.connect(dst); osc.start()
    const stream = new MediaStream([...c.captureStream(25).getVideoTracks(), ...dst.stream.getAudioTracks()])
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm' }); const parts = []
    rec.ondataavailable = (e) => parts.push(e.data)
    let f = 0; const iv = setInterval(() => { g.fillStyle = `hsl(${(f++ * 9) % 360} 80% 50%)`; g.fillRect(0, 0, 320, 180) }, 40)
    rec.start(); await new Promise((r) => setTimeout(r, 4000)); rec.stop(); await new Promise((r) => (rec.onstop = r)); clearInterval(iv); osc.stop()
    const buf = new Uint8Array(await new Blob(parts, { type: 'video/webm' }).arrayBuffer())
    let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return btoa(s)
  })
  return Buffer.from(b64, 'base64')
}

async function run(label) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
  try {
    const ctx = await browser.createBrowserContext()
    const p = await ctx.newPage()
    p.on('dialog', (d) => d.accept())
    await p.setViewport({ width: 1400, height: 900 })
    await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
    const clip = path.join(dir, 'Lorem clip.webm')
    if (!fs.existsSync(clip)) fs.writeFileSync(clip, await makeVideo(p))
    fs.writeFileSync(path.join(dir, 'broken.mp4'), Buffer.alloc(50000, 7))
    await p.evaluate((s) => localStorage.setItem('biew.live.v1:LOCAL', JSON.stringify(s)), seed())
    await p.goto(BASE + '/local', { waitUntil: 'networkidle0' })
    await p.waitForSelector('.cell .card')
    // 송출 창은 실제처럼 별도 창(팝업) — 탭으로 열면 가려진 탭이라 브라우저가 영상 읽기를 미룬다
    const tgt = browser.waitForTarget((t) => t.url().includes('/output/LOCAL'))
    await p.evaluate(() => window.open('/output/LOCAL', 'biew-out', 'popup,width=960,height=540'))
    const o = await (await tgt).page()
    if (label === 'B') {
      // 헤드리스 Chrome 은 클릭 없이도 '사용자 입력 있음'으로 쳐서 소리 막힘을 설정으로 못 만든다 →
      // 실제 Chrome 처럼 '이 창을 누르기 전엔 소리 있는 재생 거절'을 흉내 내고 다시 연다
      await o.evaluateOnNewDocument(() => {
        addEventListener('click', () => { window.__clicked = true }, true)
        const orig = HTMLMediaElement.prototype.play
        HTMLMediaElement.prototype.play = function () { return !this.muted && !window.__clicked ? Promise.reject(new DOMException('blocked', 'NotAllowedError')) : orig.call(this) }
      })
      await o.reload({ waitUntil: 'networkidle0' })
    }
    await o.waitForSelector('.output')
    await sleep(500)
    if (label === 'A') console.log('   (송출 창 보임:', await o.evaluate(() => document.visibilityState), ')')

    if (label === 'A') check('로컬 송출: [🎬 영상 추가] 버튼', !!(await p.$('.side-actions .vi-open')))
    await (await p.$('.side-actions .vi-file')).uploadFile(clip, path.join(dir, 'broken.mp4'))
    await until(async () => (await state(p)).setlist.length === 2, 25000)
    const s1 = await state(p)
    if (label === 'A') {
      check('영상 1개만 추가(재생 안 되는 파일은 거름)', s1.setlist.length === 2 && s1.setlist[1].songId === 'video' && s1.setlist[1].title === 'Lorem clip', JSON.stringify(s1.setlist.map((x) => x.title)))
      await until(async () => !!(await p.$('.vi-notice')))
      check('알림: 재생 안 되는 파일 안내', (await p.$eval('.vi-notice', (e) => e.textContent)).includes('broken.mp4'))
      check('송출 위치 그대로', s1.itemIndex === 0 && s1.slideIndex === 0)
      check('카드: 영상 첫 화면', await until(async () => p.$eval('[data-item="1"] .cell .card video', (v) => v.readyState >= 1)))
      check('곡 편집 버튼 없음·선곡 목록 🎬', !(await p.$$eval('[data-item="1"] h3 .h-btn', (bs) => bs.some((b) => b.textContent.trim() === '곡 편집'))) && (await p.$$eval('.set-wrap .items li', (ls) => ls[1].textContent.includes('🎬'))))
    }
    // 송출
    await p.$$eval('[data-item="1"] .cell .card', (cs) => cs[0].click())
    check(`${label}: 송출 = 출력 창에 영상, 첫 화면에서 멈춤`, await until(async () => { const v = await outVideo(o); return v && v.w > 0 && v.paused && v.t === 0 }), JSON.stringify(await outVideo(o)))
    check(`${label}: 컨트롤러에 [▶ 재생]`, await until(async () => (await p.$eval('.vc .play', (b) => b.textContent)).includes('재생')))
    await p.click('.vc .play')
    check(`${label}: [▶ 재생] → 출력 창 재생`, await until(async () => { const v = await outVideo(o); return v && !v.paused && v.t > 0.3 }), JSON.stringify(await outVideo(o)))
    const ov = await outVideo(o)
    if (label === 'A') {
      check('A: 소리 켜진 채 재생(muted 아님)', ov && !ov.muted, JSON.stringify(ov))
      check('A: 컨트롤러 모니터도 따라 재생(소리 없음)', await until(() => p.$eval('.monitors .screen video', (v) => !v.paused && v.muted)))
      check('A: 시간 표시', await until(async () => /0:0\d \/ 0:0\d/.test(await p.$eval('.vc .time', (e) => e.textContent))))
      await p.click('.vc .play')
      check('A: [⏸ 일시정지] → 출력 창 멈춤', await until(async () => (await outVideo(o))?.paused))
      await p.click('.vc .restart')
      check('A: [⏮ 처음부터] → 0초 멈춤', await until(async () => { const v = await outVideo(o); return v.paused && v.t === 0 }))
      // 출력 창 새로고침 → 컨트롤러에서 파일을 다시 받음
      await o.reload({ waitUntil: 'networkidle0' })
      check('A: 출력 창 새로고침해도 영상 다시 받음', await until(async () => (await outVideo(o))?.w > 0, 10000))
      // 다른 장으로 → 영상 사라짐
      await p.click('.vc .play'); await until(async () => !(await outVideo(o))?.paused)
      await p.$$eval('[data-item="0"] .cell .card', (cs) => cs[0].click())
      check('A: 다른 장으로 가면 영상 멈춤(사라짐)', await until(async () => !(await outVideo(o))))
      // 기록 저장: 영상 빠짐(단위 테스트로도 확인) — 컨트롤러 새로고침 → 영상 없음
      await p.reload({ waitUntil: 'networkidle0' }); await p.waitForSelector('.cell .card')
      check('A: 컨트롤러 새로고침 → 카드 "영상 없음"', await until(async () => (await p.$eval('[data-item="1"] .vt', (e) => e.textContent)).includes('영상 없음')))
      await p.$$eval('[data-item="1"] .cell .card', (cs) => cs[0].click())
      check('A: 송출하면 컨트롤러에 "영상 파일이 없습니다" 안내', await until(async () => (await p.$eval('.vc', (e) => e.textContent)).includes('영상 파일이 없습니다')))
      await p.screenshot({ path: path.join(OUT, 'video-missing.png') })
    } else {
      check('B: 소리 막힘 → 소리 없이 재생 + 컨트롤러 경고', ov?.muted && await until(async () => (await p.$eval('.vc', (e) => e.textContent)).includes('소리를 막아')), JSON.stringify(ov))
      await o.click('.output')
      check('B: 송출 창 클릭 → 소리 켜짐·경고 사라짐', await until(async () => !(await outVideo(o)).muted && !(await p.$eval('.vc', (e) => e.textContent)).includes('소리를 막아')))
      await p.screenshot({ path: path.join(OUT, 'video-playing.png') })
    }
  } finally { await browser.close() }
}

try {
  await run('A')
  await run('B')
} catch (e) { fail++; console.error('✖ 중단:', e.message) } finally {
  fs.rmSync(dir, { recursive: true, force: true })
  console.log(`\n${fail ? '✖' : '✔'} ${pass} 통과 / ${fail} 실패`)
  await server.stop()
  process.exit(fail ? 1 : 0)
}
