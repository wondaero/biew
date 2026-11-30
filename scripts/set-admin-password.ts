/**
 * 관리자 비밀번호 설정(숨은 입구 — 로그인 + 이 비밀번호 = 아무 채널의 메인. 마이그레이션 20261130000000_roles)
 *   npm run admin-password
 * 일반 터미널에서 직접 실행할 것(비밀번호는 화면에 표시되지 않게 입력받는다). 서버엔 bcrypt 해시만 저장된다.
 * 다시 실행하면 새 비밀번호로 바뀌고 잠금(5번 틀리면 10분)도 풀린다. 8자 이상.
 */
import { createClient } from '@supabase/supabase-js'

process.loadEnvFile()

function askHidden(q: string): Promise<string> {
  return new Promise((resolve) => {
    const { stdin, stdout } = process
    stdout.write(q)
    let buf = ''
    stdin.setRawMode?.(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { stdin.setRawMode?.(false); stdin.pause(); stdin.off('data', onData); stdout.write('\n'); return resolve(buf) }
        if (c === '\u0003') process.exit(130)
        if (c === '\u007f') buf = buf.slice(0, -1)
        else buf += c
      }
    }
    stdin.on('data', onData)
  })
}

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) throw new Error('.env 에 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 필요')

const pw = await askHidden('관리자 비밀번호 (8자 이상): ')
if (pw.length < 8) { console.error('8자 이상으로 입력하세요.'); process.exit(1) }
if ((await askHidden('비밀번호 확인: ')) !== pw) { console.error('비밀번호가 일치하지 않습니다.'); process.exit(1) }

const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const { error } = await sb.rpc('admin_set_password', { p_password: pw })
if (error) { console.error('✖ 설정 실패:', error.message); process.exit(1) }
console.log('✔ 관리자 비밀번호를 설정했습니다. 채널 [제어] 비밀번호 화면에서 제목을 5번 누르면 입력칸이 나옵니다(로그인 필요).')
