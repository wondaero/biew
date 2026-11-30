// 채널 삭제 E2E(2026-11-30 역할 재설계): 삭제 = 메인 기기 + 로그인. 로그인만으로는(다른 기기·직접 요청) 못 지움 ·
// 홈 로그인 버튼·공용 로그인 팝업 · 최근 사용 경고 · 로그인된 기기도 [제어]는 비밀번호(자동으로 메인이 되지 않음) ·
// 서버에서 지워진 채널을 쓰던 메인 PC 는 '삭제됨' 표시(인터넷 끊김 아님)
import puppeteer from 'puppeteer-core'
import { randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { CHROME, ensureServer } from './_lib.mjs'
const opts = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, opts)
const server = await ensureServer('dev', 5179)
const BASE = 'http://localhost:5179'
let pass = 0, fail = 0
const check = (n, ok, d = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✔' : '✖'} ${n}${!ok && d ? `  — ${d}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 10000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch {} await sleep(250) } return false }
const tag = randomBytes(2).toString('hex')
const mkUser = async (domain = 'example.test') => {
  const email = `e2e-${randomBytes(4).toString('hex')}@${domain}`, password = randomBytes(12).toString('base64url')
  const u = await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { role: 'staff' } })
  if (u.error) throw new Error('임시 계정 생성 실패: ' + u.error.message)
  const c = createClient(process.env.SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY, opts)
  await c.auth.signInWithPassword({ email, password })
  return { id: u.data.user.id, email, password, c }
}
const users = [], codes = []
let browser
try {
  const me = await mkUser('jv.jv'), other = await mkUser() // me = 로그인 도메인 계정(아이디만으로 로그인 확인)
  users.push(me, other)
  // 채널 + 메인 토큰(만든 기기) — 호스트 PC 에 그 기록을 심어 '만든 기기'로 만든다
  const mkCh = async (u, title, pw) => {
    const code = (await u.c.rpc('create_channel', { p_title: title, p_control_password: pw })).data
    const g = (await u.c.rpc('issue_host_token', { p_code: code })).data?.[0]
    codes.push(code)
    return { code, title, rec: { title, token: g.token, controlTopic: g.control_topic, viewTopic: g.view_topic, role: 'main', openedAt: new Date().toISOString() } }
  }
  const A = await mkCh(me, `Lorem 삭제 ${tag}`, 'ctlpass1')
  const B = await mkCh(me, `Dolor 홈삭제 ${tag}`, 'ctlpass3')
  const O = await mkCh(other, `Ipsum 남의 것 ${tag}`, 'ctlpass2')

  // 로그인만으로 직접 지우기: 남의 것·내 것 모두 0건(RLS 삭제 정책 없음 — 삭제는 main_delete_channel 로만)
  const r1 = await me.c.from('channels').delete().eq('code', O.code).select('code')
  const r2 = await me.c.from('channels').delete().eq('code', A.code).select('code')
  check('로그인만으로 직접 삭제 → 0건(남의 것·내 것 모두 그대로)', !r1.error && !r1.data.length && !r2.error && !r2.data.length && !!(await admin.from('channels').select('code').eq('code', A.code).maybeSingle()).data)
  check('메인 토큰 없이(로그인만) 삭제 함수 → 거부', (await me.c.rpc('main_delete_channel', { p_code: A.code, p_token: 'deadbeef' })).data === 'token_rejected')
  check('남의 채널은 그 메인 토큰이 있어도 내 로그인으론 거부', (await me.c.rpc('main_delete_channel', { p_code: O.code, p_token: O.rec.token })).data === 'not_owner')

  browser = await puppeteer.launch({ executablePath: CHROME, headless: true })
  const page = async (w, h) => { const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: w, height: h }); return p }
  const login = async (p, u, idOnly = false) => {
    await p.goto(BASE + '/', { waitUntil: 'networkidle0' })
    await p.click('button.login-btn')
    await p.waitForSelector('.login-dlg input[name=username]', { timeout: 5000 })
    await p.type('.login-dlg input[name=username]', idOnly ? u.email.split('@')[0] : u.email)
    await p.type('.login-dlg input[name=password]', u.password)
    await p.click('.login-dlg form.login button')
  }
  const cardOf = (p, t, sel) => p.$$eval('li.ch', (lis, [t, sel]) => { const li = lis.find((x) => x.textContent?.includes(t)); const e = li?.querySelector(sel); return e ? e.textContent?.trim() ?? '' : null }, [t, sel])
  const mineText = (p) => p.evaluate(() => [...document.querySelectorAll('li.ch')].filter((li) => [...li.querySelectorAll('.tag')].some((t) => t.textContent === '내 계정')).map((li) => li.textContent).join(' | '))

  // ── 메인 PC(만든 기기): 로그인 팝업 동작 → 로그인 ──
  const host = await page(1400, 900)
  let hostDialog = ''
  host.on('dialog', (d) => { hostDialog = d.message(); d.accept() })
  await host.goto(BASE + '/', { waitUntil: 'networkidle0' })
  await host.evaluate((list) => { for (const [c, r] of list) localStorage.setItem('biew.host.' + c, JSON.stringify(r)) }, [[A.code, A.rec], [B.code, B.rec]])
  await host.reload({ waitUntil: 'networkidle0' })
  check('홈(로그아웃 상태): 머리에 로그인 버튼', (await host.$eval('button.login-btn', (b) => b.textContent?.trim())) === '로그인')
  await host.click('button.login-btn')
  check('로그인 버튼 → 공용 로그인 팝업(이유 문구·아이디 칸에 커서)', !!(await host.waitForSelector('.login-dlg .reason', { timeout: 5000 }).catch(() => null))
    && (await host.evaluate(() => document.activeElement?.getAttribute('name'))) === 'username')
  await host.keyboard.press('Escape')
  check('Esc → 로그인 팝업 닫힘', await until(async () => !(await host.$('.login-dlg'))))
  await host.click('button.create-open')
  await host.waitForSelector('.login-dlg', { timeout: 5000 })
  await host.click('.login-dlg .x')
  check('채널 만들기 → 로그인 취소 → 폼 안 열림', await until(async () => !(await host.$('.login-dlg'))) && !(await host.$('input[placeholder^="채널 제목 ("]')))
  await login(host, me, true) // 아이디만(도메인 자동)
  check('아이디만으로 로그인 → 내 계정의 채널에 A', await until(async () => (await mineText(host)).includes(A.title)) && !(await host.$('.login-dlg')))
  await host.reload({ waitUntil: 'networkidle0' })
  check('새로고침해도 로그인 유지 + 머리에 "아이디 로그인됨"', await until(async () => (await host.$eval('.who', (e) => e.textContent ?? '').catch(() => '')) === `${me.email.split('@')[0]} 로그인됨`))
  check('메인 PC 카드: "이 PC 메인" 배지 + [제어] + [채널 삭제]', await until(async () => (await cardOf(host, A.title, '.role.host')) === '이 PC 메인' && (await cardOf(host, A.title, 'button.ctl')) === '제어' && (await cardOf(host, A.title, '.ch-more .del')) === '채널 삭제'))

  // 홈 카드에서 B 삭제(메인 + 로그인) — 최근 사용 경고
  await host.$$eval('li.ch', (lis, t) => lis.find((li) => li.textContent?.includes(t))?.querySelector('.ch-more .del')?.click(), B.title)
  check('메인 PC 홈에서 삭제: 확인창(채널 이름·번호)', await until(async () => hostDialog.includes(B.title) && hostDialog.includes(B.code)), hostDialog.slice(0, 60))
  check('삭제 후 서버에서도 사라짐', await until(async () => !(await admin.from('channels').select('code').eq('code', B.code).maybeSingle()).data))

  // A 를 메인으로 열기(비밀번호 없이)
  await host.$$eval('li.ch', (lis, t) => lis.find((li) => li.textContent?.includes(t))?.querySelector('button.ctl')?.click(), A.title)
  await host.waitForSelector('.control', { timeout: 10000 })
  check('메인 PC: [제어] → 비밀번호 없이 메인(연결됨, "메인" 표시)', await until(async () => !(await host.$('.netwarn')) && (await host.$eval('.share', (e) => e.className)).includes('live'), 15000) && (await host.$eval('.role-tag', (e) => e.textContent)) === '메인')

  // ── 다른 기기(폰, 같은 계정 로그인): 삭제 버튼 없음 · [제어] = 비밀번호(메인이 되지 않음) ──
  const phone = await page(390, 844)
  phone.on('dialog', (d) => d.accept())
  await login(phone, me)
  await until(async () => (await mineText(phone)).includes(A.title))
  check('폰: 남의 채널은 내 계정 목록에 없음', !(await mineText(phone)).includes(O.title))
  check('폰(메인 아님): 내 계정 카드에 [채널 삭제] 없음 · 버튼은 [제어]', (await cardOf(phone, A.title, '.ch-more .del')) === null && (await cardOf(phone, A.title, 'button.ctl')) === '제어')
  await phone.goto(`${BASE}/control/${A.code}`, { waitUntil: 'networkidle0' })
  check('로그인된 기기도 [제어] → 비밀번호 화면(자동으로 메인 안 됨)', !!(await phone.waitForSelector('input[name=ctlpw]', { timeout: 8000 }).catch(() => null))
    && !(await phone.evaluate((c) => !!localStorage.getItem('biew.host.' + c), A.code)))

  // ── 서버에서 지워짐(예: 관리자) → 메인 PC 는 10초 확인 안에 '삭제됨'(인터넷 끊김 아님), 이후에도 그대로 ──
  await admin.from('channels').delete().eq('code', A.code)
  await host.bringToFront()
  const warn = () => host.$eval('.netwarn', (e) => e.textContent ?? '').catch(() => '')
  check('메인 PC: "삭제되었습니다" 표시', await until(async () => (await warn()).includes('삭제되었습니다'), 20000), await warn())
  await sleep(16000) // 재시도 주기(15초)를 넘겨도 '인터넷 끊김'으로 바뀌지 않아야
  check('메인 PC: 재시도 후에도 "인터넷 끊김"으로 바뀌지 않음', (await warn()).includes('삭제되었습니다') && !(await warn()).includes('인터넷 끊김'), await warn())
  await host.keyboard.press('ArrowRight') // PC 조작은 계속(서버로 안 올림)
  check('메인 PC: 조작해도 경고 유지(송출은 로컬로 계속)', (await warn()).includes('삭제되었습니다'))
} catch (e) { fail++; console.error('✖ 중단:', e.message) } finally {
  for (const c of codes) if (c) await admin.from('channels').delete().eq('code', c)
  for (const u of users) await admin.auth.admin.deleteUser(u.id)
  await browser?.close()
  console.log(`\n${fail ? '✖' : '✔'} ${pass} 통과 / ${fail} 실패 (임시 계정·채널 정리)`)
  await server.stop()
  process.exit(fail ? 1 : 0)
}
