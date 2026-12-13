// txt 가져오기 E2E — 로컬 송출, Lorem 파일만. 서버·계정 안 씀.
// 여러 파일 → 선곡 맨 뒤(파일 이름 순서)·곡 목록엔 저장 안 함·송출 위치 그대로·EUC-KR·[곡 목록에 저장]·빼기 확인·고친 곡은 저장 묻기·폰 280px.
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
async function until(fn, ms = 6000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch {} await sleep(150) } return false }
const real = (sl) => sl.filter((x) => x !== 'biew-end:')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biew-txt-'))
const F = {
  '10 Sit.txt': Buffer.from('Sit amet\nconsectetur', 'utf8'),
  '2 Lorem.txt': Buffer.from('﻿Lorem ipsum\r\ndolor\r\n\r\nSed do\r\n\r\n\r\nUt enim', 'utf8'),
  '3 Euc.txt': Buffer.from([0x4c, 0x6f, 0x72, 0x65, 0x6d, 0x20, 0xb0, 0xa1]), // "Lorem " + EUC-KR 한 글자
  'empty.txt': Buffer.from('  \n\n', 'utf8'),
}
for (const [n, b] of Object.entries(F)) fs.writeFileSync(path.join(dir, n), b)
const paths = Object.keys(F).map((n) => path.join(dir, n))

const seed = () => ({ version: Date.now(), origin: 'e2e', itemIndex: 0, slideIndex: 0, blank: false, frozen: null, style: {},
  setlist: [{ key: 'k0', songId: 'nowhere', title: 'Lorem A', slides: ['Lorem\nipsum', 'Dolor'] }] })
const state = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('biew.live.v1:LOCAL')))
const pendingAll = (p) => p.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('biew'); r.onsuccess = () => { const g = r.result.transaction('pending').objectStore('pending').getAll(); g.onsuccess = () => { res(g.result.map((x) => ({ id: x.id, title: x.title, n: x.slides.length }))); r.result.close() } }
}))
async function open(p, w, mobile) {
  await p.setViewport({ width: w, height: mobile ? 700 : 900, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile })
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
  await p.evaluate((s) => localStorage.setItem('biew.live.v1:LOCAL', JSON.stringify(s)), seed())
  await p.goto(BASE + '/local', { waitUntil: 'networkidle0' })
  await p.waitForSelector('.cell .card')
}

let browser
try {
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true })
  const p = await (await browser.createBrowserContext()).newPage()
  const dialogs = []
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept() })
  await open(p, 1400, false)
  check('PC: [📄 txt 가져오기] 버튼', !!(await p.$('.side-actions .ti-open')))
  const v0 = await state(p)
  const input = await p.$('.side-actions .ti-file')
  await input.uploadFile(...paths)
  await until(async () => (await state(p)).setlist.length === 4)
  const s1 = await state(p)
  check('3곡 추가(빈 파일 제외)', s1.setlist.length === 4, `${s1.setlist.length}`)
  check('파일 이름 순서(2 < 3 < 10)', JSON.stringify(s1.setlist.slice(1).map((x) => x.title)) === JSON.stringify(['2 Lorem', '3 Euc', '10 Sit']), s1.setlist.map((x) => x.title).join('|'))
  check('songId = file:', s1.setlist.slice(1).every((x) => x.songId.startsWith('file:')))
  check('빈 줄로 장 나눔(BOM·CRLF)', real(s1.setlist[1].slides).length === 3 && real(s1.setlist[1].slides)[0] === 'Lorem ipsum\ndolor')
  check('EUC-KR 읽기', real(s1.setlist[2].slides)[0] === 'Lorem 가')
  check('송출 위치 그대로', s1.itemIndex === 0 && s1.slideIndex === 0 && s1.itemIndex === v0.itemIndex)
  check('곡 목록엔 저장 안 함', (await pendingAll(p)).length === 0)
  await until(async () => !!(await p.$('.ti-notice')))
  const note = await p.$eval('.ti-notice', (e) => ({ t: e.textContent, warn: e.classList.contains('warn') }))
  check('알림: 추가 + 가사 없음 파일', note.t.includes('3곡') && note.t.includes('empty.txt') && note.warn, note.t)
  check('제목 줄 📄 파일 + [곡 목록에 저장], [곡 편집] 없음', !!(await p.$('[data-item="1"] h3 .file-tag')) && !!(await p.$('[data-item="1"] h3 .reg-item')) && !(await p.$$eval('[data-item="1"] h3 .h-btn', (bs) => bs.some((b) => b.textContent.trim() === '곡 편집'))))
  check('선곡 목록에 📄', (await p.$$eval('.set-wrap .items li', (ls) => ls.map((l) => l.textContent.includes('📄')))).join() === 'false,true,true,true')

  // [곡 목록에 저장]
  await p.$eval('[data-item="1"] h3 .reg-item', (b) => b.click())
  await until(async () => !(await state(p)).setlist[1].songId.startsWith('file:'))
  const s2 = await state(p)
  const pend = await pendingAll(p)
  check('[곡 목록에 저장] → 이 기기 새 곡', pend.length === 1 && pend[0].title === '2 Lorem' && pend[0].n === 3 && pend[0].id === s2.setlist[1].songId, JSON.stringify(pend))
  await sleep(200)
  check('저장 후 📄·버튼 사라지고 [곡 편집] 생김', !(await p.$('[data-item="1"] h3 .file-tag')) && (await p.$$eval('[data-item="1"] h3 .h-btn', (bs) => bs.some((b) => b.textContent.trim() === '곡 편집'))))
  check('저장 후 "변경됨" 아님', !(await p.$('[data-item="1"] h3 .changed')))

  // 같은 제목 → 확인
  dialogs.length = 0
  const dupPath = path.join(dir, '2 Lorem.txt')
  await input.uploadFile(dupPath)
  await until(async () => (await state(p)).setlist.length === 5)
  await p.$eval('[data-item="4"] h3 .reg-item', (b) => b.click())
  await until(async () => dialogs.length > 0)
  check('같은 제목이면 확인', dialogs.some((m) => m.includes('같은 제목')), dialogs.join('|'))

  // 고치지 않은 가져온 곡 빼기 = 일반 확인(파일은 그대로 안내)
  dialogs.length = 0
  await p.$eval('[data-item="3"] h3 .exclude', (b) => b.click())
  await until(async () => (await state(p)).setlist.length === 4)
  check('안 고친 곡 빼기 = 확인 한 번(파일 그대로 안내)', dialogs.length === 1 && dialogs[0].includes('txt 파일'), dialogs.join('|'))

  // 고친 가져온 곡 빼기 → 저장 묻기
  await p.$$eval('[data-item="2"] .cell .more', (bs) => bs[0].click())
  await p.waitForSelector('.more-menu'); await p.click('.more-menu .m-copy'); await sleep(200)
  check('고치면 📄 유지', !!(await p.$('[data-item="2"] h3 .file-tag')))
  await p.$eval('[data-item="2"] h3 .exclude', (b) => b.click())
  check('고친 곡 빼기 → [저장하고 제외] 묻기', await until(async () => !!(await p.$('.xc'))))
  await p.click('.xc .save')
  await until(async () => (await state(p)).setlist.length === 3)
  const pend2 = await pendingAll(p)
  check('[저장하고 제외] → 곡 목록에 새 곡(고친 장 포함)', pend2.some((x) => x.title === '3 Euc' && x.n === 2), JSON.stringify(pend2))

  // ── 폰 280px ──
  const m = await (await browser.createBrowserContext()).newPage()
  await open(m, 280, true)
  await m.$$eval('.dock button', (bs) => bs[1].click()); await sleep(400)
  const head = await m.$eval('.set-wrap .sheet-head', (h) => [...h.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1) }).length)
  check('폰 280px: 선곡 창 머리 버튼 화면 안', head === 0 && !!(await m.$('.set-wrap .sheet-head .ti-open')), `${head}개`)
  await m.screenshot({ path: path.join(OUT, 'txtimport-280.png') })
  await (await m.$('.set-wrap .ti-file')).uploadFile(path.join(dir, '10 Sit.txt'))
  check('폰: 가져오기 동작', await until(async () => (await state(m)).setlist.length === 2))
} catch (e) { fail++; console.error('✖ 중단:', e.message) } finally {
  await browser?.close()
  fs.rmSync(dir, { recursive: true, force: true })
  console.log(`\n${fail ? '✖' : '✔'} ${pass} 통과 / ${fail} 실패`)
  await server.stop()
  process.exit(fail ? 1 : 0)
}
