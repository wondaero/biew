<script setup lang="ts">
/**
 * [🎬 영상] — 로컬 송출(2026-12-14) + 인터넷 송출의 빔 쏘는 PC(2026-12-18 — 송출 창이 연결된 메인·서브만: needOutput 이면 먼저 송출 창을 열라고 안내). 영상 파일을 골라 선곡 맨 뒤에(파일마다 한 항목, 이름 순서).
 * **저장하지 않는다**: 이 창 메모리에만 두고 같은 PC 송출 창에 파일을 넘김 — 새로고침하면 사라짐(일회성).
 */
import { ref } from 'vue'
import { useLive, shareVideo } from '@/live/liveStore'
import { probeVideo, putVideo, VideoImportError } from '@/media/video'
import { videoSlide, VIDEO_SONG_ID } from '@shared/video'
import { naturalCompare } from '@shared/media'
import { uid } from '@/lib/uid'

const props = withDefaults(defineProps<{ label?: string; needOutput?: boolean }>(), { label: '🎬 영상', needOutput: false })
const live = useLive()
const input = ref<HTMLInputElement>()
const busy = ref(false)
const notice = ref<{ text: string; warn: boolean } | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
function say(text: string, warn = false) {
  notice.value = { text, warn }
  clearTimeout(timer)
  timer = setTimeout(() => (notice.value = null), warn ? 10000 : 5000)
}

function open() {
  if (props.needOutput) { say('영상은 빔에 연결된 PC 에서만 넣을 수 있습니다 — 먼저 [송출 창 열기]로 이 PC 의 송출 창을 여세요', true); return }
  input.value?.click()
}

async function onPick() {
  const files = [...(input.value?.files ?? [])].sort((a, b) => naturalCompare(a.name, b.name))
  if (input.value) input.value.value = ''
  if (!files.length) return
  busy.value = true
  const add: { id: string; title: string; slides: string[] }[] = []
  const bad: string[] = []
  try {
    for (const f of files) {
      try {
        await probeVideo(f)
        const id = uid()
        putVideo(id, f, f.name)
        shareVideo(id) // 송출 창이 열려 있으면 미리 받아 둠(나중에 열리면 송출 창이 달라고 함)
        add.push({ id: VIDEO_SONG_ID, title: f.name.replace(/\.[^.]+$/, ''), slides: [videoSlide(id)] })
      } catch (e) {
        bad.push(e instanceof VideoImportError ? e.message : `"${f.name}": ${e instanceof Error ? e.message : e}`)
      }
    }
    if (add.length) live.setlist.addMany(add)
    const first = live.state.setlist.length - add.length + 1
    const ok = add.length ? `선곡 ${first}${add.length > 1 ? `~${first + add.length - 1}` : ''}번째로 영상 ${add.length}개 추가 — 이번만(새로고침하면 사라짐)` : ''
    say([ok, ...bad].filter(Boolean).join(' · '), bad.length > 0)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <button class="vi-open" title="영상 파일을 선곡에 추가 — 이 PC 송출 창에서만 재생, 저장·업로드 안 함(새로고침하면 사라짐). 송출 후 [▶ 재생](인터넷 송출은 리모컨에서도)" :aria-label="label" :disabled="busy" @click="open">{{ label.split(' ')[0] }}<span class="vi-word">{{ ' ' + (busy ? '확인 중…' : label.split(' ').slice(1).join(' ')) }}</span></button>
  <input ref="input" class="vi-file" type="file" multiple accept="video/*,.mp4,.webm,.mov,.m4v" @change="onPick" />
  <Teleport to="body">
    <p v-if="notice" class="vi-notice" :class="{ warn: notice.warn }" role="status">{{ notice.text }}</p>
  </Teleport>
</template>

<style scoped>
.vi-file { display: none; }
.vi-notice {
  position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 61; margin: 0; max-width: calc(100vw - 32px);
  padding: 8px 14px; border-radius: 8px; background: #1d2a22; border: 1px solid var(--live); color: #c9f5d9; font-size: 13px;
}
.vi-notice.warn { background: #2e2614; border-color: var(--warn); color: #ffe7a8; }
@media (max-width: 768px) { .vi-notice { bottom: 80px; } }
</style>
