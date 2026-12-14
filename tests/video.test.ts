import { describe, it, expect } from 'vitest'
import { videoSlide, isVideoSlide, videoIdOf, isVideoItem, withoutVideo, referencedVideos, fmtTime, VIDEO_SONG_ID } from '../shared/video'
import { recordFingerprint, stripMedia, isUnsaved } from '../shared/history'

const song = (k: string) => ({ key: k, songId: 's' + k, title: 'Lorem ' + k, slides: ['Lorem ipsum', 'biew-end:'] })
const vid = (k: string, id: string) => ({ key: k, songId: VIDEO_SONG_ID, title: 'clip', slides: [videoSlide(id), 'biew-end:'] })

describe('영상 장', () => {
  it('표시 글', () => {
    expect(isVideoSlide(videoSlide('a1'))).toBe(true)
    expect(videoIdOf(videoSlide('a1'))).toBe('a1')
    expect(isVideoSlide('biew-media:x')).toBe(false)
    expect(isVideoItem(vid('k', 'a'))).toBe(true)
    expect(isVideoItem(song('k'))).toBe(false)
  })
  it('가리키는 영상(FREEZE 포함)', () => {
    const r = referencedVideos({ setlist: [song('1'), vid('2', 'a')], frozen: { text: videoSlide('b') } })
    expect([...r].sort()).toEqual(['a', 'b'])
  })
  it('기록엔 영상 안 남김(로컬·서버 모두)', () => {
    const sl = [song('1'), vid('2', 'a')]
    expect(withoutVideo(sl).map((x) => x.key)).toEqual(['1'])
    expect(recordFingerprint(true, sl)).toBe(recordFingerprint(true, [song('1')]))
    expect(stripMedia(sl).setlist.map((x) => x.key)).toEqual(['1'])
    expect(isUnsaved(true, [vid('2', 'a')], null)).toBe(false)
  })
  it('시간 표시', () => {
    expect(fmtTime(5)).toBe('0:05')
    expect(fmtTime(220.7)).toBe('3:40')
    expect(fmtTime(3725)).toBe('1:02:05')
    expect(fmtTime(NaN)).toBe('0:00')
  })
})
