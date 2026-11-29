<script setup lang="ts">
import UpdateBanner from '@/components/UpdateBanner.vue'
import LoginDialog from '@/components/LoginDialog.vue'
import { loginRequest } from '@/lib/loginPrompt'
import GuideDialog from '@/components/GuideDialog.vue'
import { guideOpen } from '@/lib/guide'
</script>

<template>
  <RouterView />
  <UpdateBanner />
  <!-- 공용 로그인 팝업(requireLogin) — 다른 팝업 위에 겹쳐 뜬다 -->
  <!-- 사용 안내(홈에서 자동 한 번 · [사용 안내]·컨트롤러 ? 로 다시) -->
  <GuideDialog v-if="guideOpen" />
  <LoginDialog v-if="loginRequest" />
</template>
