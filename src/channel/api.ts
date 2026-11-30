/**
 * 인터넷 송출(채널) 서버 API — supabase/migrations/2026111*_channel*.sql 의 테이블·RPC 래퍼.
 * 역할(2026-11-30, 마이그레이션 20261130000000_roles): 보기 / 리모컨 / 서브 / 메인. 로그인은 조작 권한이 아니다.
 * - 만들기·목록: 로그인. 만든 기기가 메인(issue_host_token — 메인이 없을 때 한 번만)
 * - 메인·서브(호스트 토큰): 상태 읽기/올리기(host_join / host_set_state) — 로그인 불필요
 * - 메인만: 비밀번호 관리(main_set_password), 채널 삭제(main_delete_channel, 로그인도)
 * - [제어]: join_control — 서브 비밀번호면 서브(토큰은 호스트 기록에), 리모컨 비밀번호면 리모컨. 보기: join_view
 * 송출 상태의 원본은 서버(channels.state). 로컬 송출(/local)은 이 모듈과 무관하다.
 */
import { supabase } from '@/lib/supabase'
import type { LiveState } from '@shared/types'
import type { Command } from '@/sync/SyncTransport'
import { isLiveState, normalizeLive, loadHost } from '@/live/persistence'

export interface ChannelRow { code: string; title: string; has_view_password: boolean; created_at: string; updated_at: string }
export type Kind = 'control' | 'view'
export type JoinStatus = 'ok' | 'not_found' | 'password_required' | 'token_rejected' | 'bad_password' | 'locked' | 'error'

export interface Join {
  status: JoinStatus
  title: string | null
  controlTopic: string | null
  viewTopic: string | null
  state: LiveState | null
  /** [제어] 입장 결과 역할. 서브면 token 이 서브 토큰(호스트 기록에 저장 — 리모컨 토큰 자리에 넣지 않는다) */
  role?: 'control' | 'sub' | null
  token?: string | null
  error?: string
}

const asState = (v: unknown): LiveState | null => (isLiveState(v) ? normalizeLive(v) : null)

const tokKey = (k: Kind, code: string) => `biew.tok.${k}.${code}`
export function getToken(k: Kind, code: string): string | null {
  try { return localStorage.getItem(tokKey(k, code)) } catch { return null }
}
function setToken(k: Kind, code: string, t: string) {
  try { localStorage.setItem(tokKey(k, code), t) } catch { /* ignore */ }
}
/** "이 기기 잊기" — 다음 접속에 비밀번호를 다시 묻는다 */
export function forgetToken(k: Kind, code: string) {
  try { localStorage.removeItem(tokKey(k, code)) } catch { /* ignore */ }
}

// ── 비밀번호 실패 잠금: 이 기기(브라우저)만 ────────────────────────────
// 사용자 결정(B): 서버는 잠그지 않는다 → 다른 폰이 덩달아 잠기지 않음. 대신 스크립트 대입은 막지 못한다(인지된 위험).
const LOCK_FAILS = 5
const LOCK_MS = 60_000
const lockKey = (k: Kind, code: string) => `biew.lock.${k}.${code}`
interface Lock { fails: number; until: number }
function readLock(k: Kind, code: string): Lock {
  try { return { fails: 0, until: 0, ...JSON.parse(localStorage.getItem(lockKey(k, code)) ?? '{}') } } catch { return { fails: 0, until: 0 } }
}
function writeLock(k: Kind, code: string, l: Lock | null) {
  try { l ? localStorage.setItem(lockKey(k, code), JSON.stringify(l)) : localStorage.removeItem(lockKey(k, code)) } catch { /* ignore */ }
}
/** 잠겨 있으면 남은 초, 아니면 0 */
export function lockedSeconds(k: Kind, code: string): number {
  return Math.max(0, Math.ceil((readLock(k, code).until - Date.now()) / 1000))
}

const NO_SUPABASE = 'Supabase 설정(.env)이 없습니다'

/**
 * 채널 번호: 새 채널 = 숫자 6자리(2026-11-21~, 폰 숫자 키패드·불러 주기 쉬움).
 * 그 전에 만든 채널 = 영문 대문자+숫자 6자(A-Z2-9) — 계속 동작한다.
 * 숫자 번호는 짧은 주소(/123456, /123456/control), 예전 번호는 예전 주소(/view/X, /control/X).
 * 맨 앞 주소(/:code)를 숫자로만 받아야 /local 같은 고정 주소와 영원히 겹치지 않는다.
 */
const NUM_CODE = /^[0-9]{6}$/
const OLD_CODE = /^[A-Z2-9]{6}$/
export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
export const isCode = (s: string) => NUM_CODE.test(s) || OLD_CODE.test(s)
export const isNumericCode = (s: string) => NUM_CODE.test(s)
/** 보기 주소 */
export const viewPath = (code: string) => (NUM_CODE.test(code) ? `/${code}` : `/view/${code}`)
/** 리모컨·호스트 주소 */
export const controlPath = (code: string) => (NUM_CODE.test(code) ? `/${code}/control` : `/control/${code}`)

// ── 소유 계정 ─────────────────────────────────────────
export async function createChannel(title: string, controlPassword: string, viewPassword: string, subPassword = ''): Promise<{ code?: string; error?: string }> {
  if (!supabase) return { error: NO_SUPABASE }
  const { data, error } = await supabase.rpc('create_channel', {
    p_title: title,
    p_control_password: controlPassword,
    p_view_password: viewPassword || null,
    p_sub_password: subPassword || null,
  })
  if (error) return { error: friendly(error.message) }
  return { code: data as string }
}

export async function listChannels(): Promise<{ rows: ChannelRow[]; error?: string }> {
  if (!supabase) return { rows: [], error: NO_SUPABASE }
  const { data, error } = await supabase
    .from('channels').select('code,title,has_view_password,created_at,updated_at').order('created_at', { ascending: false })
  return error ? { rows: [], error: error.message } : { rows: (data ?? []) as ChannelRow[] }
}

/** 내가 만든 채널이면 행을, 아니면(없거나 남의 것) null. 네트워크 오류는 error */
export async function getChannel(code: string): Promise<{ row: ChannelRow | null; error?: string }> {
  if (!supabase) return { row: null, error: NO_SUPABASE }
  const { data, error } = await supabase
    .from('channels').select('code,title,has_view_password,created_at,updated_at').eq('code', code).maybeSingle()
  if (error) return { row: null, error: error.message }
  return { row: (data as ChannelRow | null) ?? null }
}

export interface PublicChannel { code: string; title: string; updated_at: string }
/** 공개 채널 목록(로그인 불필요): 보기 비밀번호가 있고 최근 7일 안에 사용된 채널만 */
export async function listPublicChannels(): Promise<{ rows: PublicChannel[]; error?: string }> {
  if (!supabase) return { rows: [], error: NO_SUPABASE }
  const { data, error } = await supabase.rpc('list_public_channels')
  return error ? { rows: [], error: error.message } : { rows: (data ?? []) as PublicChannel[] }
}

export interface HostGrant { token: string; title: string; controlTopic: string; viewTopic: string; state: LiveState | null }

/** 만든 직후 이 기기를 메인으로(채널에 메인이 아직 없을 때만 — 서버가 확인) */
export async function issueHostToken(code: string): Promise<{ grant?: HostGrant; error?: string }> {
  if (!supabase) return { error: NO_SUPABASE }
  const { data, error } = await supabase.rpc('issue_host_token', { p_code: code })
  const r = (data as { token: string; title: string; control_topic: string; view_topic: string; state: unknown }[] | null)?.[0]
  if (error || !r) return { error: friendly(error?.message ?? '응답이 없습니다') }
  return { grant: { token: r.token, title: r.title, controlTopic: r.control_topic, viewTopic: r.view_topic, state: asState(r.state) } }
}

// ── 메인 전용(호스트 토큰이 메인일 때만 — 서버가 확인) ─────────────────────
export type PwKind = 'control' | 'sub' | 'view'
export interface PwResult { status: 'ok' | 'not_found' | 'token_rejected' | 'error'; error?: string; hasSub?: boolean; hasView?: boolean }
/**
 * 비밀번호 설정·변경·없애기(newPw 가 비면 없애기 — 서브·보기만). 그 역할의 기기 토큰은 모두 무효 + 실시간 주소 새로
 * → 부른 쪽이 옛 주소로 'recheck' 를 보내 그 기기들이 바로 다시 확인하게 한다(channel/sync.ts sendRecheck).
 */
export async function mainSetPassword(code: string, token: string, kind: PwKind, newPw: string): Promise<PwResult> {
  if (!supabase) return { status: 'error', error: NO_SUPABASE }
  const { data, error } = await supabase.rpc('main_set_password', { p_code: code, p_token: token, p_kind: kind, p_new: newPw || null })
  if (error) return { status: 'error', error: friendly(error.message) }
  const r = (data as { status: PwResult['status']; has_sub: boolean; has_view: boolean }[] | null)?.[0]
  if (!r) return { status: 'error', error: '응답이 없습니다' }
  return { status: r.status, hasSub: r.has_sub, hasView: r.has_view }
}

export type MainStatus = 'ok' | 'login_required' | 'not_found' | 'not_owner' | 'token_rejected' | 'error'
const mainMsg: Record<MainStatus, string | null> = {
  ok: null,
  login_required: '로그인이 필요합니다',
  not_found: '채널이 없습니다(이미 삭제됨)',
  not_owner: '이 채널을 만든 계정으로 로그인해야 합니다',
  token_rejected: '이 기기에 권한이 없습니다',
  error: '서버에 연결할 수 없습니다',
}
export const mainError = (s: MainStatus) => mainMsg[s]
async function mainCall(fn: string, args: Record<string, unknown>): Promise<MainStatus> {
  if (!supabase) return 'error'
  const { data, error } = await supabase.rpc(fn, args)
  return error ? 'error' : ((Object.keys(mainMsg).includes(data as string) ? data : 'error') as MainStatus)
}
/** 채널 삭제 = 메인 기기(호스트 토큰) + 로그인(만든 계정) */
export const mainDeleteChannel = (code: string, token: string) => mainCall('main_delete_channel', { p_code: code, p_token: token })
/** 이 기기(서브)를 메인으로 — 로그인(만든 계정) + 서브 토큰. 예전 메인은 권한을 잃는다 */
export const claimMain = (code: string, token: string) => mainCall('claim_main', { p_code: code, p_token: token })

/** 관리자(숨은 입구): 로그인 + 관리자 비밀번호 → 이 기기를 그 채널의 메인으로 */
export async function adminClaimMain(code: string, password: string): Promise<{ status: string; grant?: HostGrant }> {
  if (!supabase) return { status: 'error' }
  const { data, error } = await supabase.rpc('admin_claim_main', { p_code: code, p_password: password })
  const r = (data as { status: string; token: string; title: string; control_topic: string; view_topic: string; state: unknown }[] | null)?.[0]
  if (error || !r) return { status: 'error' }
  if (r.status !== 'ok') return { status: r.status }
  return { status: 'ok', grant: { token: r.token, title: r.title, controlTopic: r.control_topic, viewTopic: r.view_topic, state: asState(r.state) } }
}

// ── 호스트(PC): 호스트 토큰으로, 로그인 불필요 ─────────────────────────
export type HostStatus = 'ok' | 'not_found' | 'token_rejected' | 'stale' | 'invalid' | 'error'

export interface HostJoin { status: HostStatus; title?: string; controlTopic?: string; viewTopic?: string; state?: LiveState | null; role?: 'main' | 'sub'; hasSub?: boolean; hasView?: boolean }
export async function hostJoin(code: string, token: string): Promise<HostJoin> {
  if (!supabase) return { status: 'error' }
  const { data, error } = await supabase.rpc('host_join', { p_code: code, p_token: token })
  const r = (data as { status: HostStatus; title: string; control_topic: string; view_topic: string; state: unknown; role?: string; has_sub?: boolean; has_view?: boolean }[] | null)?.[0]
  if (error || !r) return { status: 'error' }
  return {
    status: r.status, title: r.title, controlTopic: r.control_topic, viewTopic: r.view_topic, state: asState(r.state),
    role: r.role === 'sub' ? 'sub' : r.role === 'main' ? 'main' : undefined, hasSub: r.has_sub ?? undefined, hasView: r.has_view ?? undefined,
  }
}

/** 상태 올리기. 'stale' = 그 사이 서버가 더 새로움(리모컨이 바꿈). force = 다시 연결된 PC 기준으로 덮어씀 */
export async function hostSetState(code: string, token: string, s: LiveState, force = false): Promise<HostStatus> {
  if (!supabase) return 'error'
  const { data, error } = await supabase.rpc('host_set_state', { p_code: code, p_token: token, p_state: s, p_force: force })
  const r = (data as { status: HostStatus }[] | null)?.[0]
  return error || !r ? 'error' : r.status
}

// ── 리모컨 명령(서버가 검사·적용) ───────────────────────────────────
export type RemoteStatus = 'ok' | 'noop' | 'not_found' | 'token_rejected' | 'error'
export async function remoteCommand(code: string, cmd: Command): Promise<{ status: RemoteStatus; state: LiveState | null }> {
  if (!supabase) return { status: 'error', state: null }
  const { data, error } = await supabase.rpc('remote_command', { p_code: code, p_token: getToken('control', code), p_cmd: cmd })
  const r = (data as { status: RemoteStatus; state: unknown }[] | null)?.[0]
  if (error || !r) return { status: 'error', state: null }
  if (r.status === 'token_rejected') forgetToken('control', code)
  return { status: r.status, state: asState(r.state) }
}

// ── 비로그인 입장 ──────────────────────────────────────
interface RawJoin {
  status: JoinStatus
  title: string | null
  control_topic?: string | null
  view_topic: string | null
  token: string | null
  state: unknown
  role?: string | null
}

async function join(kind: Kind, code: string, password?: string): Promise<Join> {
  const empty: Join = { status: 'error', title: null, controlTopic: null, viewTopic: null, state: null }
  if (!supabase) return { ...empty, error: NO_SUPABASE }
  if (password && lockedSeconds(kind, code) > 0) return { ...empty, status: 'locked' }
  const { data, error } = await supabase.rpc(kind === 'control' ? 'join_control' : 'join_view', {
    p_code: code,
    p_password: password || null,
    // 보기: 보기 토큰이 없으면 리모컨·서브·메인 토큰으로(리모컨 이상은 볼 수 있다 — 리모컨 PC 의 [송출 창 열기])
    p_token: kind === 'view' ? viewerToken(code) : getToken(kind, code),
  })
  const r = (data as RawJoin[] | null)?.[0]
  if (error || !r) return { ...empty, error: error?.message ?? '응답이 없습니다' }
  if (r.status === 'token_rejected') {
    const usedView = kind === 'view' && !!getToken('view', code)
    forgetToken(kind, code)
    // 옛 보기 토큰이 거부됐어도 리모컨·서브·메인 토큰이 있으면 그것으로 한 번 더(리모컨 PC 의 송출 창이 괜히 꺼지지 않게)
    if (usedView && viewerToken(code)) return join(kind, code, password)
  }
  const sub = kind === 'control' && r.role === 'sub'
  if (r.status === 'ok' && r.token && !sub) setToken(kind, code, r.token)
  if (password) {
    if (r.status === 'bad_password') {
      const l = readLock(kind, code)
      const fails = l.fails + 1
      writeLock(kind, code, fails >= LOCK_FAILS ? { fails: 0, until: Date.now() + LOCK_MS } : { fails, until: 0 })
      if (fails >= LOCK_FAILS) return { ...empty, status: 'locked' }
    } else if (r.status === 'ok') writeLock(kind, code, null)
  }
  return {
    status: r.status, title: r.title, controlTopic: r.control_topic ?? null, viewTopic: r.view_topic, state: asState(r.state),
    role: r.role === 'sub' ? 'sub' : r.role === 'control' ? 'control' : null, token: sub ? r.token : null,
  }
}

/** 보기에 쓸 토큰: 보기 토큰 → 리모컨 토큰 → 이 기기의 메인·서브 토큰 */
export function viewerToken(code: string): string | null {
  return getToken('view', code) ?? getToken('control', code) ?? loadHost(code)?.token ?? null
}

export const joinControl = (code: string, password?: string) => join('control', code, password)
export const joinView = (code: string, password?: string) => join('view', code, password)

function friendly(msg: string): string {
  if (/too short/.test(msg)) return '비밀번호는 4자 이상이어야 합니다'
  if (/invalid title/.test(msg)) return '채널 제목은 1~60자여야 합니다'
  if (/login required|permission denied/.test(msg)) return '로그인이 필요합니다'
  if (/not found/.test(msg)) return '채널을 찾을 수 없거나 이 계정의 채널이 아닙니다'
  if (/same password/.test(msg)) return '지금과 다른 비밀번호를 입력하세요'
  if (/sub equals control/.test(msg)) return '서브 비밀번호는 리모컨 비밀번호와 달라야 합니다'
  if (/main exists/.test(msg)) return '이 채널에는 이미 메인 기기가 있습니다'
  return msg
}

// ── 선곡 기록(인터넷 송출 채널, 호스트 토큰) — 규칙: shared/history.ts, 서버: 마이그레이션 20261125000000 ──
export type HistoryStatus = 'ok' | 'dup' | 'not_found' | 'token_rejected' | 'missing' | 'invalid' | 'error'
const hStatus = (s: unknown): HistoryStatus =>
  (['ok', 'dup', 'not_found', 'token_rejected', 'missing', 'invalid'] as const).includes(s as never) ? (s as HistoryStatus) : 'error'

export async function historySave(code: string, token: string, r: { title: string; setlist: unknown; fingerprint: string; skippedMedia: number; savedAt?: string; allowDup?: boolean }): Promise<{ status: HistoryStatus; id?: string }> {
  if (!supabase) return { status: 'error' }
  const { data, error } = await supabase.rpc('host_history_save', {
    p_code: code, p_token: token, p_title: r.title, p_setlist: r.setlist, p_fingerprint: r.fingerprint, p_skipped: r.skippedMedia, p_saved_at: r.savedAt ?? null, p_allow_dup: !!r.allowDup,
  })
  if (error) return { status: 'error' }
  const row = (data as { status: string; id: string | null }[] | null)?.[0]
  return { status: hStatus(row?.status), id: row?.id ?? undefined }
}

export interface ServerHistoryRow { id: string; title: string; saved_at: string; songs: number; skipped_media: number }
export async function historyList(code: string, token: string): Promise<{ status: HistoryStatus; rows: ServerHistoryRow[] }> {
  if (!supabase) return { status: 'error', rows: [] }
  const { data, error } = await supabase.rpc('host_history_list', { p_code: code, p_token: token })
  if (error) return { status: 'error', rows: [] }
  const all = (data ?? []) as (ServerHistoryRow & { status: string })[]
  const status = hStatus(all[0]?.status)
  return { status, rows: status === 'ok' ? all.filter((x) => x.id) : [] }
}

export async function historyGet(code: string, token: string, id: string): Promise<{ status: HistoryStatus; setlist?: unknown }> {
  if (!supabase) return { status: 'error' }
  const { data, error } = await supabase.rpc('host_history_get', { p_code: code, p_token: token, p_id: id })
  if (error) return { status: 'error' }
  const row = (data as { status: string; setlist: unknown }[] | null)?.[0]
  return { status: hStatus(row?.status), setlist: row?.setlist }
}

export async function historyRename(code: string, token: string, id: string, title: string): Promise<HistoryStatus> {
  if (!supabase) return 'error'
  const { data, error } = await supabase.rpc('host_history_rename', { p_code: code, p_token: token, p_id: id, p_title: title })
  return error ? 'error' : hStatus(data)
}

/** 덮어쓰기(불러온 기록에 [저장]) — 이름은 그대로, 선곡·저장 시각만 바뀜(마이그레이션 20261126000000) */
export async function historyUpdate(code: string, token: string, id: string, r: { setlist: unknown; fingerprint: string; skippedMedia: number }): Promise<HistoryStatus> {
  if (!supabase) return 'error'
  const { data, error } = await supabase.rpc('host_history_update', { p_code: code, p_token: token, p_id: id, p_setlist: r.setlist, p_fingerprint: r.fingerprint, p_skipped: r.skippedMedia })
  return error ? 'error' : hStatus(data)
}

export async function historyDelete(code: string, token: string, id: string): Promise<HistoryStatus> {
  if (!supabase) return 'error'
  const { data, error } = await supabase.rpc('host_history_delete', { p_code: code, p_token: token, p_id: id })
  return error ? 'error' : hStatus(data)
}
