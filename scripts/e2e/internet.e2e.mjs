// 인터넷 송출 E2E(서버가 상태의 원본): 호스트 PC · 리모컨(비로그인) · 보기. 데이터는 Lorem 더미만. 가사/키 출력 안 함.
import puppeteer from 'puppeteer-core'
import { randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { CHROME, ensureServer } from './_lib.mjs'

const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
const server = await ensureServer('dev', 5179) // 개발 서버가 없으면 띄우고 끝나면 끈다
const BASE = 'http://localhost:5179'

let pass = 0, fail = 0
const check = (n, ok, d = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✔' : '✖'} ${n}${!ok && d ? `  — ${d}` : ''}`) }
const errors = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 15000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch { /* retry */ } await sleep(250) }
  return false
}
const email = `e2e-${randomBytes(4).toString('hex')}@example.test`
const password = randomBytes(12).toString('base64url')
let userId, code, browser
const lorem = (t) => ['Lorem ipsum dolor', 'Sed do eiusmod', 'Ut enim ad minim', 'Duis aute irure'].map((s) => `${s}\n${t}`)
const seed = () => ({
  version: Date.now(), origin: 'e2e', itemIndex: 0, slideIndex: 0, blank: false, frozen: null, style: {},
  setlist: ['Lorem A', 'Ipsum B', 'Dolor C'].map((t, i) => ({ key: 'k' + i, songId: 'dummy-' + i, title: t, slides: lorem(t) })),
})

try {
  const u = await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { role: 'staff' } })
  if (u.error) throw new Error('임시 계정 생성 실패: ' + u.error.message)
  userId = u.data.user.id
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] })
  const mk = async (label, w, h, ctx) => {
    ctx ??= await browser.createBrowserContext()
    const p = await ctx.newPage()
    await p.setViewport({ width: w, height: h })
    p.on('pageerror', (e) => errors.push(`${label}: ${String(e.message).slice(0, 160)}`))
    p.on('dialog', (d) => d.accept())
    return p
  }
  const hostCtx = await browser.createBrowserContext()
  let host = await mk('host', 1400, 900, hostCtx)
  const remote = await mk('remote', 390, 844)
  const viewer = await mk('viewer', 390, 844)
  const text = (p, sel) => p.$eval(sel, (e) => e.textContent ?? '').catch(() => '')
  const pgm = (p = host) => text(p, '.bar.pgm span')
  const viewerCur = async () => `${await text(viewer, 'header strong')}|${(await text(viewer, '.slide.cur')).split('\n')[0]}`

  // ── 홈: 로컬/인터넷 구분, 인터넷 채널 만들기(그때 로그인) ──
  await host.goto(BASE + '/', { waitUntil: 'networkidle0' })
  check('홈(넓은 PC): 로컬 송출 버튼이 강조(예배용 기본)', await host.$eval('.hd-tools button.local-open', (b) => b.classList.contains('primary')).catch(() => false))
  await host.click('button.create-open')
  await host.waitForSelector('input[name=username]', { timeout: 5000 })
  await host.type('input[name=username]', email)
  await host.type('input[name=password]', password)
  await host.locator('form.login button').click()
  await host.waitForSelector('input[placeholder^="채널 제목 ("]', { timeout: 10000 })
  await host.type('input[placeholder^="채널 제목 ("]', 'Lorem 채널')
  await host.type('input[name=ctlpw]', 'ctlpass1')
  await host.click('form button.primary') // 채널 만들기
  await host.waitForFunction(() => /^\/(\d{6}\/control|control\/[A-Z2-9]{6})$/.test(location.pathname), { timeout: 15000 })
  code = new URL(host.url()).pathname.match(/^\/(?:(\d{6})\/control|control\/([A-Z2-9]{6}))$/)?.slice(1).find(Boolean) // 숫자 /123456/control · 예전 /control/ABC234
  check('호스트 화면 + 서버 연결', !!(await host.$('aside.side .set-wrap')) && await until(() => host.$('button.share.live')))

  // 선곡(Lorem) → 로그아웃(저장된 로그인 지움) + 새로고침 → 호스트 토큰만으로 호스트 유지 + 서버에 올라감
  await host.evaluate((c, s) => {
    localStorage.setItem('biew.live.v1:' + c, JSON.stringify(s))
    for (const k of Object.keys(localStorage)) if (/^sb-.+-auth-token$/.test(k)) localStorage.removeItem(k)
  }, code, seed())
  await host.reload({ waitUntil: 'networkidle0' })
  check('로그아웃 상태 새로고침에도 호스트 + 서버 연결', !!(await host.$('aside.side .set-wrap')) && await until(() => host.$('button.share.live')))
  const serverState = async () => (await admin.from('channels').select('state').eq('code', code).single()).data?.state
  check('PC 선곡이 서버(원본)에 올라감', await until(async () => (await serverState())?.setlist?.length === 3))

  // ── 리모컨: 폰별 잠금 ──
  await remote.goto(`${BASE}/control/${code}`, { waitUntil: 'networkidle0' })
  await remote.waitForSelector('input[name=ctlpw]', { timeout: 10000 })
  for (let i = 0; i < 5; i++) {
    await remote.$eval('input[name=ctlpw]', (e) => { e.value = ''; e.dispatchEvent(new Event('input')) })
    await remote.type('input[name=ctlpw]', 'wrong-' + i)
    await remote.keyboard.press('Enter')
    await until(async () => (await text(remote, '.err')).length > 0, 5000)
    await sleep(300)
  }
  check('5번 틀린 폰은 잠김', (await text(remote, '.err')).includes('시도가 너무 많습니다'))
  const phone2 = await mk('phone2', 390, 844)
  await phone2.goto(`${BASE}/control/${code}`, { waitUntil: 'networkidle0' })
  await phone2.waitForSelector('input[name=ctlpw]', { timeout: 10000 })
  await phone2.type('input[name=ctlpw]', 'ctlpass1')
  await phone2.keyboard.press('Enter')
  check('다른 폰은 잠기지 않고 입장', !!(await phone2.waitForSelector('.control.remote', { timeout: 10000 }).catch(() => null)))
  await phone2.close()
  // 잠긴 폰: 잠금 해제(1분) 대신 기록을 지우고 진행
  await remote.evaluate((c) => localStorage.removeItem('biew.lock.control.' + c), code)
  await remote.$eval('input[name=ctlpw]', (e) => { e.value = ''; e.dispatchEvent(new Event('input')) })
  await remote.type('input[name=ctlpw]', 'ctlpass1')
  await remote.keyboard.press('Enter')
  check('리모컨 입장 + 서버 상태 표시(곡 3개)', !!(await remote.waitForSelector('.control.remote', { timeout: 10000 }).catch(() => null)) && await until(async () => (await remote.$$('.song')).length === 3))

  // ── 리모컨 조작 → 서버 적용 → PC·보기 ──
  await viewer.goto(`${BASE}/view/${code}`, { waitUntil: 'networkidle0' })
  check('보기: 서버에서 현재 상태', await until(async () => (await viewerCur()) === 'Lorem A|Lorem ipsum dolor'))
  await remote.click('button[title^="다음"]')
  check('리모컨 ▶ → PC 따라감(Lorem A 2/4)', await until(async () => (await pgm()).includes('Lorem A · 2/4')))
  check('리모컨 ▶ → 보기 따라감', await until(async () => (await viewerCur()) === 'Lorem A|Sed do eiusmod'))
  await remote.click('.song[data-item="1"] .card')
  check('리모컨 점프 → PC Ipsum B 1/4', await until(async () => (await pgm()).includes('Ipsum B · 1/4')))

  // ── FREEZE(PC) 중 리모컨 ▶: 송출 고정 ──
  await host.bringToFront()
  await host.click('button.freeze')
  await sleep(800)
  await remote.click('button[title^="다음"]')
  await sleep(2000)
  check('FREEZE 중 리모컨 ▶ → PC 송출(PGM) 고정', (await pgm()).includes('Ipsum B · 1/4'))
  check('FREEZE 중 보기도 고정', (await viewerCur()) === 'Ipsum B|Lorem ipsum dolor')
  await host.bringToFront()
  await host.click('button.freeze')
  check('FREEZE 해제 → 컨트롤러 위치(Ipsum B 2/4) 송출', await until(async () => (await pgm()).includes('Ipsum B · 2/4')))
  check('해제 후 보기도 따라감', await until(async () => (await viewerCur()) === 'Ipsum B|Sed do eiusmod'))

  // ── PC 꺼짐: 리모컨·보기는 서버로 계속 ──
  await host.close()
  await remote.click('button[title^="다음"]')
  check('PC 꺼져도 리모컨 ▶ → 보기 따라감(서버가 원본)', await until(async () => (await viewerCur()) === 'Ipsum B|Ut enim ad minim'))
  host = await mk('host2', 1400, 900, hostCtx)
  await host.goto(`${BASE}/control/${code}`, { waitUntil: 'networkidle0' })
  check('PC 다시 켜면 서버 상태(Ipsum B 3/4)를 이어받음', await until(async () => (await pgm()).includes('Ipsum B · 3/4')))

  // ── PC 인터넷 끊김: PC 송출 계속 → 다시 연결되면 PC 기준 ──
  await until(() => host.$('button.share.live'))
  await host.setOfflineMode(true)
  await host.evaluate(() => window.dispatchEvent(new Event('offline')))
  await host.click('button[title^="다음"]')
  check('끊긴 동안 PC 송출 계속(Ipsum B 4/4)', await until(async () => (await pgm()).includes('Ipsum B · 4/4')))
  check('끊김 경고 표시', await until(async () => (await text(host, '.netwarn')).includes('인터넷 끊김')))
  await host.click('button[title^="다음"]')
  await until(async () => (await pgm()).includes('Ipsum B · 빈 화면')) // 곡 끝 빈 장(2026-11-26)
  await host.click('button[title^="다음"]')
  await until(async () => (await pgm()).includes('Dolor C · 1/4'))
  await host.setOfflineMode(false)
  await host.evaluate(() => window.dispatchEvent(new Event('online')))
  check('다시 연결 → PC 기준으로 서버·보기 맞춤(Dolor C 1/4)', await until(async () => (await viewerCur()) === 'Dolor C|Lorem ipsum dolor', 20000))
  check('경고 사라짐', await until(async () => !(await host.$('.netwarn'))))

  // ── 끊긴 동안 누가 바꿨나에 따라(2026-11-30): 다른 기기만 → 서버 따름 / 둘 다 → 알림 줄에서 고름 ──
  const goOffline = async () => { await host.setOfflineMode(true); await host.evaluate(() => window.dispatchEvent(new Event('offline'))); await until(() => host.$('.netwarn')) }
  const goOnline = async () => { await host.setOfflineMode(false); await host.evaluate(() => window.dispatchEvent(new Event('online'))) }
  // (1) 리모컨만 바꿈 → 묻지 않고 서버 따라감
  await goOffline()
  await remote.click('button[title^="다음"]') // 서버: Dolor C 2/4
  await sleep(800)
  await goOnline()
  check('끊긴 동안 리모컨만 바꿈 → 묻지 않고 서버 따라감(Dolor C 2/4)', await until(async () => (await pgm()).includes('Dolor C · 2/4'), 20000))
  check('그때 충돌 알림 없음', !(await host.$('.conflict')))
  await until(() => host.$('button.share.live'))
  // (2) 둘 다 바꿈 → 알림 줄 + 다른 점 → [서버 상태로]
  await goOffline()
  await host.bringToFront()
  await host.click('button[title^="다음"]') // PC: Dolor C 3/4
  await until(async () => (await pgm()).includes('Dolor C · 3/4'))
  await remote.click('button[title^="이전"]') // 서버: Dolor C 1/4
  await sleep(800)
  await goOnline()
  check('둘 다 바꿈 → 충돌 알림 줄', await until(() => host.$('.conflict'), 20000))
  const diffs = await host.$$eval('.conflict .cf-diffs li', (l) => l.map((x) => x.textContent))
  check('다른 점 = 송출 위치(이 PC 3/4 · 서버 1/4)', diffs.length === 1 && diffs[0].includes('3/4') && diffs[0].includes('1/4'), JSON.stringify(diffs))
  check('고르기 전엔 이 PC 송출 그대로(3/4)', (await pgm()).includes('Dolor C · 3/4'))
  check('고르기 전엔 보기도 서버 그대로(1/4)', (await viewerCur()) === 'Dolor C|Lorem ipsum dolor')
  await host.click('.conflict .cf-btns button:nth-child(2)') // 서버 상태로
  check('[서버 상태로] → PC 송출 Dolor C 1/4', await until(async () => (await pgm()).includes('Dolor C · 1/4')))
  check('알림 줄 닫힘', !(await host.$('.conflict')))
  check('그 뒤 PC ▶ 가 서버·보기로(2/4)', await (async () => { await host.click('button[title^="다음"]'); return until(async () => (await viewerCur()) === 'Dolor C|Sed do eiusmod') })())
  // (3) 둘 다 바꿈 → 고르지 않고 PC 에서 계속 조작 = 이 PC 상태로
  await until(() => host.$('button.share.live'))
  await goOffline()
  await host.click('button[title^="다음"]') // PC: 3/4
  await until(async () => (await pgm()).includes('Dolor C · 3/4'))
  await remote.click('button[title^="이전"]') // 서버: 1/4
  await sleep(800)
  await goOnline()
  check('또 충돌 알림 줄', await until(() => host.$('.conflict'), 20000))
  await host.bringToFront()
  await host.click('button[title^="다음"]') // PC: 4/4 → 이 PC 상태로
  check('고르지 않고 PC 에서 조작 → 알림 닫힘', await until(async () => !(await host.$('.conflict'))))
  check('서버·보기가 PC 를 따름(Dolor C 4/4)', await until(async () => (await viewerCur()) === 'Dolor C|Duis aute irure'))
  check('리모컨도 PC 를 따름', await until(async () => (await pgm(remote)).includes('Dolor C · 4/4')))

  // ── 리모컨 → 프로젝터(PGM) 반영 시간(실제 브라우저) ──
  {
    // 바뀐 순간을 PC 페이지 안에서 기록(MutationObserver, 같은 PC 시계) — 바깥에서 주기적으로 확인하면 확인 간격만큼 오차가 붙어
    // 실제 0.2초대가 0.26/0.52초 두 값으로만 찍혔다(2026-11-22 성능 점검)
    await host.evaluate(() => {
      window.__pgmAt = []
      const el = document.querySelector('.bar.pgm span')
      new MutationObserver(() => window.__pgmAt.push(Date.now())).observe(el, { childList: true, characterData: true, subtree: true })
    })
    await remote.bringToFront()
    const times = []
    for (let i = 0; i < 8; i++) {
      const t0 = Date.now()
      await remote.click(i % 2 ? 'button[title^="이전"]' : 'button[title^="다음"]')
      const at = await until(async () => (await host.evaluate((t) => window.__pgmAt.find((x) => x >= t) ?? 0, t0)) > 0, 5000)
      if (at) times.push((await host.evaluate((t) => window.__pgmAt.find((x) => x >= t), t0)) - t0)
      await sleep(600)
    }
    times.sort((a, b) => a - b)
    console.log(`  · 리모컨 누름 → PC 송출(PGM) 반영: 중앙값 ${times[Math.floor(times.length / 2)]}ms, 최악 ${times.at(-1)}ms (${times.length}회)`)
    check('리모컨 → PC 송출 반영이 0.5초 이내(중앙값)', times.length === 8 && times[4] <= 500, JSON.stringify(times))
  }

  // ── 리모컨 FREEZE(2026-11-30 — 서버가 적용) ──
  await remote.bringToFront()
  await remote.click('button.freeze')
  check('리모컨 FREEZE → PC 도 FREEZE 켜짐', await until(async () => !!(await host.$('button.freeze.on'))))
  await remote.click('button.freeze')
  check('리모컨 FREEZE 해제 → PC 도 꺼짐', await until(async () => !(await host.$('button.freeze.on'))))

  // ── 메인 📡 → 🔑 비밀번호 관리(로그인 불필요) → 바꾼 역할만 바로 튕김(recheck), 메인·보기 그대로 ──
  await host.bringToFront()
  await host.click('button.share')
  // QR 탭: 보기 / 제어 — 탭을 바꾸면 QR(주소)이 바뀐다
  await host.waitForSelector('.pop img.qr')
  const qrView = await host.$eval('.pop img.qr', (i) => i.src)
  await host.$$eval('.qr-tabs button', (bs) => bs.find((x) => x.textContent?.trim() === '제어')?.click())
  check('채널 창 QR 탭: [제어] 고르면 QR 이 제어 주소로 바뀜', await until(async () => (await host.$eval('.pop img.qr', (i) => i.src)) !== qrView) && (await text(host, '.pop p.center')).startsWith('제어 QR'))
  await host.$$eval('.qr-tabs button', (bs) => bs.find((x) => x.textContent?.trim() === '보기')?.click())
  await host.click('.pop .manage-toggle')
  await host.waitForSelector('.pop .pw-control input', { timeout: 5000 })
  check('메인: 비밀번호 관리가 로그인 없이 열림(서브 없음 표시)', (await text(host, '.pop .pw-sub')).includes('없음'))
  await host.type('.pop .pw-control input', 'ctlpass2')
  await host.click('.pop .pw-control button')
  check('리모컨 비밀번호 변경 완료 + PC 는 계속 연결', await until(async () => (await text(host, '.pop')).includes('정했습니다')) && await until(() => host.$('button.share.live')))
  // 누르지 않아도 바로 튕긴다(옛 주소로 recheck 신호)
  check('리모컨은 누르지 않아도 바로 비밀번호 화면으로', !!(await remote.waitForSelector('input[name=ctlpw]', { timeout: 6000 }).catch(() => null)))
  await remote.bringToFront()
  await remote.type('input[name=ctlpw]', 'ctlpass1')
  await remote.keyboard.press('Enter')
  check('옛 비밀번호로는 못 들어옴', await until(async () => (await text(remote, '.err')).includes('맞지 않습니다'), 8000))
  await remote.$eval('input[name=ctlpw]', (e) => { e.value = ''; e.dispatchEvent(new Event('input')) })
  await remote.type('input[name=ctlpw]', 'ctlpass2')
  await remote.keyboard.press('Enter')
  await remote.waitForSelector('.control.remote', { timeout: 10000 })
  const beforeKick = await pgm()
  await remote.click('button[title^="다음"]')
  check('새 비밀번호로 들어온 리모컨 → PC 따라감(새 주소)', await until(async () => (await pgm()) !== beforeKick))
  check('보기 기기는 그대로 실시간(주소 안 바뀜)', await until(async () => (await viewerCur()).startsWith((await pgm()).split(' · ')[0])))

  // ── 서브: 나중에 서브 비밀번호 만들기 → [제어] + 서브 비밀번호 = 전체 조작 → 바꾸면 바로 튕김 ──
  await host.bringToFront()
  await host.type('.pop .pw-sub input', 'subpass1')
  await host.click('.pop .pw-sub button')
  check('서브 비밀번호 만들기 → 설정됨', await until(async () => (await text(host, '.pop .pw-sub')).includes('설정됨')))
  const sub = await mk('sub', 1400, 900)
  await sub.goto(`${BASE}/control/${code}`, { waitUntil: 'networkidle0' })
  await sub.waitForSelector('input[name=ctlpw]', { timeout: 10000 })
  await sub.type('input[name=ctlpw]', 'subpass1')
  await sub.keyboard.press('Enter')
  check('[제어] + 서브 비밀번호 → 전체 컨트롤러 + "서브" 표시', !!(await sub.waitForSelector('aside.side .set-wrap', { timeout: 10000 }).catch(() => null)) && (await text(sub, '.role-tag')) === '서브')
  check('서브: 📡 에 비밀번호 관리 없음 · "이 기기를 메인으로" 있음', await (async () => { await sub.click('button.share'); await sub.waitForSelector('.pop'); return !(await sub.$('.pop .manage-toggle')) && (await text(sub, '.pop .claim')).includes('이 기기를 메인으로') })())
  await sub.click('.pop .x')
  await until(() => sub.$('button.share.live')) // 실시간 연결 뒤에 조작(연결 전 알림은 10초 확인으로만 전달됨)
  const beforeSub = await pgm()
  await sub.click('button[title^="이전"]') // 선곡 끝이라 ▶ 는 더 갈 곳이 없음
  await host.bringToFront()
  check('서브 ▶ → 메인 PC 도 따라감(서버가 원본)', await until(async () => (await pgm()) !== beforeSub))
  await host.bringToFront()
  await host.$eval('.pop .pw-sub input', (e) => { e.value = ''; e.dispatchEvent(new Event('input')) })
  await host.type('.pop .pw-sub input', 'subpass2')
  await host.click('.pop .pw-sub button')
  check('서브 비밀번호 변경 → 서브는 바로 비밀번호 화면(안내 문구)', !!(await sub.waitForSelector('input[name=ctlpw]', { timeout: 8000 }).catch(() => null)) && (await text(sub, '.err')).includes('서브 비밀번호가 바뀌어'))
  check('쫓겨난 서브 기기엔 선곡이 남지 않음', await sub.evaluate((c) => { const s = JSON.parse(localStorage.getItem('biew.live.v1:' + c) ?? 'null'); return !s || !s.setlist?.length }, code))
  check('리모컨은 서브 비밀번호 변경에 영향 없음', await until(async () => !!(await remote.$('.control.remote'))))
  await sub.close()

  // ── 보기 비밀번호 만들기 → 보던 보기 기기는 누르지 않아도 바로 비밀번호 화면 ──
  await host.type('.pop .pw-view input', 'viewpass1')
  await host.click('.pop .pw-view button')
  check('보기 비밀번호 만들기 → 보기 기기 바로 비밀번호 화면', !!(await viewer.waitForSelector('main.join input', { timeout: 8000 }).catch(() => null)))
  await viewer.type('main.join input', 'viewpass1')
  await viewer.keyboard.press('Enter')
  check('새 보기 비밀번호로 다시 보기', await until(async () => (await viewerCur()).startsWith((await pgm()).split(' · ')[0])))
  await host.click('.pop .x')

  // ── 다른 곳(메인 토큰 — 이 PC 에서 꺼냄)에서 리모컨 비밀번호 변경 → 방송실 PC 는 10초 확인으로 새 주소로 ──
  {
    const hostTok = await host.evaluate((c) => JSON.parse(localStorage.getItem('biew.host.' + c) ?? '{}').token, code)
    const other = createClient(process.env.SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
    const k = await other.rpc('main_set_password', { p_code: code, p_token: hostTok, p_kind: 'control', p_new: 'ctlpass3' })
    check('메인 토큰으로 리모컨 비밀번호 변경(앱 밖)', !k.error && k.data?.[0]?.status === 'ok', k.error?.message)
    await remote.bringToFront()
    await remote.click('button[title^="다음"]')
    await remote.waitForSelector('input[name=ctlpw]', { timeout: 15000 })
    await remote.type('input[name=ctlpw]', 'ctlpass3')
    await remote.keyboard.press('Enter')
    await remote.waitForSelector('.control.remote', { timeout: 10000 })
    // 실제 방송실처럼 컨트롤러 창을 앞에 둔다(가려진 탭은 브라우저가 타이머를 늦춤)
    await host.bringToFront()
    const t0 = Date.now()
    let followed = false
    let turn = 0
    while (Date.now() - t0 < 40000 && !followed) {
      const b = await pgm()
      await remote.evaluate((sel) => document.querySelector(sel)?.click(), turn++ % 2 ? 'button[title^="이전"]' : 'button[title^="다음"]')
      followed = await until(async () => (await pgm()) !== b, 3000)
      if (!followed) await sleep(2000)
    }
    console.log('  · 따라오기까지', Math.round((Date.now() - t0) / 1000) + '초')
    check('방송실 PC 가 새 주소로 따라옴(10초 확인)', followed, `${Math.round((Date.now() - t0) / 1000)}초`)
    check('방송실 PC 에 권한 경고 없음', !(await text(host, '.netwarn')).includes('메인이 아닙니다'))
  }

  // ── 삭제 = 메인 + 로그인(이 PC 는 로그아웃 상태 → 로그인 팝업) ──
  await host.click('button.share')
  await host.click('.pop .manage-toggle')
  await host.click('.pop button.del')
  await host.waitForSelector('.login-dlg input[name=username]', { timeout: 5000 })
  await host.type('.login-dlg input[name=username]', email)
  await host.type('.login-dlg input[name=password]', password)
  await host.click('.login-dlg form.login button')
  check('삭제 → 홈', await host.waitForFunction(() => location.pathname === '/', { timeout: 10000 }).then(() => true).catch(() => false))
  await viewer.reload({ waitUntil: 'networkidle0' })
  check('삭제 후 보기 → 채널 없음', await until(async () => (await text(viewer, 'main')).includes('찾을 수 없습니다')))
  code = undefined
} catch (e) {
  fail++
  console.error('✖ 중단:', e.message)
} finally {
  if (code) await admin.from('channels').delete().eq('code', code)
  if (userId) await admin.auth.admin.deleteUser(userId)
  await browser?.close()
  const uniq = [...new Set(errors)]
  if (uniq.length) { console.log('\n페이지 오류:'); uniq.slice(0, 15).forEach((e) => console.log('  ' + e)) }
  console.log(`\n${fail ? '✖' : '✔'} ${pass} 통과 / ${fail} 실패 (임시 계정·채널 정리)`)
  await server.stop()
  process.exit(fail ? 1 : 0)
}
