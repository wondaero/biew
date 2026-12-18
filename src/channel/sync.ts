/**
 * 인터넷 송출의 실시간 연결. 송출 상태의 원본은 서버(channels.state).
 * 네트워크가 끊겨도 로컬 송출(PC 컨트롤러 ↔ 출력 창, BroadcastChannel)은 멈추지 않는다.
 *
 * 호스트(PC): 이 PC 에 저장된 호스트 토큰(live/persistence.ts 의 host 기록)으로 — 로그인 불필요.
 *   - PC 에서 조작하면 화면을 먼저 바꾸고(liveStore.commit) 서버에 올린다(host_set_state).
 *     못 올리면(인터넷 끊김) '서버에 아직 못 올림'(dirty)을 남기고 PC 혼자 계속. 다시 연결되면 서버와 비교해
 *     이 PC 만 바꿨으면 PC 것을 올리고(force), 다른 기기만 바꿨으면 서버 것을 따르고, 둘 다 바꿨으면 묻는다(hostConflict).
 *   - 리모컨이 서버 상태를 바꾸면 알림이 오는데, 알림 내용은 믿지 않고 서버에서 다시 읽는다(host_join)
 *     — 실시간 주소는 리모컨도 보낼 수 있어 가짜 상태(선곡 교체 등)를 섞을 수 있기 때문.
 * 리모컨(폰): 명령을 서버로(remote_command — 서버가 검사·적용, PC 가 꺼져 있어도 동작).
 *   결과 상태를 화면에 쓰고, control/view 주소로 알린다(DB 발 공개 알림은 전달되지 않아 변경한 쪽이 알림 — 마이그레이션 20261118010000).
 *   상태는 control 주소에서만 받는다(view 주소는 보는 기기도 보낼 수 있으므로).
 */
import { ref, watch } from 'vue'
import type { LiveState } from '@shared/types'
import { supabase } from '@/lib/supabase'
import { SupabaseRealtimeTransport } from '@/sync/SupabaseRealtimeTransport'
import type { Command, SyncMessage } from '@/sync/SyncTransport'
import { session } from '@/lib/auth'
import { isLiveState, normalizeLive, loadHost, patchHost, setHostDirty, isHostDirty, setHostBase, getHostBase } from '@/live/persistence'
import { sameContent, describeDiff } from '@shared/stateDiff'
import * as api from './api'
import { hostMediaStart, hostMediaStop, hostMediaKick, hostMediaReconnect } from './mediaSync'
import { bumpMedia } from '@/media/media'
import { videos, videoStatus, type VideoCmd } from '@/media/video'
import { acceptVideoRemote, parseVideoStatus, forwardGate } from './videoNet'

export type Link = 'off' | 'connecting' | 'live' | 'error'
export const hostLink = ref<Link>('off')
/**
 * 이 기기의 메인·서브 권한이 사라짐(2026-11-30 역할 재설계 — 로그인으로 다시 받지 않는다):
 *  main = 다른 기기가 메인이 됨(되찾기·관리자) → PC 송출은 계속, 재시도 안 함
 *  sub  = 서브 비밀번호가 바뀜·없어짐 → ControlGate 가 이 기기의 선곡을 지우고(송출 창은 검은 화면) 비밀번호 화면으로
 */
export const hostRevoked = ref<'main' | 'sub' | null>(null)
/** 서버가 알려 준 이 기기의 역할과 채널 비밀번호 유무(📡 관리 화면) */
export const hostRole = ref<'main' | 'sub'>('main')
export const hostHasSub = ref(false)
export const hostHasView = ref(false)
/** 이 채널이 서버에서 삭제됨(다른 기기에서 지움 등) → 재시도하지 않는다. PC 송출(출력 창, BroadcastChannel)은 계속된다 */
export const hostDeleted = ref(false)
export const remoteLink = ref<Link>('off')
/** 리모컨의 토큰이 거부됨(접속 끊기·비밀번호 변경·만료·채널 삭제) → 입력 화면으로 돌아가야 함 */
export const remoteRejected = ref(false)

const BAD = (st: string) => st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED'

// ── 호스트 ──────────────────────────────────────────
let hostCode: string | null = null
let view: SupabaseRealtimeTransport | null = null
let ctl: SupabaseRealtimeTransport | null = null
let getState: (() => LiveState) | null = null
let adopt: ((s: unknown) => void) | null = null
let takeOver: ((s: LiveState) => void) | null = null
let retryTimer: number | undefined
let checkTimer: number | undefined
let fetchTimer: number | undefined
/** 지금 연결된 실시간 주소(10초마다 확인). 다른 기기에서 '리모컨 쫓아내기'·'보기 비밀번호 변경'을 하면 바뀐다 → 다시 연결 */
let curCtl: string | null = null
let curView: string | null = null
let gen = 0
let pushing = false
let queued: { s: LiveState; force: boolean } | null = null

/** 채널이 서버에서 사라짐: 실시간 연결을 닫고 재시도·주기 확인을 멈춘다(로컬 상태·출력 창은 그대로) */
function markDeleted() {
  gen++
  closeHostTransports()
  hostDeleted.value = true
  hostLink.value = 'error'
}

function closeHostTransports() {
  view?.close(); ctl?.close(); view = null; ctl = null
}

/** 토큰 거부 = 이 기기의 권한이 사라짐. 연결·재시도를 멈춘다(로컬 상태·출력 창은 그대로 — 서브는 ControlGate 가 정리) */
function onRejected(code: string) {
  const role = loadHost(code)?.role ?? hostRole.value
  patchHost(code, { token: null })
  gen++
  closeHostTransports()
  hostRevoked.value = role
  hostLink.value = 'error'
}

/**
 * 비밀번호를 바꾼 직후(메인): 옛 실시간 주소로 '다시 확인해' 신호 → 그 주소의 기기들이 30초를 기다리지 않고 바로 서버에 묻는다
 * (권한이 없어졌으면 그 자리에서 튕김). 신호 내용은 믿지 않고 계기로만 쓰므로 누가 보내도 안전하다. 그다음 새 주소로 다시 연결.
 */
export function sendRecheck() {
  const m: SyncMessage = { type: 'recheck' }
  view?.send(m); ctl?.send(m)
  holdTopics = false
  window.setTimeout(() => void connectHost(), 300) // 보낸 뒤에 옛 연결을 닫는다
}
/**
 * 비밀번호를 바꾸기 직전에 부른다: 바뀐 주소를 10초 확인이 먼저 보고 다시 연결해 버리면 recheck 가 새 주소로 나가
 * 튕겨야 할 기기가 못 받는다 → 그동안 주소 변경에 따른 재연결을 미룬다. 실패하면 endPasswordChange.
 */
let holdTopics = false
export function beginPasswordChange() { holdTopics = true }
export function endPasswordChange() { holdTopics = false }

/** 비밀번호 유무가 바뀜(📡 관리) */
export function setHostFlags(f: { hasSub?: boolean; hasView?: boolean }) {
  if (f.hasSub !== undefined) hostHasSub.value = f.hasSub
  if (f.hasView !== undefined) hostHasView.value = f.hasView
}
/** 이 기기가 메인이 됨(서브 → 되찾기) */
export function becameMain() {
  hostRole.value = 'main'
  if (hostCode) patchHost(hostCode, { role: 'main' })
}

async function connectHost() {
  const code = hostCode
  if (!code || !supabase) return
  const my = ++gen
  closeHostTransports()
  hostLink.value = 'connecting'
  if (!navigator.onLine) { hostLink.value = 'error'; return }
  // 토큰이 없는 메인 기록 = 만들 때 토큰을 못 받음(인터넷 순간 끊김 등) → 로그인돼 있으면 다시 받아 본다
  // (서버는 메인이 이미 있으면 거절 — 그때는 정말 권한을 잃은 것)
  if (!loadHost(code)?.token && loadHost(code)?.role !== 'sub' && session.value) {
    const g = await api.issueHostToken(code)
    if (my !== gen) return
    if (g.grant) patchHost(code, { token: g.grant.token, controlTopic: g.grant.controlTopic, viewTopic: g.grant.viewTopic, role: 'main' })
  }
  const token = loadHost(code)?.token
  if (!token) { onRejected(code); return }

  const j = await api.hostJoin(code, token)
  if (my !== gen) return
  if (j.status === 'token_rejected') { onRejected(code); return }
  if (j.status === 'not_found') { markDeleted(); return }
  if (j.status !== 'ok' || !j.controlTopic || !j.viewTopic) { hostLink.value = 'error'; return }
  hostRevoked.value = null
  if (j.role) hostRole.value = j.role
  setHostFlags(j)
  patchHost(code, { title: j.title ?? loadHost(code)?.title ?? code, controlTopic: j.controlTopic, viewTopic: j.viewTopic, ...(j.role ? { role: j.role } : {}) })

  curCtl = j.controlTopic; curView = j.viewTopic
  view = new SupabaseRealtimeTransport(supabase, j.viewTopic, { sendOnly: true })
  ctl = new SupabaseRealtimeTransport(supabase, j.controlTopic, {
    onStatus: (st) => {
      if (my !== gen) return
      if (st === 'SUBSCRIBED') hostLink.value = 'live'
      else if (BAD(st)) hostLink.value = 'error'
    },
  })
  // 알림은 '바뀌었다'는 신호로만 — 실제 상태는 서버에서 읽는다
  // recheck = 메인이 비밀번호를 바꿈 → 이 기기(서브)의 권한도 바로 확인(없어졌으면 fetchNow 가 onRejected)
  ctl.subscribe((m) => {
    if (m.type === 'state' || m.type === 'recheck') void fetchNow()
    else if (m.type === 'video-remote') hostVideoRemote(m.id, m.cmd)
    else if (m.type === 'video-status') netVideoStatus(m)
  })
  hostMediaReconnect() // 그림: 서버 목록부터 다시 읽고 빠진 것 올리기(그림이 없으면 아무것도 안 함)

  // 상태 맞추기(2026-11-30 사용자 결정 — 둘 다 바꿨을 때만 묻는다):
  //  · 끊긴 동안 이 PC 만 바꿈(서버 version 이 마지막으로 맞춘 그대로) → PC 것을 올림
  //  · 다른 기기만 바꿈(이 PC 는 그대로) → 서버 것을 따라감
  //  · 둘 다 바꿨는데 내용이 같음 → 그냥 이어서 / 내용이 다름 → hostConflict(컨트롤러 위 알림 줄에서 고름)
  const local = getState?.()
  if (isHostDirty(code) && local) {
    const srv = isLiveState(j.state) ? normalizeLive(j.state) : null
    const base = getHostBase(code)
    // base 가 없으면(이 기능 전 버전에서 끊김) 예전처럼 PC 기준
    if (!srv || base === null || srv.version <= base || sameContent(local, srv)) await push(local, true)
    else setConflict(srv, local)
  } else {
    if (j.state) adopt?.(j.state)
    const now = getState?.()
    if (now && (!j.state || now.version > j.state.version)) await push(now, false)
    else if (isLiveState(j.state)) setHostBase(code, j.state.version)
  }
}

/** 끊긴 동안 이 PC 와 다른 기기가 둘 다 바꿈 — 고를 때까지 이 PC 송출은 그대로(서버에 올리지도, 서버 것을 따르지도 않음) */
export const hostConflict = ref<{ server: LiveState; diffs: string[] } | null>(null)
function setConflict(server: LiveState, local: LiveState) {
  hostConflict.value = { server, diffs: describeDiff(local, server) }
}

/**
 * 충돌 고르기. local = 이 PC 상태를 서버에 올림 / server = 서버 상태를 이 PC 송출에 반영(그 뒤 새 version 으로 다시 올림 —
 * 이 PC 의 version 이 더 클 수 있어 출력 창이 옛 version 으로 보고 무시하지 않도록 commit 을 거친다).
 */
export function resolveConflict(choice: 'local' | 'server') {
  const c = hostConflict.value
  if (!c || !hostCode) return
  hostConflict.value = null
  if (choice === 'server') takeOver?.(c.server)
  else { const s = getState?.(); if (s) void push(s, true) }
}

/**
 * 서버의 현재 상태를 읽어 반영(리모컨이 바꿨을 때). 알림을 받으면 기다리지 않고 바로 읽는다(2026-11-22 성능 점검 —
 * 예전엔 0.03초 모아서 읽었다). 알림이 몰리면: 읽는 중엔 새로 읽지 않고, 끝난 뒤 한 번만 더 읽는다(마지막 변경을 놓치지 않게).
 * 타이머를 거치지 않는 이유: 가려진 창은 브라우저가 타이머를 늦춘다.
 * 주소가 바뀌었으면(다른 기기에서 쫓아내기·보기 비밀번호 변경) 다시 연결한다.
 */
/** 읽는 중(시작 시각, 0 = 아님). 응답이 안 오는 요청(인터넷이 순간 끊김)이 다음 읽기를 영영 막지 않게 5초 지나면 무시 */
let fetchingSince = 0
let fetchAgain = false
/** 올리는 중이라 미룬 읽기 — 올리기가 끝나면 바로(타이머 없이) */
let fetchAfterPush = false
const FETCH_STUCK_MS = 5000
function scheduleFetch(delay = 0) {
  clearTimeout(fetchTimer)
  fetchTimer = window.setTimeout(() => void fetchNow(), delay)
}
async function fetchNow() {
  if (fetchingSince && Date.now() - fetchingSince < FETCH_STUCK_MS) {
    fetchAgain = true
    // 읽던 요청이 응답 없이 멈추면 finally 가 안 와서 '한 번 더'가 영영 안 될 수 있다 → 멈춤 시한이 지나면 다시 시도
    scheduleFetch(FETCH_STUCK_MS - (Date.now() - fetchingSince) + 20)
    return
  }
  const code = hostCode
  const token = code ? loadHost(code)?.token : null
  if (!code || !token) return
  if (pushing || queued) { fetchAfterPush = true; return } // 올리는 중이면 끝난 뒤 바로(push 의 finally)
  const started = Date.now()
  fetchingSince = started
  try {
    const j = await api.hostJoin(code, token)
    if (code !== hostCode) return
    if (j.status === 'ok') {
      if (!holdTopics && ((j.controlTopic && j.controlTopic !== curCtl) || (j.viewTopic && j.viewTopic !== curView))) { void connectHost(); return }
      if (hostConflict.value) {
        // 고르는 동안 다른 기기가 또 바꿨으면 다른 점만 새로(따라가지 않음). 그 사이 같아졌으면 알림을 닫고 이어서
        const srv = isLiveState(j.state) ? normalizeLive(j.state) : null
        const local = getState?.()
        if (srv && local) {
          if (sameContent(local, srv)) { hostConflict.value = null; void push(local, true) }
          else setConflict(srv, local)
        }
        return
      }
      setHostFlags(j)
      if (j.role && j.role !== hostRole.value) { hostRole.value = j.role; patchHost(code, { role: j.role }) } // 다른 데서 메인이 됨 등
      if (j.state) adopt?.(j.state)
      if (isLiveState(j.state) && !isHostDirty(code)) setHostBase(code, j.state.version)
    } else if (j.status === 'token_rejected') void onRejected(code)
    else if (j.status === 'not_found') markDeleted()
  } finally {
    // 늦게 끝난 옛 요청(5초 넘어 무시된 것)이 새 요청의 표시를 지우지 않게
    if (fetchingSince === started) {
      fetchingSince = 0
      // 그 사이 다른 채널로 갔으면(code 가 바뀜) 옛 채널의 '한 번 더'는 버린다
      if (fetchAgain && code === hostCode) { fetchAgain = false; clearTimeout(fetchTimer); void fetchNow() }
    }
  }
}

/** 서버에 올리고, 성공하면 보기 기기·리모컨에 알린다. 동시에 여러 번 오면 마지막 것만 이어서 */
async function push(s: LiveState, force: boolean) {
  const code = hostCode
  if (!code) return
  if (pushing) { queued = { s, force: force || !!queued?.force }; return }
  const token = loadHost(code)?.token
  if (!token) { setHostDirty(code, true); return }
  pushing = true
  try {
    const st = await api.hostSetState(code, token, s, force)
    if (code !== hostCode) return
    if (st === 'ok') {
      setHostDirty(code, false)
      setHostBase(code, s.version)
      const msg: SyncMessage = { type: 'state', state: s }
      view?.send(msg); ctl?.send(msg)
    } else if (st === 'stale') {
      setHostDirty(code, false) // 그 사이 리모컨이 바꿈 → 서버 것을 따른다
      scheduleFetch(0)
    } else if (st === 'token_rejected') {
      setHostDirty(code, true)
      void onRejected(code)
    } else if (st === 'not_found') {
      markDeleted()
    } else {
      setHostDirty(code, true) // 인터넷 끊김 등 — PC 혼자 계속, 다시 연결되면 서버와 비교(connectHost)
      hostLink.value = 'error'
    }
  } finally {
    pushing = false
    const q = queued
    queued = null
    if (q) void push(q.s, q.force)
    else if (fetchAfterPush) { fetchAfterPush = false; void fetchNow() }
  }
}

const onOnline = () => { if (hostCode && !hostDeleted.value && !hostRevoked.value) void connectHost() }
const onOffline = () => { if (hostCode) hostLink.value = 'error' }
// 로그인하면 이 PC 의 호스트 토큰을 새로 받아 다시 연결

export function startHostSync(code: string, opts: { getState: () => LiveState; adopt: (s: unknown) => void; takeOver: (s: LiveState) => void; videoCommand?: (id: string, cmd: VideoCmd) => void }) {
  stopHostSync()
  hostCode = code
  getState = opts.getState
  onVideoCmd = opts.videoCommand ?? null
  // 이 PC 송출 창이 보낸 영상 상태 → 리모컨·다른 PC 에(재생 중 표시·시간). 상태가 바뀌면 바로, 같은 상태면 1초에 한 번까지
  // (송출 창은 재생 중 0.5초·멈춤 2초마다 보고 — 멈춰 있어도 '파일 있는 PC 가 연결됨'이 계속 전달된다)
  const gate = forwardGate()
  stopVideoFwd = watch(videoStatus, (s) => {
    if (!s || !videos.has(s.id) || !gate(s, Date.now())) return
    ctl?.send({ type: 'video-status', id: s.id, playing: s.playing, t: s.t, dur: s.dur, ended: s.ended, blocked: s.blocked })
  })
  adopt = opts.adopt
  takeOver = opts.takeOver
  // 서버 확인 전(오프라인 포함)에도 이 기기의 역할대로 그린다 — 서브가 메인 화면(비밀번호 관리)을 보지 않게
  hostRole.value = loadHost(code)?.role ?? 'main'
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  // 그림 올리기 — 다 올리면 리모컨·보기에 알림(그쪽이 받는다)
  hostMediaStart(code, { getState: opts.getState, notify: () => { const m: SyncMessage = { type: 'media-ready' }; view?.send(m); ctl?.send(m) } })
  retryTimer = window.setInterval(() => {
    if (hostCode && hostLink.value === 'error' && !hostRevoked.value && !hostDeleted.value) void connectHost()
  }, 15000)
  // 10초마다 서버 확인: 다른 기기에서 바꾼 주소(리모컨 쫓아내기·보기 비밀번호)와 놓친 리모컨 변경을 따라잡는다.
  // 30초였을 때 타이밍에 따라 따라오기까지 21~42초로 들쭉날쭉했다 → 10초. 가벼운 조회 1회라 부담 없음
  checkTimer = window.setInterval(() => { if (hostCode && hostLink.value === 'live') scheduleFetch(0) }, 10000)
  void connectHost()
}

/** 주소가 바뀐 뒤(이 PC 에서 쫓아내기·보기 비밀번호 변경) 바로 다시 연결 */
export function reconnectHost() { void connectHost() }

// ── 영상 장(인터넷 송출, 2026-12-18 사용자 결정) ───────────
// 영상 파일은 넣은 PC 에만(서버에 안 올림). 재생·일시정지·처음부터는 리모컨 이상 누구나 → control 주소로 신호,
// 파일을 가진 PC 가 지금 송출 중인 영상일 때만 자기 송출 창에서 실행. 상태는 그 PC 가 다시 알려 모두가 "재생 중 0:42 / 3:10" 을 본다.
let onVideoCmd: ((id: string, cmd: VideoCmd) => void) | null = null
let stopVideoFwd: (() => void) | null = null
const hasVideo = (id: string) => videos.has(id)

/** 리모컨·다른 PC 의 재생 신호 — 이 PC 에 파일이 있고 지금 송출 중인 영상일 때만. 막 장을 옮긴 직후(서버 상태를 아직 못 받음)면 읽은 뒤 한 번 더 확인 */
function hostVideoRemote(id: unknown, cmd: unknown, retry = true) {
  if (acceptVideoRemote(getState?.(), id, cmd, hasVideo)) { onVideoCmd?.(id as string, cmd); return }
  if (retry && typeof id === 'string' && hasVideo(id)) { void fetchNow(); window.setTimeout(() => hostVideoRemote(id, cmd, false), 800) }
}

/** 다른 PC 가 알린 영상 상태(이 기기에 그 파일이 없을 때만 — 있으면 내 송출 창이 원본) */
function netVideoStatus(m: unknown) {
  const s = parseVideoStatus(m, hasVideo)
  if (s) videoStatus.value = { ...s, at: Date.now() }
}

/** 이 기기에 파일이 없는 영상의 재생 조작 → 파일을 가진 PC 로(호스트 PC·리모컨 모두) */
export function sendVideoRemote(id: string, cmd: VideoCmd) {
  const m: SyncMessage = { type: 'video-remote', id, cmd }
  ctl?.send(m); rCtl?.send(m)
}

/** liveStore 가 PC 조작으로 상태가 바뀔 때마다 호출 */
export function publishHost(s: LiveState) {
  const code = hostCode
  if (!code || hostDeleted.value) return
  hostMediaKick() // 선곡에 그림을 넣거나 뺐으면 서버에도
  setHostDirty(code, true) // 서버 확인 전까지는 '못 올림'(중간에 새로고침돼도 다시 연결 시 서버와 비교)
  // 충돌을 고르기 전에 이 PC 에서 또 조작했으면 = 지금 진행하는 사람의 손이 우선 → 이 PC 상태로
  if (hostConflict.value) { hostConflict.value = null; void push(s, true); return }
  void push(s, false)
}

/**
 * 출력 설정 '바로 적용' 임시 설정을 보기 기기에(인터넷, 서버 DB 를 거치지 않는 실시간 알림만).
 * 슬라이더를 끄는 동안 수십 번 오므로 0.3초에 한 번으로 묶는다(마지막 것은 반드시 보냄). 리모컨 주소엔 안 보냄(리모컨 화면은 설정을 안 그림).
 */
const PREVIEW_GAP_MS = 300
let previewLast = 0
let previewTimer: number | undefined
let previewPending: SyncMessage | null = null
export function publishStylePreview(m: Extract<SyncMessage, { type: 'style-preview' }>) {
  if (!hostCode) return
  previewPending = m
  const wait = PREVIEW_GAP_MS - (Date.now() - previewLast)
  if (wait <= 0) flushPreview()
  else if (previewTimer === undefined) previewTimer = window.setTimeout(flushPreview, wait)
}
function flushPreview() {
  clearTimeout(previewTimer); previewTimer = undefined
  const m = previewPending
  previewPending = null
  if (!m) return
  previewLast = Date.now()
  view?.send(m)
}

export function stopHostSync() {
  gen++
  clearInterval(retryTimer); clearInterval(checkTimer); clearTimeout(fetchTimer)
  if (previewPending) flushPreview() // 묶여 기다리던 마지막 것(보통 '끝' 신호)은 보내고 닫는다
  fetchingSince = 0; fetchAgain = false; fetchAfterPush = false // 옛 채널의 읽기가 새 채널을 막지 않게
  clearTimeout(previewTimer); previewTimer = undefined; previewPending = null
  curCtl = null; curView = null
  window.removeEventListener('online', onOnline)
  window.removeEventListener('offline', onOffline)
  hostMediaStop()
  stopVideoFwd?.(); stopVideoFwd = null; onVideoCmd = null
  closeHostTransports()
  hostCode = null; getState = null; adopt = null; takeOver = null; queued = null; pushing = false
  hostConflict.value = null
  hostLink.value = 'off'
  hostRevoked.value = null
  hostRole.value = 'main'; hostHasSub.value = false; hostHasView.value = false
  holdTopics = false
  hostDeleted.value = false
}

// ── 리모컨 ──────────────────────────────────────────
let remoteCode: string | null = null
let rCtl: SupabaseRealtimeTransport | null = null
let rView: SupabaseRealtimeTransport | null = null
let rOnState: ((s: LiveState) => void) | null = null
let catchTimer: number | undefined
let rTopic: string | null = null
let rViewTopic: string | null = null

function rejectRemote() {
  remoteRejected.value = true
  stopRemote(true)
}

/** 토큰 확인 + 서버 상태로 따라잡기(끊긴 동안 놓친 변경 보정) */
async function catchUp() {
  const code = remoteCode
  if (!code) return
  const j = await api.joinControl(code)
  if (code !== remoteCode) return
  if (j.status === 'token_rejected' || j.status === 'password_required' || j.status === 'not_found') return rejectRemote()
  // 주소가 바뀜(메인이 서브 비밀번호를 바꾸면 제어 주소도 새로 — 리모컨 토큰은 그대로) → 새 주소로 다시 연결
  if (j.status === 'ok' && rOnState && ((j.controlTopic && j.controlTopic !== rTopic) || (j.viewTopic && j.viewTopic !== rViewTopic))) { startRemote(code, j, rOnState); return }
  if (j.status === 'ok' && j.state) rOnState?.(j.state)
}
const onVisible = () => { if (document.visibilityState === 'visible') void catchUp() }

export function startRemote(code: string, join: api.Join, onState: (s: LiveState) => void) {
  stopRemote()
  remoteRejected.value = false
  if (!supabase || !join.controlTopic) { remoteLink.value = 'error'; return }
  remoteCode = code
  rOnState = onState
  rTopic = join.controlTopic
  rViewTopic = join.viewTopic
  if (join.state) onState(join.state)
  remoteLink.value = 'connecting'
  rCtl = new SupabaseRealtimeTransport(supabase, join.controlTopic, {
    onStatus: (st) => {
      if (st === 'SUBSCRIBED') { remoteLink.value = 'live'; void catchUp() }
      else if (BAD(st)) remoteLink.value = 'error'
    },
  })
  rCtl.subscribe((m) => {
    if (m.type === 'state' && isLiveState(m.state)) onState(normalizeLive(m.state))
    else if (m.type === 'media-ready') bumpMedia() // 호스트가 그림을 올림 → 없던 그림 다시 받기
    else if (m.type === 'recheck') void catchUp() // 메인이 비밀번호를 바꿈 → 바로 확인(권한이 없어졌으면 비밀번호 화면)
    else if (m.type === 'video-status') netVideoStatus(m) // 영상을 가진 PC 의 재생 상태
  })
  if (join.viewTopic) rView = new SupabaseRealtimeTransport(supabase, join.viewTopic, { sendOnly: true })
  catchTimer = window.setInterval(() => void catchUp(), 30000)
  document.addEventListener('visibilitychange', onVisible)
}

/** 명령을 서버로 → 서버가 적용한 상태를 화면에 쓰고 PC·보기 기기에 알림 */
export async function sendRemote(cmd: Command) {
  const code = remoteCode
  if (!code) return
  const r = await api.remoteCommand(code, cmd)
  if (code !== remoteCode) return
  if (r.status === 'ok' && r.state) {
    rOnState?.(r.state)
    const msg: SyncMessage = { type: 'state', state: r.state }
    rCtl?.send(msg); rView?.send(msg)
  } else if (r.status === 'token_rejected' || r.status === 'not_found') rejectRemote()
  else if (r.status === 'error') remoteLink.value = 'error'
}

/** keepRejected: 거부로 멈춘 경우 rejected 표시를 유지 */
export function stopRemote(keepRejected = false) {
  clearInterval(catchTimer)
  document.removeEventListener('visibilitychange', onVisible)
  rCtl?.close(); rView?.close(); rCtl = null; rView = null
  remoteCode = null; rOnState = null
  remoteLink.value = 'off'
  if (!keepRejected) remoteRejected.value = false
}
