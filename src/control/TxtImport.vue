<script setup lang="ts">
/**
 * [📄 txt 가져오기] — PC 의 txt 가사 파일들을 골라 선곡 맨 뒤에(파일 이름 순서). 곡 목록엔 저장하지 않는다
 * (곡 제목 줄 [곡 목록에 저장]으로 나중에). 규칙은 shared/txtImport.ts. 호스트 전용, 인터넷 불필요.
 */
import { ref } from 'vue'
import { useLive } from '@/live/liveStore'
import { parseTxtFiles, FILE_SONG_PREFIX } from '@shared/txtImport'
import { uid } from '@/lib/uid'

withDefaults(defineProps<{ label?: string }>(), { label: '📄 txt' })
const live = useLive()
const input = ref<HTMLInputElement>()
const busy = ref(false)
const notice = ref<{ text: string; warn: boolean } | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
function say(text: string, warn = false) {
  notice.value = { text, warn }
  clearTimeout(timer)
  timer = setTimeout(() => (notice.value = null), warn ? 9000 : 5000)
}

async function onPick() {
  const files = [...(input.value?.files ?? [])]
  if (input.value) input.value.value = '' // 같은 파일을 다시 골라도 change 가 오게
  if (!files.length) return
  busy.value = true
  try {
    const read = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
    const r = parseTxtFiles(read)
    const first = live.state.setlist.length + 1
    live.setlist.addMany(r.songs.map((s) => ({ id: FILE_SONG_PREFIX + uid(), title: s.title, slides: s.slides })))
    const parts: string[] = []
    if (r.songs.length) parts.push(r.songs.length === 1 ? `선곡 ${first}번째로 추가` : `선곡 ${first}~${first + r.songs.length - 1}번째로 ${r.songs.length}곡 추가`)
    if (r.empty.length) parts.push(`가사 없음 ${r.empty.length}개(${r.empty.join(', ')})`)
    if (r.skipped.length) parts.push(`txt 아님 ${r.skipped.length}개 건너뜀`)
    say(parts.join(' · ') + (r.songs.length ? ' — 곡 목록엔 저장 안 됨' : ''), !r.songs.length || !!r.empty.length || !!r.skipped.length)
  } catch (e) {
    say(`파일을 읽지 못했습니다: ${e instanceof Error ? e.message : e}`, true)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <button class="ti-open" :aria-label="label" title="PC 의 txt 가사 파일(여러 개)을 선곡에 추가 — 빈 줄 = 장 나누기, 곡 이름 = 파일 이름, 파일 이름 순서" :disabled="busy" @click="input?.click()">{{ label.split(' ')[0] }}<span class="ti-word">{{ ' ' + label.split(' ').slice(1).join(' ') }}</span></button>
  <input ref="input" class="ti-file" type="file" multiple accept=".txt,text/plain" @change="onPick" />
  <Teleport to="body">
    <p v-if="notice" class="ti-notice" :class="{ warn: notice.warn }" role="status">{{ notice.text }}</p>
  </Teleport>
</template>

<style scoped>
.ti-file { display: none; }
.ti-notice {
  position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 61; margin: 0; max-width: calc(100vw - 32px);
  padding: 8px 14px; border-radius: 8px; background: #1d2a22; border: 1px solid var(--live); color: #c9f5d9; font-size: 13px;
}
.ti-notice.warn { background: #2e2614; border-color: var(--warn); color: #ffe7a8; }
@media (max-width: 768px) { .ti-notice { bottom: 80px; } }
</style>
