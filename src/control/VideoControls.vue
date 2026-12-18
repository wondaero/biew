<script setup lang="ts">
/**
 * 송출 중인 장이 영상이면 송출 모니터 아래에 재생 조작(src/media/video.ts · shared/video.ts).
 * 송출해도 첫 화면에서 멈춰 있고 [▶ 재생]을 눌러야 나간다(사용자 결정). 소리는 출력 창(송출 창)에서.
 * 인터넷 송출(2026-12-18): 파일이 없는 기기(리모컨·다른 PC)도 조작 — 신호를 파일 가진 PC 로(sendVideoRemote), 상태는 그 PC 가 알려 줌.
 */
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { useLive, videoCommand } from '@/live/liveStore'
import { onAir } from '@/live/nav'
import { isVideoSlide, videoIdOf, fmtTime } from '@shared/video'
import { videos, videoStatus, type VideoCmd } from '@/media/video'
import { sendVideoRemote } from '@/channel/sync'
import { LOCAL_CODE } from '@/live/persistence'

const live = useLive()
const now = ref(Date.now())
let t: number | undefined
onMounted(() => { t = window.setInterval(() => (now.value = Date.now()), 500) })
onBeforeUnmount(() => clearInterval(t))

const air = computed(() => onAir(live.state))
const id = computed(() => (isVideoSlide(air.value.text) ? videoIdOf(air.value.text) : null))
const entry = computed(() => (id.value ? videos.get(id.value) ?? null : null))
const outputOn = computed(() => live.outputSeenAt.value > 0 && now.value - live.outputSeenAt.value < 5000)
/** 송출 창(이 PC 또는 파일 가진 PC)이 보낸 이 영상 상태 — 멈춤에도 2초마다 오므로 5초 넘게 안 오면 없는 것으로 */
const st = computed(() => {
  const s = videoStatus.value
  return s && s.id === id.value && now.value - s.at < 5000 ? s : null
})
const playing = computed(() => !!st.value?.playing)
/** 인터넷 송출에서 이 기기에 파일이 없음 → 신호로 조작(로컬 송출은 이 PC 뿐이라 해당 없음) */
const remoteMode = computed(() => !entry.value && live.channelCode.value !== LOCAL_CODE)
function send(c: VideoCmd) {
  if (!id.value) return
  if (entry.value) videoCommand(id.value, c)
  else sendVideoRemote(id.value, c)
}
</script>

<template>
  <div v-if="id" class="vc" :class="{ warn: !entry && !remoteMode }">
    <template v-if="entry || remoteMode">
      <button class="primary play" :disabled="air.blank || (remoteMode && !st)" :title="playing ? '일시정지' : '재생 — 송출 창에서 소리와 함께 나감'" @click="send(playing ? 'pause' : 'play')">
        {{ playing ? '⏸ 일시정지' : st?.ended ? '▶ 다시 재생' : '▶ 재생' }}
      </button>
      <button class="restart" :disabled="air.blank || (remoteMode && !st)" title="처음 화면으로(멈춤)" @click="send('restart')">⏮ 처음부터</button>
      <span class="time">{{ st ? `${fmtTime(st.t)} / ${fmtTime(st.dur)}` : '' }}</span>
      <p v-if="air.blank" class="note">BLANK 중 — 풀면 영상이 처음 화면에서 멈춰 있습니다</p>
      <template v-else-if="entry">
        <p v-if="!outputOn" class="note">송출 창이 없습니다 — 영상은 송출 창에서 소리와 함께 재생됩니다</p>
        <p v-else-if="st?.blocked" class="note bad">⚠ 브라우저가 소리를 막아 소리 없이 재생 중 — 송출 창을 한 번 클릭하세요</p>
      </template>
      <template v-else>
        <p v-if="!st" class="note bad">⚠ 영상 파일이 있는 송출 PC 가 연결돼 있지 않습니다 — 그 PC 의 송출 창과 인터넷을 확인하세요(PC 를 새로고침했으면 영상을 다시 넣어야 함)</p>
        <p v-else-if="st.blocked" class="note bad">⚠ 소리가 막혀 소리 없이 재생 중 — 영상 PC 의 송출 창을 한 번 클릭해야 합니다</p>
        <p v-else class="note">영상은 넣은 PC 의 송출 창에서 재생됩니다{{ live.role.value === 'host' ? ' — 이 PC 빔은 검은 화면' : '' }}</p>
      </template>
    </template>
    <p v-else class="note bad">🎬 이 PC 에 영상 파일이 없습니다 — 새로고침하면 사라집니다(선곡에서 빼고 다시 넣으세요)</p>
  </div>
</template>

<style scoped>
.vc { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; }
.vc button { font-size: 14px; padding: 6px 12px; }
.play { min-width: 110px; }
.time { font-variant-numeric: tabular-nums; color: var(--muted); font-size: 13px; margin-left: auto; }
.note { flex-basis: 100%; margin: 0; font-size: 12px; color: var(--muted); }
.note.bad { color: var(--warn); }
</style>
