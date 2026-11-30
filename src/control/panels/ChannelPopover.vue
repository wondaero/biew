<script setup lang="ts">
/**
 * 메인·서브 전용: 채널 번호·링크·QR + 관리.
 *  메인 = 🔑 비밀번호 관리(리모컨·서브·보기 — 로그인 불필요, 이 기기의 메인 권한으로) · 채널 삭제(로그인도 필요)
 *  서브 = 관리 없음. 메인 기기를 잃었을 때 "이 기기를 메인으로"(로그인 — 만든 계정)
 * 비밀번호를 바꾸면 그 역할의 기기는 바로 튕긴다(옛 주소로 recheck 신호 — channel/sync.ts sendRecheck). 이 기기는 끊기지 않는다.
 */
import { ref, watch, computed } from 'vue'
import { useRouter } from 'vue-router'
import QRCode from 'qrcode'
import * as api from '@/channel/api'
import { hostLink, hostRevoked, hostDeleted, hostRole, hostHasSub, hostHasView, sendRecheck, beginPasswordChange, endPasswordChange, setHostFlags, becameMain } from '@/channel/sync'
import { forgetChannelLocal, loadHost } from '@/live/persistence'
import { requireLogin } from '@/lib/loginPrompt'
import { useBackClose } from '@/lib/backClose'
import OnAirStrip from '../OnAirStrip.vue'

const props = defineProps<{ code: string; title: string }>()
const emit = defineEmits<{ close: [] }>()
const router = useRouter()
useBackClose(() => true, () => emit('close')) // 뒤로가기 = 닫기

const viewUrl = computed(() => location.origin + api.viewPath(props.code))
const controlUrl = computed(() => location.origin + api.controlPath(props.code))
const isLocal = /^(localhost|127\.|\[::1\])/.test(location.hostname)
/** QR 탭: 보기 / 제어. 제어 주소는 열면 비밀번호를 묻는다(리모컨 또는 서브 — QR 만으로는 조작 못 함) */
const qrKind = ref<'view' | 'control'>('view')
const qrUrl = computed(() => (qrKind.value === 'view' ? viewUrl.value : controlUrl.value))
const qr = ref<string | null>(null)
watch(qrUrl, async (u) => { qr.value = await QRCode.toDataURL(u, { margin: 1, width: 200 }) }, { immediate: true })

const copied = ref<string | null>(null)
async function copy(label: string, text: string) {
  try { await navigator.clipboard.writeText(text); copied.value = label; setTimeout(() => (copied.value = null), 1500) } catch { /* ignore */ }
}

const isMain = computed(() => hostRole.value === 'main')
const linkText = computed(() =>
  hostDeleted.value ? '이 채널은 서버에서 삭제되었습니다 — 폰·보기는 끊겼고 PC 송출은 계속됩니다'
    : hostRevoked.value === 'main' ? '이 기기는 더 이상 메인이 아닙니다(다른 기기가 메인이 됨) — PC 송출은 계속됩니다'
      : hostLink.value === 'live' ? '● 폰·보기 연결 준비됨'
        : hostLink.value === 'connecting' ? '연결 중…'
          : hostLink.value === 'error' ? '폰·보기 연결 안 됨 (송출은 정상) — 자동 재시도 중' : '',
)

const token = () => loadHost(props.code)?.token ?? null
const showManage = ref(false)
const pwIn = ref<Record<api.PwKind, string>>({ control: '', sub: '', view: '' })
const msg = ref<string | null>(null)
const busy = ref(false)
const PW_NAME: Record<api.PwKind, string> = { control: '리모컨', sub: '서브', view: '보기' }

/** 비밀번호 설정·변경(값) 또는 없애기(remove — 서브·보기만) */
async function setPw(kind: api.PwKind, remove = false) {
  msg.value = null
  const v = remove ? '' : pwIn.value[kind]
  if (!remove && v.length < 4) { msg.value = `새 ${PW_NAME[kind]} 비밀번호를 4자 이상 입력하세요`; return }
  const isNew = (kind === 'sub' && !hostHasSub.value) || (kind === 'view' && !hostHasView.value)
  const q = remove
    ? (kind === 'sub'
      ? '서브 비밀번호를 없앱니다. 지금 서브로 들어와 있는 기기는 바로 권한을 잃고, 다시 만들기 전까지 아무도 서브로 들어올 수 없습니다.'
      : '보기 비밀번호를 없앱니다. 채널 번호만 알면 누구나 볼 수 있게 됩니다.')
    : `${PW_NAME[kind]} 비밀번호를 ${isNew ? '만듭니다' : '바꿉니다'}.\n${isNew ? '' : `지금 들어와 있는 ${PW_NAME[kind]} 기기는 바로 튕기고, 새 비밀번호로만 다시 들어올 수 있습니다.\n`}(이 기기는 그대로)`
  if (!confirm(q)) return
  const t = token()
  if (!t) { msg.value = '이 기기에 메인 권한이 없습니다'; return }
  busy.value = true
  beginPasswordChange()
  const r = await api.mainSetPassword(props.code, t, kind, v)
  busy.value = false
  if (r.status !== 'ok') { endPasswordChange(); msg.value = r.error ?? (r.status === 'token_rejected' ? '이 기기에 메인 권한이 없습니다' : '바꾸지 못했습니다'); return }
  pwIn.value[kind] = ''
  setHostFlags(r)
  sendRecheck() // 옛 주소의 기기들이 바로 다시 확인 → 권한이 없어졌으면 튕김. 이 기기는 새 주소로 다시 연결
  msg.value = remove ? `${PW_NAME[kind]} 비밀번호를 없앴습니다.` : `${PW_NAME[kind]} 비밀번호를 정했습니다. 새 비밀번호를 알려 주세요.`
}

/** 채널 삭제 = 메인 기기 + 로그인(만든 계정) */
async function remove() {
  if (!(await requireLogin('채널을 삭제하려면 이 채널을 만든 계정으로 로그인하세요.'))) return
  if (!confirm(`채널 "${props.title}" (${props.code}) 을(를) 삭제할까요?\n\n폰 리모컨·서브·보기 연결이 모두 끊기고 되돌릴 수 없습니다.\n이 PC 의 송출 창은 마지막 화면을 유지한 채 계속 송출됩니다.`)) return
  const t = token()
  const st = t ? await api.mainDeleteChannel(props.code, t) : 'token_rejected'
  if (st !== 'ok') { msg.value = api.mainError(st); return }
  forgetChannelLocal(props.code)
  router.push('/')
}

/** 서브 → 메인(메인 기기를 잃었을 때). 로그인 + 이 기기의 서브 권한. 예전 메인은 권한을 잃는다 */
async function claim() {
  if (!(await requireLogin('이 기기를 메인으로 바꾸려면 이 채널을 만든 계정으로 로그인하세요.'))) return
  if (!confirm('이 기기를 이 채널의 메인으로 바꿀까요?\n\n지금 메인인 기기는 메인 권한을 잃습니다(그 PC 의 송출 창은 마지막 화면 유지).\n메인 기기를 잃어버렸거나 바꿀 때만 쓰세요.')) return
  const t = token()
  const st = t ? await api.claimMain(props.code, t) : 'token_rejected'
  if (st !== 'ok') { msg.value = api.mainError(st); return }
  becameMain()
  msg.value = '이 기기가 메인이 됐습니다. 이제 비밀번호 관리와 채널 삭제를 할 수 있습니다.'
}
</script>

<template>
  <div class="pop m-full" @click.stop>
    <header>
      <h3>{{ title }}</h3>
      <button class="x" @click="emit('close')">✕</button>
    </header>

    <OnAirStrip class="strip" />
    <div class="code">{{ code }}</div>
    <div class="qr-tabs" role="tablist" aria-label="QR 종류">
      <button role="tab" :aria-selected="qrKind === 'view'" :class="{ on: qrKind === 'view' }" @click="qrKind = 'view'">보기</button>
      <button role="tab" :aria-selected="qrKind === 'control'" :class="{ on: qrKind === 'control' }" @click="qrKind = 'control'">제어</button>
    </div>
    <img v-if="qr" :src="qr" :alt="qrKind === 'view' ? '보기 QR' : '제어 QR'" class="qr" />
    <p class="muted center">{{ qrKind === 'view' ? '보기 QR — 찍으면 가사를 봅니다(보기 비밀번호가 있으면 입력).' : '제어 QR — 찍으면 비밀번호를 입력하고 조작합니다(리모컨 비밀번호 = 넘기기·BLANK·FREEZE, 서브 비밀번호 = 전체).' }}</p>

    <div class="url">
      <input :value="viewUrl" readonly @focus="($event.target as HTMLInputElement).select()" />
      <button @click="copy('view', viewUrl)">{{ copied === 'view' ? '복사됨' : '보기 링크' }}</button>
    </div>
    <div class="url">
      <input :value="controlUrl" readonly @focus="($event.target as HTMLInputElement).select()" />
      <button @click="copy('control', controlUrl)">{{ copied === 'control' ? '복사됨' : '제어 링크' }}</button>
    </div>
    <p class="muted"><b>다른 기기에서 빔(프로젝터)으로 띄우기</b>: 빔에 연결된 PC 에서 <b>보기 링크</b>를 열면 넓은 화면에선 송출 화면이 그대로 나옵니다(클릭하면 전체화면). 인터넷을 거치므로 끊기면 멈춥니다 — 이 기기가 빔에 연결돼 있다면 <b>송출 창 열기</b>가 더 안전합니다.</p>
    <p class="st" :class="hostRevoked || hostDeleted ? 'error' : hostLink">{{ linkText }}</p>
    <p v-if="isLocal" class="warn">지금 주소가 localhost 라서 폰에서는 열리지 않습니다. 배포된 주소(Vercel)에서 여세요.</p>

    <template v-if="isMain">
      <button class="ghost manage-toggle" @click="showManage = !showManage">{{ showManage ? '▾' : '▸' }} 🔑 비밀번호 관리 · 채널 삭제</button>
      <template v-if="showManage">
        <p class="muted">메인(이 기기)만 할 수 있습니다. 바꾸면 그 비밀번호로 들어와 있던 기기는 바로 튕깁니다.</p>
        <div class="box pw-control">
          <b>리모컨 비밀번호 <span class="st-on">설정됨</span></b>
          <small>넘기기·BLANK·FREEZE. 담당자가 바뀌었거나 폰을 잃어버렸으면 바꾸세요.</small>
          <input v-model="pwIn.control" type="password" placeholder="새 리모컨 비밀번호 (4자 이상)" autocomplete="new-password" />
          <button :disabled="busy || pwIn.control.length < 4" @click="setPw('control')">바꾸기</button>
        </div>
        <div class="box pw-sub">
          <b>서브 비밀번호 <span :class="hostHasSub ? 'st-on' : 'st-off'">{{ hostHasSub ? '설정됨' : '없음 — 아무도 서브로 못 들어옴' }}</span></b>
          <small>비밀번호 관리·삭제 빼고 전체 조작. 이 기기를 잃어버렸을 때 되찾는 데도 필요합니다.</small>
          <input v-model="pwIn.sub" type="password" :placeholder="hostHasSub ? '새 서브 비밀번호 (4자 이상)' : '서브 비밀번호 만들기 (4자 이상)'" autocomplete="new-password" />
          <div class="row2">
            <button :disabled="busy || pwIn.sub.length < 4" @click="setPw('sub')">{{ hostHasSub ? '바꾸기' : '만들기' }}</button>
            <button v-if="hostHasSub" :disabled="busy" @click="setPw('sub', true)">없애기</button>
          </div>
        </div>
        <div class="box pw-view">
          <b>보기 비밀번호 <span :class="hostHasView ? 'st-on' : 'st-off'">{{ hostHasView ? '설정됨' : '없음 — 번호만으로 누구나' }}</span></b>
          <small>바꾸면 보기 기기는 새 비밀번호를 입력해야 합니다.</small>
          <input v-model="pwIn.view" type="password" :placeholder="hostHasView ? '새 보기 비밀번호 (4자 이상)' : '보기 비밀번호 만들기 (4자 이상)'" autocomplete="new-password" />
          <div class="row2">
            <button :disabled="busy || pwIn.view.length < 4" @click="setPw('view')">{{ hostHasView ? '바꾸기' : '만들기' }}</button>
            <button v-if="hostHasView" :disabled="busy" @click="setPw('view', true)">없애기</button>
          </div>
        </div>
        <button class="danger del" @click="remove">채널 삭제</button>
        <small class="muted">삭제는 이 기기(메인)에서 로그인해야 합니다.</small>
      </template>
    </template>
    <div v-else class="box claim">
      <b>서브로 조작 중</b>
      <small>비밀번호 관리와 채널 삭제는 메인 기기에서만 합니다. 메인 기기를 잃어버렸거나 바꿀 때는 이 기기를 메인으로 바꿀 수 있습니다(이 채널을 만든 계정으로 로그인).</small>
      <button @click="claim">이 기기를 메인으로</button>
    </div>
    <p v-if="msg" class="warn">{{ msg }}</p>
  </div>
</template>

<style scoped>
.pop {
  position: fixed; right: 12px; top: 52px; z-index: 30; width: 320px; max-height: calc(100dvh - 64px); overflow-y: auto; padding: 14px;
  background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.5);
  display: grid; gap: 10px;
}
header { display: flex; align-items: center; }
h3 { margin: 0; font-size: 14px; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.x { border: none; background: none; padding: 2px 6px; box-shadow: none; margin: 0; }
.muted { margin: 0; color: var(--muted); font-size: 12px; }
.center { text-align: center; }
.code { text-align: center; font: 700 28px/1 ui-monospace, monospace; letter-spacing: 4px; }
.qr { justify-self: center; border-radius: 6px; background: #fff; }
.url { display: flex; gap: 6px; }
.url input { flex: 1; min-width: 0; font-size: 12px; }
.st { margin: 0; font-size: 12px; color: var(--muted); }
.st.live { color: var(--pvw); }
.st.error { color: var(--warn); }
.warn { margin: 0; font-size: 12px; color: var(--warn); }
.ghost { text-align: left; background: none; border: none; padding: 2px 0; color: var(--muted); font-size: 12px; box-shadow: none; margin: 0; }
.box { display: grid; gap: 6px; padding: 10px; border: 1px solid var(--line); border-radius: 8px; }
.box b { font-size: 13px; }
.box small { color: var(--muted); font-size: 11px; }
.row2 { display: flex; gap: 6px; }
.row2 button { flex: 1; }
.st-on, .st-off { font-weight: 400; font-size: 11px; margin-left: 4px; }
.st-on { color: var(--pvw); }
.st-off { color: var(--muted); }
.box button { font-size: 14px; }

/* 폰: 전체 화면(비밀번호 바꾸기 입력칸이 있으므로 — 아래 시트는 화면 키패드에 가림), 내용은 위에서부터 */
@media (max-width: 768px) {
  .pop { --m-pad-top: 12px; --m-pad-bottom: 14px; align-content: start; z-index: 45; }
  .strip { margin: 0 -14px; }
}
.qr-tabs { display: flex; gap: 4px; justify-self: center; }
.qr-tabs button { min-width: 96px; font-size: 14px; }
/* 세그먼트 규칙: 고른 쪽은 제자리 + 안쪽 그림자(src/style.css 설명) */
.qr-tabs button.on { background: var(--accent); border-color: var(--accent); color: #fff; box-shadow: inset 0 2px 4px rgba(0, 0, 0, .35); }
</style>
