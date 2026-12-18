<script setup lang="ts">
/**
 * 영상 장 그리기(SlideRender 가 부름, 규칙 shared/video.ts · src/media/video.ts).
 *  - 송출되면 첫 화면에서 멈춰 있고, 컨트롤러 [▶ 재생]을 눌러야 재생(사용자 결정 2026-12-14).
 *  - live = 송출 중인 화면(출력 창·컨트롤러 송출 모니터)만 재생 명령을 따른다. 미리보기·카드 등은 첫 화면만.
 *  - 출력 창(isOutputWindow)은 소리를 내는 '진짜' 재생 + 상태 보고. 컨트롤러 모니터는 소리 없이 따라 함(출력 창 상태로 보정).
 *  - 브라우저가 소리 재생을 막으면(출력 창을 한 번도 안 누름) 소리 없이 재생하고 알린다 → 출력 창을 누르면 소리 켬.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { videos, videoCmd, videoStatus, isOutputWindow, outputLink, outputGesture } from '@/media/video'
import { onStage } from '@/lib/stage'
import { useLive } from '@/live/liveStore'

const props = defineProps<{ id: string; live?: boolean }>()
const el = ref<HTMLVideoElement>()
const entry = computed(() => videos.get(props.id) ?? null)
const master = computed(() => !!props.live && isOutputWindow.value)
const blocked = ref(false)

function report() {
  const v = el.value
  if (!master.value || !v) return
  outputLink.report?.({ id: props.id, playing: !v.paused && !v.ended, t: v.currentTime, dur: Number.isFinite(v.duration) ? v.duration : 0, ended: v.ended, blocked: blocked.value })
}

async function play() {
  const v = el.value
  if (!v) return
  if (!master.value) { v.muted = true; v.play().catch(() => {}); return }
  v.muted = false
  try {
    await v.play()
    blocked.value = false
  } catch (e) {
    // 소리 있는 재생이 막힘(이 창을 한 번도 안 누름) → 소리 없이라도 화면은 재생
    if ((e as Error)?.name === 'NotAllowedError') {
      blocked.value = true
      v.muted = true
      await v.play().catch(() => {})
    }
  }
  report()
}

// 재생 명령: 송출 중인 화면만. 마운트 전에 온 명령(같은 장에서 이미 누른 것)은 무시 — 새로 송출되면 첫 화면에서 멈춤
let seenN = videoCmd.value?.n ?? 0
watch(videoCmd, (c) => {
  if (!c || c.n === seenN) return
  seenN = c.n
  const v = el.value
  if (!props.live || c.id !== props.id || !v) return
  if (c.cmd === 'play') void play()
  else if (c.cmd === 'pause') { v.pause(); report() }
  else { v.pause(); v.currentTime = 0; report() } // 처음부터 = 첫 화면에서 멈춤(갑자기 소리 나지 않게)
})

// 출력 창을 누르면(사용자 입력) 막혔던 소리를 켠다
watch(outputGesture, () => {
  const v = el.value
  if (master.value && v && blocked.value) { v.muted = false; blocked.value = false; report() }
})

// 컨트롤러 모니터: 출력 창 상태를 따라 함(소리 없음). 출력 창이 없으면 명령만 따름
watch(videoStatus, (s) => {
  const v = el.value
  if (master.value || !props.live || !v || !s || s.id !== props.id) return
  if (s.playing && v.paused) v.play().catch(() => {})
  if (!s.playing && !v.paused) v.pause()
  if (Math.abs(v.currentTime - s.t) > (s.playing ? 0.8 : 0.05)) v.currentTime = s.t
})

// 출력 창: 파일이 없으면 컨트롤러에 다시 달라고(2초마다, 올 때까지)
let needTimer: number | undefined
function askFile() { if (master.value && !entry.value) outputLink.need?.(props.id) }
let tick: number | undefined
onMounted(() => {
  askFile()
  needTimer = window.setInterval(askFile, 2000)
  // 재생 중 0.5초, 멈춤 2초마다 보고(멈춰 있어도 '송출 창에 파일 있음'이 인터넷 송출의 다른 기기에 계속 전달되게)
  let idle = 0
  tick = window.setInterval(() => { const v = el.value; if (v && (!v.paused || ++idle % 4 === 0)) report() }, 500)
})
onBeforeUnmount(() => {
  clearInterval(needTimer); clearInterval(tick)
  if (master.value) outputLink.report?.({ id: props.id, playing: false, t: 0, dur: 0, ended: false, blocked: false })
})
/** 영상 파일을 가질 수 있는 기기(송출 PC 컨트롤러)인지 — 리모컨·보기 기기는 파일이 없는 게 정상(넣은 PC 에서만 재생) */
const liveCtx = useLive()
const hostHere = computed(() => liveCtx.role.value === 'host' && liveCtx.channelCode.value !== null)
</script>

<template>
  <div class="vs">
    <video
      v-if="entry"
      ref="el"
      :src="entry.url"
      preload="auto"
      playsinline
      :muted="!master"
      @loadeddata="report"
      @pause="report"
      @play="report"
      @ended="report"
      @seeked="report"
    />
    <p v-else-if="!onStage && hostHere" class="missing">🎬 이 PC 에 영상 파일 없음<small>영상은 넣은 PC 에서만 재생되고 새로고침하면 사라집니다 — 선곡에서 빼고 다시 넣으세요</small></p>
    <p v-else-if="!onStage" class="missing away">🎬 영상<small>방송실 PC 에서 재생</small></p>
  </div>
</template>

<style scoped>
.vs { position: absolute; inset: 0; background: #000; display: grid; place-items: center; }
video { width: 100%; height: 100%; object-fit: contain; background: #000; }
.missing { margin: 0; display: grid; gap: 4px; text-align: center; color: #888; font: 600 6cqh system-ui, sans-serif; }
.missing small { font-size: 3.4cqh; font-weight: 400; }
.missing.away { color: #aaa; }
</style>
