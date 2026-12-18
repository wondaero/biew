import type { LiveState, OutputStyle } from '@shared/types'

/**
 * 송출 조작 명령. 상태를 통째로 보내지 않고 '조작'만 보낸다.
 * 인터넷 송출의 폰 리모컨은 이걸 서버(remote_command)로 보내고, 서버가 허용 목록·범위를 검사해 적용한다
 * (같은 규칙의 앱 쪽 검사: live/commands.ts — 검증 스크립트가 둘을 대조).
 */
export type Command =
  | { cmd: 'next' | 'prev' | 'nextSong' | 'prevSong' | 'blank' | 'freeze' | 'unfreeze' }
  | { cmd: 'go'; itemIndex: number; slideIndex: number }

export type SyncMessage =
  /** 상태(또는 '바뀌었다'는 알림 — 인터넷 송출 호스트는 내용을 믿지 않고 서버에서 다시 읽는다) */
  | { type: 'state'; state: LiveState }
  /** 출력 창이 열리거나 새로고침될 때 현재 상태 요청 */
  | { type: 'request-state'; from: string }
  /** 출력 창 생존 신호 (컨트롤러에 '출력 연결됨' 표시용) */
  | { type: 'output-alive'; from: string; build?: string }
  /** 로컬 송출 → 인터넷 송출 전환: 출력 창에게 '화면은 그대로 두고 이 채널로 갈아타라' (같은 PC, BroadcastChannel) */
  | { type: 'switch-channel'; code: string }
  /**
   * 출력 설정 '바로 적용' 중인 임시 설정(src/live/styleDraft.ts). 상태(localStorage·서버)에 남기지 않고 화면에만 덮어 그린다.
   * style = null 이면 덮어쓰기 끝. until(state version)이 있으면 '저장'한 것 — 그 version 이상 상태를 받은 뒤에 끝(옛 설정으로 깜빡이지 않게).
   * 보내는 쪽은 2초마다 다시 보낸다 — 받는 쪽은 6초 동안 안 오면 스스로 끝(컨트롤러가 꺼지거나 끊겨도 임시 설정이 남지 않게).
   */
  | { type: 'style-preview'; style: OutputStyle | null; until?: number }
  /** 인터넷 송출: 호스트 PC 가 그림을 서버에 올렸음 → 리모컨·보기는 없던 그림을 다시 받는다(src/channel/mediaSync.ts) */
  | { type: 'media-ready' }
  /** 메인이 비밀번호를 바꿈 — 받은 기기는 서버에 권한을 다시 확인(내용은 믿지 않고 계기로만. channel/sync.ts sendRecheck) */
  | { type: 'recheck' }
  /**
   * 영상 장(로컬 송출 전용·일회성, src/media/video.ts) — 같은 PC 창끼리만(BroadcastChannel). 서버로 보내지 않는다.
   * video-file: 컨트롤러 → 출력 창, 파일 자체(Blob). video-need: 출력 창 → 컨트롤러, 그 영상 파일을 (다시) 보내 달라.
   * video-cmd: 컨트롤러 → 출력 창, 재생 조작. video-status: 출력 창 → 컨트롤러, 재생 상태(0.5초마다·바뀔 때).
   */
  /** 컨트롤러 [송출 창 닫기] → 같은 PC 송출 창이 스스로 닫음(스크립트로 연 창만 닫힘 — 아니면 계속 살아 있음 신호를 보내 실패를 알림) */
  | { type: 'close-output' }
  /** 인터넷 송출(2026-12-18): 리모컨·다른 PC → 영상 파일을 가진 PC 에 재생 조작(control 주소). 받은 PC 는 지금 송출 중인 영상일 때만 따른다 */
  | { type: 'video-remote'; id: string; cmd: 'play' | 'pause' | 'restart' }
  | { type: 'video-file'; id: string; name: string; blob: Blob }
  | { type: 'video-need'; id: string }
  | { type: 'video-cmd'; id: string; cmd: 'play' | 'pause' | 'restart' }
  | { type: 'video-status'; id: string; playing: boolean; t: number; dur: number; ended: boolean; blocked: boolean }

/**
 * 동기화 경로 추상화.
 * Phase 1: BroadcastChannelTransport (같은 PC 창끼리)
 * Phase 2: SupabaseRealtimeTransport 를 추가하고 SyncHub 에 함께 붙인다.
 */
export interface SyncTransport {
  readonly name: string
  send(msg: SyncMessage): void
  subscribe(handler: (msg: SyncMessage) => void): () => void
  close(): void
}
