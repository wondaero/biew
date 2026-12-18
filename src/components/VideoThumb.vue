<script setup lang="ts">
/** 슬라이드 카드의 영상 장 — 첫 화면 + 이름(소리 없음, 재생 안 함). 파일이 메모리에 없으면 "영상 없음" */
import { computed } from 'vue'
import { videos } from '@/media/video'
import { useLive } from '@/live/liveStore'

const props = defineProps<{ id: string }>()
const entry = computed(() => videos.get(props.id) ?? null)
/** 리모컨(파일이 없는 게 정상)은 경고 대신 그냥 '영상' */
const live = useLive()
const away = computed(() => live.role.value !== 'host')
</script>

<template>
  <span class="vt" :class="{ missing: !entry && !away }">
    <!-- #t=0.1: 첫 화면을 그리게(메타데이터만 읽으면 빈 화면) -->
    <video v-if="entry" :src="`${entry.url}#t=0.1`" muted preload="metadata" playsinline tabindex="-1" />
    <span class="tag">🎬 {{ entry || away ? '영상' : '영상 없음' }}</span>
  </span>
</template>

<style scoped>
.vt { position: absolute; inset: 0; display: grid; place-items: center; background: #000; }
video { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.tag { position: absolute; left: 4px; bottom: 4px; padding: 1px 6px; border-radius: 4px; font-size: 11px; background: rgba(0, 0, 0, .7); color: #ddd; }
.missing .tag { position: static; color: var(--warn); background: none; font-size: 12px; }
</style>
