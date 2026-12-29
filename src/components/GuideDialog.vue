<script setup lang="ts">
/**
 * 사용 안내(2026-11-29 사용자 요청 — 기능·상황이 많아져 처음 보는 사람이 헷갈림). App.vue 에 하나, src/lib/guide.ts 가 연다.
 * 기능 목록이 아니라 "이럴 땐 이렇게" 순서: 어떤 송출 → 역할 → 예배 전 → 예배 중 → 곡 관리 → 단축키(PC).
 * 그림은 넣지 않는다(화면이 바뀔 때마다 다시 찍어야 함) — 버튼은 앱과 같은 모양의 글자 표시(.k)로.
 * PC = 가운데 창, 폰 = 전체 화면(읽을 글이 길어서). Esc·뒤로가기·✕·바깥 = 닫기(다음에 또 뜸), [다시 보지 않기] = 자동으로 안 뜸.
 * 내용을 크게 바꾸면 guide.ts 의 GUIDE_VERSION 을 올릴 것.
 */
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { closeGuide, guideHidden, setGuideHidden } from '@/lib/guide'
import { useBackClose } from '@/lib/backClose'
import { usePauseHotkeys } from '@/control/usePauseHotkeys'
import { isMobileOS } from '@/lib/device'

const mobile = isMobileOS()
const STEPS = [
  { id: 'mode', title: '무엇으로 송출하나요?' },
  { id: 'roles', title: '인터넷 송출 채널 — [보기]·[제어]' },
  { id: 'cases', title: '채널, 이럴 땐 이렇게' },
  { id: 'prep', title: '예배 전 준비' },
  { id: 'live', title: '예배 중' },
  { id: 'songs', title: '곡 관리 · 새 버전' },
  ...(mobile ? [] : [{ id: 'keys', title: '단축키 (PC)' }]),
] as const
type StepId = (typeof STEPS)[number]['id']

const step = ref(0)
const curStep = computed(() => STEPS[step.value] ?? STEPS[0])
const cur = computed<StepId>(() => curStep.value.id)
const last = computed(() => step.value === STEPS.length - 1)
const hidden = ref(guideHidden())

function next() { if (last.value) closeGuide(); else step.value++ }
function prev() { if (step.value > 0) step.value-- }
function hideForever() { setGuideHidden(true); hidden.value = true; closeGuide() }
function showAgain() { setGuideHidden(false); hidden.value = false }

useBackClose(() => true, closeGuide)
usePauseHotkeys() // 컨트롤러에서 열었을 때 ←/→ 가 송출을 넘기지 않게
// 캡처 단계 — 아래 팝업·화면의 키 처리보다 먼저. 입력칸이 없으므로 ←/→ 는 안내 넘기기
const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape') closeGuide()
  else if (e.key === 'ArrowRight') next()
  else if (e.key === 'ArrowLeft') prev()
  else return
  e.preventDefault(); e.stopPropagation()
}
onMounted(() => window.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <div class="guide-backdrop" @mousedown.self="closeGuide">
    <div class="guide-dlg m-full" role="dialog" aria-modal="true" aria-label="사용 안내">
      <header>
        <div class="head-row">
          <h2>사용 안내</h2>
          <button class="x" title="닫기 (Esc)" @click="closeGuide">✕</button>
        </div>
        <nav class="dots" aria-label="안내 단계">
          <button v-for="(s, i) in STEPS" :key="s.id" :class="{ on: i === step }" :title="s.title" :aria-label="`${i + 1}. ${s.title}`" @click="step = i" />
          <span class="count">{{ step + 1 }} / {{ STEPS.length }}</span>
        </nav>
      </header>

      <section class="body" :data-step="cur">
        <h3>{{ curStep.title }}</h3>

        <template v-if="cur === 'mode'">
          <div class="card">
            <h4>PC 한 대 + 빔 → <span class="k primary">▶ 로컬 송출 열기</span></h4>
            <p>예배의 기본입니다. <b>인터넷·로그인 없이</b> 이 PC 에서 바로 송출합니다. 인터넷이 끊겨도 멈추지 않습니다.</p>
            <p v-if="mobile" class="note">로컬 송출은 PC 에서만 엽니다(폰·태블릿에선 송출 창을 띄울 수 없음).</p>
          </div>
          <div class="card">
            <h4>폰 리모컨 · 다른 기기에서 가사 보기 → <span class="k">＋ 새 채널</span></h4>
            <p>인터넷 송출 채널을 만들면 <b>6자리 번호</b>가 생깁니다. 다른 기기는 그 번호(또는 QR)로 들어옵니다. 채널 만들기는 로그인이 필요합니다.</p>
            <p class="note">채널을 만든 기기가 <b>메인</b>입니다. 로컬 송출 중에도 컨트롤러 위쪽 <span class="k">🌐 인터넷 송출로 전환</span>으로 지금 화면 그대로 옮길 수 있습니다.</p>
          </div>
        </template>

        <template v-else-if="cur === 'roles'">
          <p>채널 카드의 버튼은 두 개입니다: <span class="k">보기</span> <span class="k">제어</span>. <b>[제어]는 넣은 비밀번호가 역할을 정합니다.</b></p>
          <table class="roles">
            <tr><th>메인</th><td>채널을 <b>만든 기기</b>(비밀번호 없이 [제어]). 전부 + <b>🔑 비밀번호 관리</b> + <b>채널 삭제</b>(로그인도 필요). 이 PC 의 송출 창은 <b>인터넷이 끊겨도 계속</b> 나갑니다.</td></tr>
            <tr><th>서브</th><td>[제어] + <b>서브 비밀번호</b>. 비밀번호 관리·삭제 빼고 전부(선곡·곡 편집·출력 설정). 서브 비밀번호가 없는 채널은 아무도 서브로 못 들어옵니다.</td></tr>
            <tr><th>리모컨</th><td>[제어] + <b>리모컨 비밀번호</b>. <span class="k">◀</span> <span class="k">▶</span> <span class="k blank">BLANK</span> <span class="k freeze">FREEZE</span> 만.</td></tr>
            <tr><th>보기</th><td>보기만(보기 비밀번호가 있으면 입력). 넓은 화면에서 열면 송출 화면처럼 크게 나옵니다.</td></tr>
          </table>
          <p class="note"><b>로그인은 조작 권한이 아닙니다.</b> 로그인해도 리모컨·서브는 비밀번호를 넣어야 합니다. 로그인은 곡 받기·올리기, 채널 만들기, (메인에서) 채널 삭제에 씁니다.</p>
          <p v-if="!mobile" class="note">PC 로 들어왔다면 메인·서브·리모컨 모두 <span class="k primary">송출 창 열기</span>로 빔에 쏠 수 있습니다. 메인·서브는 이 PC 에서 직접(끊겨도 계속), 리모컨은 인터넷을 거쳐서(끊기면 멈춤).</p>
        </template>
        <template v-else-if="cur === 'cases'">
          <div class="case">
            <h4>① 평소 예배</h4>
            <p>방송실 PC 에서 <span class="k">＋ 새 채널</span> → 이 PC 가 <b>메인</b>, 빔에 연결. 보조자 폰은 <span class="k">제어</span> + 리모컨 비밀번호로 넘기기, 성도 폰은 <span class="k">보기</span>.</p>
          </div>
          <div class="case">
            <h4>② 폰으로 채널을 만들었는데 빔은 방송실 PC</h4>
            <p>방송실 PC 에서 <span class="k">제어</span> + <b>서브 비밀번호</b> → 서브 → <span class="k primary">송출 창 열기</span>. 서브 PC 의 송출 창도 이 PC 에서 직접 나가 끊겨도 계속됩니다.</p>
          </div>
          <div class="case">
            <h4>③ 빔은 PC 가 쏘고, 곡 추가·편집은 폰으로</h4>
            <p>PC 는 켜 둔 채로 두고, 폰에서 <span class="k">제어</span> + <b>서브 비밀번호</b> → 서브. 곡 넣기·장 편집이 바로 PC 빔에도 반영됩니다. 폰에 곡이 없으면 곡 목록 <span class="k">⬇ 다운로드</span>(로그인 필요)로 먼저 받으세요.</p>
          </div>
          <div class="case">
            <h4>④ 빔(PC)이 여러 대일 때</h4>
            <p>각 PC 에서 같은 채널 <span class="k">제어</span> + 리모컨(또는 서브) 비밀번호 → <span class="k primary">송출 창 열기</span>. 모두 같은 화면이 나가고 어느 기기에서 넘겨도 함께 넘어갑니다. 인터넷이 끊기면 <b>메인·서브 PC 는 계속</b>, 리모컨 PC 는 마지막 장에서 멈춥니다 — 빔 PC 는 서브로 들어가는 게 안전합니다.</p>
          </div>
          <div class="case">
            <h4>⑤ 리모컨 담당자가 바뀌었거나 폰을 잃어버렸을 때</h4>
            <p>메인에서 <span class="k">📡 채널</span> → <b>🔑 비밀번호 관리</b> → 리모컨 비밀번호 바꾸기. 예전 비밀번호로 들어와 있던 기기는 <b>바로 튕깁니다.</b> 보기·서브 비밀번호도 같습니다.</p>
          </div>
          <div class="case">
            <h4>⑥ 채널을 만들 때 서브 비밀번호를 안 넣었을 때</h4>
            <p>그 채널은 서브로 못 들어옵니다. 필요해지면 메인에서 <b>🔑 비밀번호 관리</b> → 서브 비밀번호 <b>만들기</b>.</p>
          </div>
          <div class="case">
            <h4>⑦ 메인 PC 가 고장 났거나 바꿨을 때</h4>
            <p>새 PC 에서 <span class="k">제어</span> + 서브 비밀번호로 서브가 된 뒤 <span class="k">📡 채널</span> → <span class="k">이 기기를 메인으로</span>(로그인 필요). 예전 메인은 권한을 잃습니다. 서브 비밀번호가 없는 채널은 <b>관리자에게 요청</b>하거나 새 채널을 만드세요. 그래서 채널마다 서브 비밀번호를 만들어 두는 것을 권합니다.</p>
          </div>
          <div class="case">
            <h4>⑧ 인터넷이 끊겼다 다시 연결됐을 때</h4>
            <p>끊긴 동안 이 PC 와 다른 기기가 <b>둘 다</b> 바꿨으면 위에 다른 점이 뜹니다 → <span class="k">이 PC 상태로</span> 또는 <span class="k">서버 상태로</span>. 한쪽만 바꿨으면 묻지 않고 맞춥니다.</p>
          </div>
        </template>
        <template v-else-if="cur === 'prep'">
          <ol class="steps">
            <li><b>곡 받기</b> — <template v-if="mobile">곡 목록 <span class="k">⬇ 다운로드</span></template><template v-else>홈 <span class="k">⬇ 곡 다운로드</span></template>(로그인 필요 · 처음 한 번, 이후엔 바뀐 곡만).</li>
            <li><b>선곡</b> — 컨트롤러 <span class="k">🔍 곡 목록</span><template v-if="!mobile">(<kbd>/</kbd>)</template>에서 검색 → 곡을 누르면<template v-if="!mobile">(또는 <kbd>Enter</kbd>)</template> 선곡에 들어갑니다. 보기·수정은 오른쪽 <span class="k">✎ 수정</span>. 다 넣었으면 <span class="k">완료</span>.</li>
            <li v-if="!mobile"><b>송출 창</b> — <span class="k primary">송출 창 열기</span> → 빔 모니터에 뜬 창을 <b>한 번 클릭</b>하면 전체화면.</li>
            <li><b>모양</b> — 출력 설정(⚙)에서 글꼴·크기·여백을 고르고 <span class="k">적용</span>. 이름 붙여 보관해 두면 다음에 불러옵니다.</li>
            <li><b>PPT 자료</b> — <span class="k">🖼 PDF·그림 추가</span>. PowerPoint 는 "PDF 로 저장" 후 넣으세요.</li>
            <li><b>남겨 두기</b> — 선곡 머리 <span class="k">📜 기록</span> → <span class="k">저장</span>. 다음 예배에 불러와 고쳐 쓸 수 있습니다.</li>
          </ol>
          <p class="note">선곡에 처음 곡을 넣으면 <b>송출 대기</b>(빈 화면)입니다. 장을 누르거나 ▶ 로 시작합니다.</p>
        </template>

        <template v-else-if="cur === 'live'">
          <ul class="steps">
            <li><b>장 카드 누르기</b> = 바로 송출. 인도자가 후렴으로 돌아가도 그 장을 누르면 됩니다.</li>
            <li><span class="k">▶</span> <span class="k">◀</span> 다음·이전. 곡이 끝나면 <b>빈 화면 한 장</b>, 한 번 더 ▶ 하면 다음 곡.</li>
            <li><span class="k blank">BLANK</span> 자막을 잠깐 내림(다시 누르면 다시 나감).</li>
            <li><span class="k freeze">FREEZE</span> 송출 화면을 멈춰 둔 채 컨트롤러에서 오타를 고칠 때. 해제하면 고친 위치가 바로 나갑니다.<template v-if="!mobile"> <kbd>F</kbd> 는 걸기만, 해제는 버튼 클릭.</template></li>
            <li>장 카드 <span class="k">⋯</span> → 이 장 편집·복사·삭제. <b>오늘 선곡에만</b> 적용되고, 곡 원본에 남기려면 곡 제목 줄 <span class="k">원본에 저장</span>.</li>
            <li v-if="!mobile"><b>미리보기 후 송출</b>(위쪽 체크) — 카드를 누르면 미리보기만, <kbd>Enter</kbd>·TAKE 로 송출.</li>
          </ul>
        </template>

        <template v-else-if="cur === 'songs'">
          <ul class="steps">
            <li>곡은 <b>이 기기에 저장</b>됩니다. 새 곡·수정·삭제는 인터넷 없이 바로 되고 선곡·검색에도 바로 나옵니다.</li>
            <li><span class="k">⬆ 업로드</span> = 이 기기에서 바꾼 곡을 DB 로(다른 기기와 함께 쓰기). <span class="k">⬇ 다운로드</span> = DB 에서 바뀐 곡 받기. 둘 다 비밀번호를 한 번 더 확인합니다.</li>
            <li><b>새 버전 있음 — 적용</b> 알림이 뜨면 <b>예배가 끝난 뒤</b> 누르세요. 앱이 저절로 바뀌지는 않습니다(예배 중 화면이 바뀌지 않게).</li>
            <li v-if="!mobile">새 버전을 적용한 뒤 송출 창이 옛 버전이라는 경고가 뜨면 송출 창을 클릭하고 <kbd>F5</kbd>.</li>
          </ul>
        </template>

        <template v-else-if="cur === 'keys'">
          <table class="keys">
            <tr><td><kbd>→</kbd> <kbd>Space</kbd></td><td>다음 장</td></tr>
            <tr><td><kbd>←</kbd></td><td>이전 장</td></tr>
            <tr><td><kbd>↓</kbd> <kbd>↑</kbd></td><td>다음 곡 / 이전 곡 첫 장</td></tr>
            <tr><td><kbd>1</kbd>~<kbd>9</kbd> <kbd>0</kbd></td><td>지금 곡의 N번째 장(0 = 10번째)</td></tr>
            <tr><td><kbd>B</kbd></td><td>BLANK 켜기/끄기</td></tr>
            <tr><td><kbd>F</kbd></td><td>FREEZE 걸기(해제는 버튼)</td></tr>
            <tr><td><kbd>Enter</kbd></td><td>미리보기 → 송출</td></tr>
            <tr><td><kbd>/</kbd></td><td>곡 목록 열기</td></tr>
          </table>
          <p class="note">컨트롤러 위쪽 <span class="k">?</span> 로도 볼 수 있습니다.</p>
        </template>
      </section>

      <footer>
        <button v-if="!hidden" class="quiet never" title="홈을 열 때 자동으로 뜨지 않습니다(이 기기). 홈 [사용 안내]로 언제든 다시 볼 수 있습니다" @click="hideForever">다시 보지 않기</button>
        <button v-else class="quiet never" title="홈을 열 때 다시 자동으로 띄웁니다" @click="showAgain">자동으로 다시 보기</button>
        <span class="sp" />
        <button :disabled="step === 0" @click="prev">이전</button>
        <button class="primary" @click="next">{{ last ? '닫기' : '다음' }}</button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.guide-backdrop { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; background: rgba(0, 0, 0, .6); }
.guide-dlg {
  width: min(640px, calc(100vw - 32px)); max-height: min(720px, calc(100dvh - 32px));
  display: grid; grid-template-rows: auto minmax(0, 1fr) auto; grid-template-columns: minmax(0, 1fr);
  background: var(--panel); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 16px 48px rgba(0, 0, 0, .6);
}
header { display: grid; gap: 8px; padding: 14px 16px 10px; border-bottom: 1px solid var(--line); }
.head-row { display: flex; align-items: center; }
h2 { flex: 1; margin: 0; font-size: 16px; }
.x { border: none; background: none; box-shadow: none; margin: 0; padding: 2px 8px; color: var(--muted); }
.dots { display: flex; align-items: center; gap: 6px; }
.dots button { width: 10px; height: 10px; min-width: 0; padding: 0; margin: 0; border-radius: 50%; border: 0; box-shadow: none; background: #3a3a46; }
.dots button.on { background: var(--accent); width: 22px; border-radius: 5px; }
.count { margin-left: auto; font-size: 12px; color: var(--muted); }

.body { overflow-y: auto; padding: 14px 16px; display: grid; gap: 12px; align-content: start; line-height: 1.6; }
h3 { margin: 0; font-size: 17px; }
h4 { margin: 0 0 4px; font-size: 14px; }
p { margin: 0; }
.card { padding: 12px; background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; display: grid; gap: 4px; }
.note { font-size: 12px; color: var(--muted); }
.steps { margin: 0; padding-left: 20px; display: grid; gap: 8px; }
.roles, .keys { border-collapse: collapse; width: 100%; }
.roles th, .roles td, .keys td { padding: 8px 6px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
.roles th { white-space: nowrap; width: 1%; color: var(--accent); }
.case { padding: 10px 12px; background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; display: grid; gap: 4px; }
.case h4 { margin: 0; font-size: 14px; }
.case p { margin: 0; }
.keys td:first-child { white-space: nowrap; width: 1%; }
/* 버튼 이름 표시: 평평한 작은 상자(누를 수 있는 버튼으로 오해하지 않게 받침 없음) */
.k { display: inline-block; padding: 0 6px; border: 1px solid var(--line); border-radius: 4px; background: var(--panel-2); font-size: 12px; line-height: 1.6; white-space: nowrap; }
.k.primary { border-color: var(--accent); color: var(--accent); }
.k.blank { border-color: #8a6d1e; color: #f5c542; }
.k.freeze { border-color: var(--freeze); color: var(--freeze); }
kbd { display: inline-block; padding: 0 5px; border: 1px solid var(--line); border-bottom-width: 2px; border-radius: 4px; font: 12px/1.5 ui-monospace, monospace; }

footer { display: flex; align-items: center; gap: 8px; padding: 10px 16px 14px; border-top: 1px solid var(--line); }
.sp { flex: 1; }
footer button { font-size: 14px; }
.never { color: var(--muted); }
@media (max-width: 768px) {
  .guide-dlg { --m-pad-top: 4px; --m-pad-bottom: 4px; }
  .roles th { white-space: normal; }
}
@media (max-width: 360px) {
  footer { flex-wrap: wrap; }
  .never { flex-basis: 100%; }
}
</style>
