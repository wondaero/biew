<script setup lang="ts">
/**
 * 슬라이드 카드의 영상 장 — 이 기기에 파일이 있으면 첫 화면, 없으면 "🎬 영상"(리모컨·다른 PC 는 그게 정상).
 * 재생 상태(이 PC 송출 창 또는 인터넷 송출에서 파일 가진 PC 가 알린 것)가 있으면 "▶ 재생 중 0:42 / 3:10" · "⏸ 일시정지 …".
 */
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { videos, videoStatus } from '@/media/video'
import { useLive } from '@/live/liveStore'
import { fmtTime } from '@shared/video'
import { LOCAL_CODE } from '@/live/persistence'

const props = defineProps<{ id: string }>()
const entry = computed(() => videos.get(props.id) ?? null)
/** 리모컨(파일이 없는 게 정상)은 경고 대신 그냥 '영상' */
const live = useLive()
const away = computed(() => live.role.value !== 'host' || (live.channelCode.value !== LOCAL_CODE && !entry.value))
const now = ref(Date.now())
let t: number | undefined
onMounted(() => { t = window.setInterval(() => (now.value = Date.now()), 1000) })
onBeforeUnmount(() => clearInterval(t))
/** 이 영상의 재생 상태(5초 넘게 소식이 없으면 표시 안 함 — 장을 옮기면 송출 창이 '멈춤'을 알림) */
const st = computed(() => {
  const s = videoStatus.value
  return s && s.id === props.id && now.value - s.at < 5000 && (s.playing || s.t > 0) ? s : null
})
</script>

<template>
  <span class="vt" :class="{ missing: !entry && !away }">
    <!-- #t=0.1: 첫 화면을 그리게(메타데이터만 읽으면 빈 화면) -->
    <video v-if="entry" :src="`${entry.url}#t=0.1`" muted preload="metadata" playsinline tabindex="-1" />
    <span v-if="st" class="tag play" :class="{ on: st.playing }">{{ st.playing ? '▶ 재생 중' : '⏸ 일시정지' }} {{ fmtTime(st.t) }} / {{ fmtTime(st.dur) }}</span>
    <span v-else class="tag">🎬 {{ entry ? '영상' : away ? '영상 파일' : '영상 없음' }}</span>
  </span>
</template>

<style scoped>
.vt { position: absolute; inset: 0; display: grid; place-items: center; background: #000; }
video { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.tag { position: absolute; left: 4px; bottom: 4px; padding: 1px 6px; border-radius: 4px; font-size: 11px; background: rgba(0, 0, 0, .7); color: #ddd; font-variant-numeric: tabular-nums; }
.tag.play.on { color: #7ee2a0; }
.missing .tag { position: static; color: var(--warn); background: none; font-size: 12px; }
</style>
