<script setup lang="ts">
/**
 * [제어] 들어가기(/:code/control). 역할을 정한다(2026-11-30 역할 재설계 — 로그인은 조작 권한이 아니다):
 *  1. 이 기기에 메인·서브 기록(토큰)이 있음 → 그 역할로 바로. 서버에 묻지 않는다(오프라인에서도 열림)
 *  2. 그 밖 → 비밀번호 하나: 서브 비밀번호면 서브(전체 조작 — 호스트 화면), 리모컨 비밀번호면 리모컨(◀▶·BLANK·FREEZE)
 * 메인 = 채널을 만든 기기뿐. 로그인한 기기라도 비밀번호를 넣어야 한다.
 * 숨은 입구(관리자): 비밀번호 화면의 채널 제목을 5번 누르면 관리자 비밀번호 칸 → 로그인 + 관리자 비밀번호 = 이 기기가 메인.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import { supabase } from '@/lib/supabase'
import * as api from '@/channel/api'
import { startHostSync, stopHostSync, publishHost, publishStylePreview, startRemote, stopRemote, sendRemote, remoteRejected, hostRevoked } from '@/channel/sync'
import { openHost, openRemote, closeChannel, adoptState, takeOverState, wipeLocal, useLive, videoCommand } from '@/live/liveStore'
import { loadHost, saveHost, saveVisit, isHostDirty, forgetChannelLocal } from '@/live/persistence'
import { requireLogin } from '@/lib/loginPrompt'
import ControlView from './ControlView.vue'
import { setMediaSource } from '@/media/media'

const route = useRoute()
const live = useLive()
const code = computed(() => api.normalizeCode(String(route.params.code ?? '')))

type Phase = 'loading' | 'password' | 'ready' | 'error'
const phase = ref<Phase>('loading')
const title = ref('')
const msg = ref('')
const pw = ref('')
const pwErr = ref<string | null>(null)
const busy = ref(false)
/** 서브 권한이 없어져 돌아왔을 때 안내 */
const kickedNote = ref<string | null>(null)
let ticket = 0 // 진입이 겹칠 때 늦게 끝난 쪽을 버린다

function teardown() {
  // closeChannel 먼저: 바로 적용 중이던 임시 설정의 '끝' 신호가 아직 열린 인터넷 연결로 나가도록
  closeChannel(); stopHostSync(); stopRemote()
  setMediaSource(null)
}
function fail(m: string) { msg.value = m; phase.value = 'error' }

async function enter() {
  const my = ++ticket
  teardown()
  phase.value = 'loading'
  pwErr.value = null
  const c = code.value
  if (!api.isCode(c)) return fail('잘못된 채널 번호입니다.')

  // 1. 이 기기의 메인·서브 기록 — 서버에 묻지 않는다(오프라인에서도 바로 열림)
  const hosted = loadHost(c)
  if (hosted?.token) return enterHost(c, hosted.title, null)
  // 권한을 잃은 기록(토큰 없음): 메인이었으면 PC 송출은 계속 쓸 수 있게 연다(📡 에 안내), 서브였으면 지운다
  if (hosted && hosted.role === 'main') return enterHost(c, hosted.title, null)
  if (hosted) forgetChannelLocal(c)

  if (!supabase) return fail('Supabase 설정(.env)이 없어 채널 기능을 쓸 수 없습니다.')
  await enterControl(c, undefined, my)
}

/** serverState: 처음 받은 서버 상태(다른 기기가 쓰던 것) — 더 새로우면 이어받는다 */
function enterHost(c: string, t: string, serverState: unknown) {
  title.value = t
  openHost(c, { publish: publishHost, publishPreview: publishStylePreview })
  // 이 PC 에 없는 그림(다른 기기가 넣은 것)은 서버에서 큰 그림으로 받아 이 PC 에 저장(출력 창이 읽음)
  setMediaSource({ code: c, kind: 'host', variant: 'full', persist: true })
  // 끊긴 동안 이 PC 에서 바꾼 게 있으면(서버에 못 올림) 여기서 서버 것을 따르지 않는다 — 다시 연결될 때 비교해서 맞춤(channel/sync.ts)
  if (!isHostDirty(c)) adoptState(serverState)
  startHostSync(c, { getState: () => JSON.parse(JSON.stringify(live.state)), adopt: adoptState, takeOver: takeOverState, videoCommand })
  phase.value = 'ready'
}

/** [제어] 비밀번호(또는 이 기기의 리모컨 토큰)로 입장 — 서버가 역할을 정한다 */
async function enterControl(c: string, password: string | undefined, my: number) {
  busy.value = true
  const j = await api.joinControl(c, password)
  busy.value = false
  if (my !== ticket) return
  switch (j.status) {
    case 'ok':
      title.value = j.title ?? c
      kickedNote.value = null
      if (j.role === 'sub' && j.token) {
        // 서브 = 전체 조작(호스트 화면). 토큰은 호스트 기록에 — 다음부터 바로 서브로
        saveHost(c, { title: title.value, token: j.token, controlTopic: j.controlTopic, viewTopic: j.viewTopic, role: 'sub' })
        return enterHost(c, title.value, j.state)
      }
      saveVisit(c, 'control', title.value) // 홈 "이 기기의 채널"
      openRemote(c, sendRemote)
      setMediaSource({ code: c, kind: 'control', variant: 'thumb', persist: false }) // 리모컨 = 작은 그림, 저장 안 함
      startRemote(c, j, (s) => adoptState(s))
      phase.value = 'ready'
      return
    case 'password_required': case 'token_rejected':
      title.value = j.title ?? title.value; phase.value = 'password'; return
    case 'bad_password':
      phase.value = 'password'; pwErr.value = '비밀번호가 맞지 않습니다'; return
    case 'locked':
      phase.value = 'password'; pwErr.value = '시도가 너무 많습니다. 잠시 후 다시 시도하세요'; return
    case 'not_found':
      return fail('채널을 찾을 수 없습니다. 번호를 확인하세요. (삭제된 채널일 수 있습니다)')
    default:
      return fail(j.error ? `서버에 연결할 수 없습니다: ${j.error}` : '서버에 연결할 수 없습니다.')
  }
}

function submit() {
  void enterControl(code.value, pw.value, ++ticket)
  pw.value = ''
}

// ── 숨은 입구(관리자) ──
const taps = ref(0)
let tapTimer: number | undefined
const adminOpen = ref(false)
const adminPw = ref('')
const adminErr = ref<string | null>(null)
function tapTitle() {
  clearTimeout(tapTimer)
  tapTimer = window.setTimeout(() => { taps.value = 0 }, 1500)
  if (++taps.value >= 5) { taps.value = 0; adminOpen.value = true; adminErr.value = null }
}
async function adminSubmit() {
  adminErr.value = null
  if (!(await requireLogin('관리자 권한은 로그인이 필요합니다.'))) return
  busy.value = true
  const r = await api.adminClaimMain(code.value, adminPw.value)
  busy.value = false
  adminPw.value = ''
  if (r.status !== 'ok' || !r.grant) {
    adminErr.value = r.status === 'locked' ? '잠시 후 다시 시도하세요' : r.status === 'not_found' ? '채널이 없습니다' : '맞지 않습니다'
    return
  }
  const g = r.grant
  saveHost(code.value, { title: g.title, token: g.token, controlTopic: g.controlTopic, viewTopic: g.viewTopic, role: 'main' })
  adminOpen.value = false
  ++ticket
  teardown()
  enterHost(code.value, g.title, g.state)
}

// 리모컨 토큰이 거부되면(비밀번호 변경·만료) 비밀번호 입력으로 돌아간다
watch(remoteRejected, (v) => { if (v) void enter() })
// 서브 권한이 없어짐(서브 비밀번호 변경·없애기): 이 기기의 선곡을 지우고(송출 창 = 검은 화면) 비밀번호 화면으로
watch(hostRevoked, (r) => {
  if (r !== 'sub') return
  const c = code.value
  wipeLocal()
  forgetChannelLocal(c)
  kickedNote.value = '서브 비밀번호가 바뀌어 이 기기의 권한이 없어졌습니다. 새 비밀번호를 입력하세요.'
  void enter()
})
watch(code, () => void enter())

onMounted(() => void enter())
onBeforeUnmount(() => { ticket++; clearTimeout(tapTimer); teardown() })
</script>

<template>
  <ControlView v-if="phase === 'ready'" :key="code" :title="title" />

  <main v-else class="gate">
    <div v-if="phase === 'loading'" class="card"><p>불러오는 중…</p></div>

    <form v-else-if="phase === 'password'" class="card" @submit.prevent="submit">
      <h1 @click="tapTitle">{{ title || '채널' }}</h1>
      <p>비밀번호를 입력하세요.<br /><small><b>리모컨 비밀번호</b> = 넘기기·BLANK·FREEZE, <b>서브 비밀번호</b> = 전체 조작.<br />한 번 입력하면 이 기기가 기억합니다.</small></p>
      <p v-if="kickedNote" class="err">{{ kickedNote }}</p>
      <input v-model="pw" name="ctlpw" type="password" autocomplete="off" autofocus placeholder="리모컨 또는 서브 비밀번호" />
      <button class="primary" :disabled="busy || !pw">입장</button>
      <p v-if="pwErr" class="err">{{ pwErr }}</p>
      <p><small>로그인해도 비밀번호는 필요합니다. 채널을 만든 기기는 비밀번호 없이 메인으로 열립니다.</small></p>
      <router-link to="/">← 처음으로</router-link>
    </form>

    <div v-else class="card">
      <p>{{ msg }}</p>
      <router-link to="/">← 처음으로</router-link>
    </div>

    <!-- 숨은 입구: 제목 5번 → 관리자 비밀번호(서버 해시, 5번 틀리면 10분 잠금) -->
    <form v-if="adminOpen && phase === 'password'" class="card admin" @submit.prevent="adminSubmit">
      <input v-model="adminPw" name="adminpw" type="password" autocomplete="off" placeholder="•••" aria-label="관리자" />
      <div class="row">
        <button class="quiet" type="button" @click="adminOpen = false">닫기</button>
        <button :disabled="busy || !adminPw">확인</button>
      </div>
      <p v-if="adminErr" class="err">{{ adminErr }}</p>
    </form>
  </main>
</template>

<style scoped>
.gate { min-height: 100dvh; display: grid; place-content: center; gap: 16px; padding: 24px; }
.card { display: grid; gap: 12px; width: min(340px, 100%); text-align: center; }
h1 { margin: 0; font-size: 20px; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; }
p { margin: 0; color: var(--muted); font-size: 13px; }
small { color: var(--muted); }
.err { color: var(--pgm); }
button { padding: 12px; font-size: 16px; }
a { color: var(--accent); font-size: 13px; }
.admin { padding-top: 12px; border-top: 1px solid var(--line); }
.admin .row { display: flex; gap: 8px; }
.admin .row button { flex: 1; font-size: 14px; padding: 8px; }
</style>
