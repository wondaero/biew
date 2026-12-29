import { describe, it, expect } from 'vitest'
import { isVerified } from '../shared/verified'
describe('isVerified', () => {
  it('첫 장이 "." 하나면 검수 완료', () => expect(isVerified(['.', 'Lorem ipsum'])).toBe(true))
  it('앞뒤 공백·줄바꿈은 무시', () => expect(isVerified([' .\n', 'Lorem'])).toBe(true))
  it('첫 장 글에 점이 섞인 것은 아님', () => {
    expect(isVerified(['.Lorem', 'x'])).toBe(false)
    expect(isVerified(['Lorem.', 'x'])).toBe(false)
    expect(isVerified(['..', 'x'])).toBe(false)
  })
  it('둘째 장 이후의 "." 는 아님', () => expect(isVerified(['Lorem', '.'])).toBe(false))
  it('빈 곡', () => expect(isVerified([])).toBe(false))
})
