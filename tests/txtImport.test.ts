import { describe, it, expect } from 'vitest'
import { parseTxtFiles, fileTitle, decodeText, isFileSongId, FILE_SONG_PREFIX } from '../shared/txtImport'

const enc = (s: string) => new TextEncoder().encode(s)

describe('txt 가져오기', () => {
  it('파일 이름 → 곡 이름', () => {
    expect(fileTitle('Lorem ipsum.txt')).toBe('Lorem ipsum')
    expect(fileTitle('dir/Dolor.TXT')).toBe('Dolor')
  })
  it('UTF-8 BOM 제거, CRLF 처리', () => {
    expect(decodeText(enc('﻿Lorem\r\n\r\nIpsum'))).toBe('Lorem\r\n\r\nIpsum')
  })
  it('UTF-8 이 아니면 EUC-KR 로', () => {
    // "가" = EUC-KR B0 A1
    expect(decodeText(new Uint8Array([0xb0, 0xa1]))).toBe('가')
  })
  it('자연 정렬 · 빈 줄로 장 나눔 · 빈 파일·txt 아님 분리', () => {
    const r = parseTxtFiles([
      { name: '10 Sit.txt', bytes: enc('Sit amet') },
      { name: '2 Lorem.txt', bytes: enc('Lorem ipsum\nDolor\r\n\r\nSit amet\n\n\nConsectetur') },
      { name: 'empty.txt', bytes: enc('  \n\n ') },
      { name: 'x.gcg', bytes: enc('a') },
    ])
    expect(r.songs.map((s) => s.title)).toEqual(['2 Lorem', '10 Sit'])
    expect(r.songs[0]!.slides).toEqual(['Lorem ipsum\nDolor', 'Sit amet', 'Consectetur'])
    expect(r.empty).toEqual(['empty.txt'])
    expect(r.skipped).toEqual(['x.gcg'])
  })
  it('file: id 판정', () => {
    expect(isFileSongId(FILE_SONG_PREFIX + 'abc')).toBe(true)
    expect(isFileSongId('local-abc')).toBe(false)
  })
})
