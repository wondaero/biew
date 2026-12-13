/**
 * npm run import -- <gcg폴더> [--dry-run] [--out out/songs.json]
 * 폴더 내 .gcg 를 파싱해 Supabase songs 에 upsert(key: source_file).
 * ⚠️ 가사 본문은 절대 출력하지 않는다. 구조 정보만 출력.
 */
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import { sep, dirname, resolve } from 'node:path'
import iconv from 'iconv-lite'
import { createClient } from '@supabase/supabase-js'
import { parseGcg } from '../shared/gcg/parse.ts'
import { decodeFileName, titleFromFileName } from '../shared/gcg/filename.ts'

interface Row { title: string; slides: string[]; source_file: string }

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
/**
 * --only-fixed(2026-12-13): 파서 보완(빠진 장·잘린 첫 글자·짧은 장)으로 가사가 바뀐 곡만 올린다.
 * 그중 DB 가사가 예전 파서 결과와 그대로인 곡만 — 그 사이 앱에서 손으로 고친 곡은 덮지 않고 목록만 보여 줌.
 * 그냥 import 는 모든 곡을 파일 내용으로 덮으므로(손으로 고친 것도) 보완 반영엔 이것을 쓸 것.
 */
const onlyFixed = args.includes('--only-fixed')
const outIdx = args.indexOf('--out')
const outPath = outIdx >= 0 ? args[outIdx + 1]! : 'out/songs.json'
const dir = args.find((a, k) => !a.startsWith('--') && args[k - 1] !== '--out')

if (!dir) {
  console.error('usage: npm run import -- <gcg폴더> [--dry-run] [--only-fixed] [--out file.json]')
  process.exit(1)
}
try { process.loadEnvFile() } catch { /* .env 없음 — dry-run 이면 무관 */ }

const BATCH = 200

async function main() {
  const root = resolve(dir!)
  const entries = await readdir(root, { encoding: 'buffer', withFileTypes: true })
  const files = entries
    .filter((e) => e.isFile())
    .map((e) => ({ raw: e.name as unknown as Buffer, name: decodeFileName(e.name as unknown as Buffer, (b) => iconv.decode(b, 'cp949')) }))
    .filter((f) => /\.gcg$/i.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'))

  const rows: Row[] = []
  const empty: string[] = []
  const failed: { file: string; reason: string }[] = []
  const noMagic: string[] = []
  let emptyBlocks = 0, slideTotal = 0, lineTotal = 0, charTotal = 0
  /** 파서 보완으로 달라진 곡(가사 없이 이름·장 수만) */
  /** 모르는 모양이 남은 곡(읽지 못한 한글 글자) · 둘째 글 층에 글(메모?)이 있는 곡 — 이름·개수만 */
  const unknown: string[] = [], noted: string[] = [], tiny: string[] = []
  let noteTotal = 0
  const fixed: { file: string; before: number; after: number; legacy: string[] }[] = []

  for (const f of files) {
    try {
      // 원본 바이트 경로 그대로 열기 (CP949 파일명도 안전)
      const buf = await readFile(Buffer.concat([Buffer.from(root + sep), f.raw]))
      const r = parseGcg(buf)
      if (r.orphans > 3 || r.fallback) unknown.push(`${f.name}: 상자 밖 한글 ${r.orphans}자${r.fallback ? ` · 예전 규칙으로 읽은 장 ${r.fallback}` : ''}`)
      if (r.notes) { noted.push(`${f.name}: ${r.notes}줄`); noteTotal += r.notes }
      const short = r.slides.filter((s) => s.trim().length <= 1).length
      if (short) tiny.push(`${f.name}: ${short}장`)
      const legacy = parseGcg(buf, { legacy: true }).slides
      if (JSON.stringify(legacy) !== JSON.stringify(r.slides)) {
        fixed.push({ file: f.name, before: legacy.length, after: r.slides.length, legacy })
      }
      if (!r.hasMagic) noMagic.push(f.name)
      emptyBlocks += r.emptyBlocks
      if (r.slides.length === 0) empty.push(f.name)
      for (const s of r.slides) { slideTotal++; lineTotal += s.split('\n').length; charTotal += s.length }
      rows.push({ title: titleFromFileName(f.name), slides: r.slides, source_file: f.name })
    } catch (e) {
      failed.push({ file: f.name, reason: (e as Error).message })
    }
  }

  const dupKeys = rows.length - new Set(rows.map((r) => r.source_file)).size
  if (dupKeys) throw new Error(`source_file 중복 ${dupKeys}건 — NFC 정규화 후 충돌`)

  const skipped: string[] = []
  let upRows = rows
  if (onlyFixed) {
    const want = new Set(fixed.map((x) => x.file))
    upRows = rows.filter((x) => want.has(x.source_file))
  }
  if (dryRun) {
    await mkdir(dirname(outPath), { recursive: true })
    await writeFile(outPath, JSON.stringify(upRows, null, 1))
  } else {
    const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) throw new Error('.env 에 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 필요 (또는 --dry-run)')
    const sb = createClient(url, key, { auth: { persistSession: false } })
    if (onlyFixed && upRows.length) {
      // DB 가 예전 파서 결과 그대로인 곡만(손으로 고친 곡은 건너뜀). DB 에 없는 곡은 새로 들어감
      // 곡 이름으로 거르면(in) 주소가 길고 괄호 등 특수문자 때문에 실패함(겪음) → 전체를 1000곡씩 받아 대조
      const db = new Map<string, string>()
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from('songs').select('source_file, slides').not('source_file', 'is', null).order('id').range(from, from + 999)
        if (error) throw new Error(`DB 읽기 실패: ${error.message}`)
        for (const x of data ?? []) db.set(x.source_file as string, JSON.stringify(x.slides))
        if ((data ?? []).length < 1000) break
      }
      upRows = upRows.filter((x) => {
        const cur = db.get(x.source_file)
        const ok = cur === undefined || cur === JSON.stringify(fixed.find((f) => f.file === x.source_file)!.legacy)
        if (!ok) skipped.push(x.source_file)
        return ok
      })
    }
    for (let k = 0; k < upRows.length; k += BATCH) {
      const chunk = upRows.slice(k, k + BATCH)
      const { error } = await sb.from('songs').upsert(chunk, { onConflict: 'source_file' })
      if (error) throw new Error(`upsert 실패 (batch ${k / BATCH}): ${error.message}`)
      process.stdout.write(`\rupsert ${Math.min(k + BATCH, upRows.length)}/${upRows.length}`)
    }
    process.stdout.write('\n')
  }

  const list = (xs: string[]) => (xs.length ? xs.map((x) => `    - ${x}`).join('\n') : '    (없음)')
  console.log(`
── 요약 ${dryRun ? '(dry-run → ' + outPath + ')' : '(Supabase upsert)'} ──
  .gcg 파일        : ${files.length}
  처리 성공        : ${rows.length}
  슬라이드 합계    : ${slideTotal} (평균 ${(slideTotal / Math.max(rows.length, 1)).toFixed(1)}/곡)
  줄 / 글자 합계   : ${lineTotal} / ${charTotal}
  빈 묶음(제외)    : ${emptyBlocks}
  헤더 없는 파일   : ${noMagic.length}
${noMagic.length ? list(noMagic) + '\n' : ''}  슬라이드 0개     : ${empty.length}
${list(empty)}
  파싱 실패        : ${failed.length}
${failed.length ? failed.map((f) => `    - ${f.file}: ${f.reason}`).join('\n') : '    (없음)'}
  ⚠ 확인 필요(파서가 모르는 모양 — 그 파일을 Claude 에게) : ${unknown.length}
${list(unknown)}
  1글자 장(GenCG 에서 입력하다 남은 낱자일 수 있음 — 앱에서 확인) : ${tiny.length}
${list(tiny)}
  가사에서 뺀 메모 줄(장 끝, 공백으로 오른쪽에 민 줄 — 출처·작사 표시) : ${noted.length}곡 ${noteTotal}줄
  예전 파서와 달라진 곡 : ${fixed.length}${fixed.length ? ' (예전 → 지금 장 수)' : ''}
${list(fixed.map((x) => `${x.file}: ${x.before} → ${x.after}장${x.before === 0 ? ' · 예전엔 0장(삭제해 둔 곡일 수 있음 — 되살리기는 직접)' : ''}`))}${onlyFixed && !dryRun ? `
  --only-fixed 올림 : ${upRows.length}곡 · 건너뜀(DB 에서 손으로 고친 곡 — 직접 확인) ${skipped.length}
${list(skipped)}` : ''}`)
}

main().catch((e) => { console.error('✖', (e as Error).message); process.exit(1) })
