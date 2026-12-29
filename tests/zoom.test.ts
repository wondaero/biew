import { describe, it, expect } from 'vitest'
import { viewportContent, isViewerPath, isIOS } from '../src/lib/zoom'

describe('zoom policy', () => {
  it('보기 화면만 손가락 확대 허용', () => {
    expect(isViewerPath('/123456')).toBe(true)
    expect(isViewerPath('/view/ABC123')).toBe(true)
    expect(isViewerPath('/123456/control')).toBe(false)
    expect(isViewerPath('/local')).toBe(false)
    expect(isViewerPath('/')).toBe(false)
  })
  it('컨트롤러는 확대 금지', () => expect(viewportContent('/local', false)).toContain('user-scalable=no'))
  it('보기 화면: 안드로이드는 제한 없음, iOS 는 저절로 확대만 막음', () => {
    expect(viewportContent('/123456', false)).toBe('width=device-width, initial-scale=1')
    expect(viewportContent('/123456', true)).toBe('width=device-width, initial-scale=1, maximum-scale=1')
  })
  it('iPadOS(맥 UA + 터치)도 iOS', () => {
    expect(isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true)
    expect(isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false)
  })
})
