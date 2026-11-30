-- 역할 재설계(2026-11-30 사용자 결정). 서버가 상태의 원본 — 어느 기기에서 바꿔도 모두 같은 상태.
--   보기   = 읽기만(보기 비밀번호 선택)
--   리모컨 = [제어] + 리모컨 비밀번호(예전 '컨트롤 비밀번호') → ◀▶ · BLANK · FREEZE(서버 _apply_command)
--   서브   = [제어] + 서브 비밀번호(선택 — 없으면 아무도 서브로 못 들어옴) → 비밀번호 관리·채널 삭제 빼고 전부(호스트 함수 사용)
--   메인   = 채널을 만든 기기(세션 kind 'host'). 전부 + 비밀번호 관리 + 삭제(삭제는 로그인도). 만료 없음
--   로그인 = 곡·채널 만들기·(메인에서) 삭제. 로그인만으로는 조작 권한이 생기지 않는다(예전: 로그인하면 아무 기기나 호스트 등록)
-- 메인 기기를 잃으면: 로그인 + 서브 권한 → "이 기기를 메인으로"(claim_main). 서브 비밀번호가 없는 채널은 새로 만든다.
-- 관리자 이스터에그: 로그인 + 관리자 비밀번호(app_admin, 사용자만 앎 — npm run admin-password) → 아무 채널의 메인.

alter table public.channel_secrets add column if not exists sub_hash text;
alter table public.channel_sessions drop constraint if exists channel_sessions_kind_check;
alter table public.channel_sessions add constraint channel_sessions_kind_check check (kind in ('control', 'view', 'host', 'sub'));

-- 세션 확인: 'host' = 메인 또는 서브(호스트 함수 — 상태·그림·기록), 'main' = 메인만(비밀번호 관리·삭제), 그 밖 = 그 종류만.
-- 메인(host) 세션은 만료 없음(오래 안 써도 메인을 잃지 않게). 나머지는 30일 미사용이면 만료.
create or replace function public._session_ok(p_code text, p_token text, p_kind text)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null then return false; end if;
  update public.channel_sessions set last_used_at = now()
    where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and code = p_code
      and case p_kind when 'host' then kind in ('host', 'sub') when 'main' then kind = 'host' else kind = p_kind end
      and (kind = 'host' or last_used_at > now() - interval '30 days');
  return found;
end $$;

create or replace function public._new_session(p_code text, p_kind text)
returns text
language plpgsql security definer set search_path = '' as $$
declare v_new text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  delete from public.channel_sessions where code = p_code and kind <> 'host' and last_used_at <= now() - interval '30 days';
  insert into public.channel_sessions (token_hash, code, kind) values (encode(extensions.digest(v_new, 'sha256'), 'hex'), p_code, p_kind);
  return v_new;
end $$;

-- ── 만들기: 서브 비밀번호(선택, 리모컨 비밀번호와 달라야 함) ──
drop function if exists public.create_channel(text, text, text);
create or replace function public.create_channel(p_title text, p_control_password text, p_view_password text default null, p_sub_password text default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_code  text;
  v_bytes bytea;
  v_b     int;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  p_title := btrim(coalesce(p_title, ''));
  if char_length(p_title) not between 1 and 60 then raise exception 'invalid title'; end if;
  if p_control_password is null or char_length(p_control_password) < 4 then raise exception 'control password too short'; end if;
  if p_view_password = '' then p_view_password := null; end if;
  if p_view_password is not null and char_length(p_view_password) < 4 then raise exception 'view password too short'; end if;
  if p_sub_password = '' then p_sub_password := null; end if;
  if p_sub_password is not null and char_length(p_sub_password) < 4 then raise exception 'sub password too short'; end if;
  if p_sub_password = p_control_password then raise exception 'sub equals control'; end if;

  loop
    v_bytes := extensions.gen_random_bytes(16);
    v_code := '';
    for i in 0..15 loop
      v_b := get_byte(v_bytes, i);
      if v_b < 250 then v_code := v_code || (v_b % 10)::text; end if;
      exit when char_length(v_code) = 6;
    end loop;
    continue when char_length(v_code) < 6;
    exit when not exists (select 1 from public.channels where code = v_code);
  end loop;

  insert into public.channels (code, title, has_view_password) values (v_code, p_title, p_view_password is not null);
  insert into public.channel_secrets (code, control_hash, view_hash, sub_hash) values (
    v_code,
    extensions.crypt(p_control_password, extensions.gen_salt('bf')),
    case when p_view_password is null then null else extensions.crypt(p_view_password, extensions.gen_salt('bf')) end,
    case when p_sub_password is null then null else extensions.crypt(p_sub_password, extensions.gen_salt('bf')) end
  );
  return v_code;
end $$;

-- 메인 토큰 발급 = 만든 직후 한 번만(그 채널에 메인이 아직 없을 때). 예전처럼 로그인한 아무 기기나 호스트가 될 수 없다
create or replace function public.issue_host_token(p_code text)
returns table (token text, title text, control_topic text, view_topic text, state jsonb, version bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_code text := upper(p_code); c public.channels; s public.channel_secrets;
begin
  select * into c from public.channels where code = v_code and owner = auth.uid();
  if not found then raise exception 'not found'; end if;
  if exists (select 1 from public.channel_sessions x where x.code = v_code and x.kind = 'host') then raise exception 'main exists'; end if;
  select * into s from public.channel_secrets where code = v_code;
  return query select public._new_session(v_code, 'host'), c.title, s.control_topic, s.view_topic, c.state, c.version;
end $$;

-- ── [제어] 입장: 비밀번호가 역할을 정한다(서브 비밀번호 → 'sub', 리모컨 비밀번호 → 'control') ──
drop function if exists public.join_control(text, text, text);
create function public.join_control(p_code text, p_password text default null, p_token text default null)
returns table (status text, title text, control_topic text, view_topic text, token text, state jsonb, role text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_code text := upper(p_code); c public.channels; s public.channel_secrets;
begin
  select * into c from public.channels where code = v_code;
  if not found then return query select 'not_found'::text, null::text, null::text, null::text, null::text, null::jsonb, null::text; return; end if;
  select * into s from public.channel_secrets where code = v_code;
  if public._session_ok(v_code, p_token, 'control') then
    return query select 'ok'::text, c.title, s.control_topic, s.view_topic, null::text, c.state, 'control'::text; return;
  end if;
  if p_password is null then
    return query select (case when p_token is null then 'password_required' else 'token_rejected' end)::text,
      (case when p_token is null then c.title else null end)::text, null::text, null::text, null::text, null::jsonb, null::text;
    return;
  end if;
  if s.sub_hash is not null and extensions.crypt(p_password, s.sub_hash) = s.sub_hash then
    return query select 'ok'::text, c.title, s.control_topic, s.view_topic, public._new_session(v_code, 'sub'), c.state, 'sub'::text; return;
  end if;
  if extensions.crypt(p_password, s.control_hash) <> s.control_hash then
    return query select 'bad_password'::text, null::text, null::text, null::text, null::text, null::jsonb, null::text; return;
  end if;
  return query select 'ok'::text, c.title, s.control_topic, s.view_topic, public._new_session(v_code, 'control'), c.state, 'control'::text;
end $$;

-- 보기: 보기 토큰 외에 리모컨·서브·메인 토큰도 통과(리모컨 PC 의 [송출 창 열기] — 리모컨 이상은 볼 수 있다)
create or replace function public.join_view(p_code text, p_password text default null, p_token text default null)
returns table (status text, title text, view_topic text, token text, state jsonb)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_code text := upper(p_code); c public.channels; s public.channel_secrets;
begin
  select * into c from public.channels where code = v_code;
  if not found then return query select 'not_found'::text, null::text, null::text, null::text, null::jsonb; return; end if;
  select * into s from public.channel_secrets where code = v_code;
  if s.view_hash is null or public._session_ok(v_code, p_token, 'view') or public._session_ok(v_code, p_token, 'control') or public._session_ok(v_code, p_token, 'host') then
    return query select 'ok'::text, c.title, s.view_topic, null::text, c.state; return;
  end if;
  if p_password is null then
    return query select (case when p_token is null then 'password_required' else 'token_rejected' end)::text,
      (case when p_token is null then c.title else null end)::text, null::text, null::text, null::jsonb;
    return;
  end if;
  if extensions.crypt(p_password, s.view_hash) <> s.view_hash then
    return query select 'bad_password'::text, null::text, null::text, null::text, null::jsonb; return;
  end if;
  return query select 'ok'::text, c.title, s.view_topic, public._new_session(v_code, 'view'), c.state;
end $$;

-- 그림: 보기 권한(위와 같은 규칙)
create or replace function public.get_media(p_code text, p_kind text, p_token text, p_media_id text, p_variant text)
returns table (status text, data text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_code text := upper(p_code); s public.channel_secrets; ok boolean; v bytea;
begin
  select * into s from public.channel_secrets where code = v_code;
  if not found then return query select 'not_found'::text, null::text; return; end if;
  ok := case p_kind
    when 'host' then public._session_ok(v_code, p_token, 'host')
    when 'control' then public._session_ok(v_code, p_token, 'control')
    when 'view' then s.view_hash is null or public._session_ok(v_code, p_token, 'view') or public._session_ok(v_code, p_token, 'control') or public._session_ok(v_code, p_token, 'host')
    else false end;
  if not ok then return query select 'token_rejected'::text, null::text; return; end if;
  select m.data into v from public.channel_media m
    where m.code = v_code and m.media_id = lower(p_media_id)
    order by (m.variant = p_variant) desc limit 1;
  if v is null then return query select 'missing'::text, null::text; return; end if;
  return query select 'ok'::text, encode(v, 'base64');
end $$;

-- 호스트 함수 입장: 내 역할(main/sub)과 비밀번호 유무도 알려 준다(관리 화면 표시용)
drop function if exists public.host_join(text, text);
create function public.host_join(p_code text, p_token text)
returns table (status text, title text, control_topic text, view_topic text, state jsonb, version bigint, role text, has_sub boolean, has_view boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_code text := upper(p_code); c public.channels; s public.channel_secrets; v_kind text;
begin
  select * into c from public.channels where code = v_code;
  if not found then return query select 'not_found'::text, null::text, null::text, null::text, null::jsonb, null::bigint, null::text, null::boolean, null::boolean; return; end if;
  if not public._session_ok(v_code, p_token, 'host') then
    return query select 'token_rejected'::text, null::text, null::text, null::text, null::jsonb, null::bigint, null::text, null::boolean, null::boolean; return;
  end if;
  select x.kind into v_kind from public.channel_sessions x where x.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  select * into s from public.channel_secrets where code = v_code;
  return query select 'ok'::text, c.title, s.control_topic, s.view_topic, c.state, c.version,
    (case when v_kind = 'host' then 'main' else 'sub' end)::text, s.sub_hash is not null, s.view_hash is not null;
end $$;

-- ── 리모컨 FREEZE: 앱(liveStore freeze/unfreeze)과 같은 규칙. 걸 때 = 지금 위치 + 그 장의 글(대기면 null) ──
create or replace function public._apply_command(st jsonb, cmd jsonb)
returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  sl jsonb := case when jsonb_typeof(st->'setlist') = 'array' then st->'setlist' else '[]'::jsonb end;
  n int := jsonb_array_length(sl);
  i int := coalesce((st->>'itemIndex')::int, 0);
  j int := coalesce((st->>'slideIndex')::int, 0);
  c text := cmd->>'cmd';
  ni int; nj int; k int;
  cur_len int;
  ver bigint := greatest(coalesce((st->>'version')::bigint, 0) + 1, (extract(epoch from clock_timestamp()) * 1000)::bigint);
  slides_len_k int;
  frz boolean := coalesce(jsonb_typeof(st->'frozen') = 'object', false);
begin
  cur_len := case when i >= 0 and i < n and jsonb_typeof(sl->i->'slides') = 'array' then jsonb_array_length(sl->i->'slides') else 0 end;

  if c = 'blank' then
    return st || jsonb_build_object('blank', not coalesce((st->>'blank')::boolean, false), 'version', ver, 'origin', 'server');
  elsif c = 'freeze' then
    if frz then return null; end if;
    return st || jsonb_build_object('frozen', jsonb_build_object(
      'itemIndex', i, 'slideIndex', j, 'blank', coalesce((st->>'blank')::boolean, false),
      'text', case when i >= 0 and i < n and j >= 0 and j < cur_len then sl->i->'slides'->j else 'null'::jsonb end
    ), 'version', ver, 'origin', 'server');
  elsif c = 'unfreeze' then
    if not frz then return null; end if;
    return st || jsonb_build_object('frozen', 'null'::jsonb, 'version', ver, 'origin', 'server');
  elsif c = 'next' then
    if i >= 0 and i < n and j + 1 < cur_len then ni := i; nj := j + 1;
    else
      for k in i + 1 .. n - 1 loop
        if jsonb_array_length(coalesce(sl->k->'slides', '[]'::jsonb)) > 0 then ni := k; nj := 0; exit; end if;
      end loop;
    end if;
  elsif c = 'prev' then
    if j > 0 and i >= 0 and i < n then ni := i; nj := j - 1;
    else
      for k in reverse i - 1 .. 0 loop
        slides_len_k := jsonb_array_length(coalesce(sl->k->'slides', '[]'::jsonb));
        if slides_len_k > 0 then ni := k; nj := slides_len_k - 1; exit; end if;
      end loop;
    end if;
  elsif c = 'nextSong' then
    for k in i + 1 .. n - 1 loop
      if jsonb_array_length(coalesce(sl->k->'slides', '[]'::jsonb)) > 0 then ni := k; nj := 0; exit; end if;
    end loop;
  elsif c = 'prevSong' then
    if j > 0 and cur_len > 0 then ni := i; nj := 0;
    else
      for k in reverse i - 1 .. 0 loop
        if jsonb_array_length(coalesce(sl->k->'slides', '[]'::jsonb)) > 0 then ni := k; nj := 0; exit; end if;
      end loop;
    end if;
  elsif c = 'go' then
    if jsonb_typeof(cmd->'itemIndex') <> 'number' or jsonb_typeof(cmd->'slideIndex') <> 'number' then return null; end if;
    if (cmd->>'itemIndex')::numeric <> trunc((cmd->>'itemIndex')::numeric)
       or (cmd->>'slideIndex')::numeric <> trunc((cmd->>'slideIndex')::numeric) then return null; end if;
    ni := (cmd->>'itemIndex')::int; nj := (cmd->>'slideIndex')::int;
    if ni < 0 or ni >= n or nj < 0 or nj >= jsonb_array_length(coalesce(sl->ni->'slides', '[]'::jsonb)) then return null; end if;
  else
    return null;
  end if;

  if ni is null then return null; end if;
  return st || jsonb_build_object('itemIndex', ni, 'slideIndex', nj, 'blank', false, 'version', ver, 'origin', 'server');
end $$;

-- ── 메인 전용: 비밀번호 관리(리모컨·서브·보기). 바꾼 역할의 기기 토큰은 모두 무효 + 실시간 주소 새로 ──
-- p_kind: 'control'(필수, 없애기 불가) | 'sub' | 'view'. p_new null/'' = 없애기(서브·보기만)
create or replace function public.main_set_password(p_code text, p_token text, p_kind text, p_new text)
returns table (status text, control_topic text, view_topic text, has_sub boolean, has_view boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_code text := upper(p_code); s public.channel_secrets; v_pw text := nullif(p_new, '');
begin
  if not exists (select 1 from public.channels where code = v_code) then
    return query select 'not_found'::text, null::text, null::text, null::boolean, null::boolean; return;
  end if;
  if not public._session_ok(v_code, p_token, 'main') then
    return query select 'token_rejected'::text, null::text, null::text, null::boolean, null::boolean; return;
  end if;
  select * into s from public.channel_secrets where code = v_code for update;
  if p_kind not in ('control', 'sub', 'view') then raise exception 'invalid kind'; end if;
  if v_pw is not null and char_length(v_pw) < 4 then raise exception 'password too short'; end if;
  if p_kind = 'control' and v_pw is null then raise exception 'password too short'; end if;

  if p_kind = 'control' then
    if extensions.crypt(v_pw, s.control_hash) = s.control_hash then raise exception 'same password'; end if;
    if s.sub_hash is not null and extensions.crypt(v_pw, s.sub_hash) = s.sub_hash then raise exception 'sub equals control'; end if;
    delete from public.channel_sessions where code = v_code and kind = 'control';
    update public.channel_secrets set control_hash = extensions.crypt(v_pw, extensions.gen_salt('bf')),
      control_topic = encode(extensions.gen_random_bytes(16), 'hex') where code = v_code;
  elsif p_kind = 'sub' then
    if v_pw is not null then
      if s.sub_hash is not null and extensions.crypt(v_pw, s.sub_hash) = s.sub_hash then raise exception 'same password'; end if;
      if extensions.crypt(v_pw, s.control_hash) = s.control_hash then raise exception 'sub equals control'; end if;
    end if;
    delete from public.channel_sessions where code = v_code and kind = 'sub';
    update public.channel_secrets set sub_hash = case when v_pw is null then null else extensions.crypt(v_pw, extensions.gen_salt('bf')) end,
      control_topic = encode(extensions.gen_random_bytes(16), 'hex') where code = v_code;
  else
    if v_pw is not null and s.view_hash is not null and extensions.crypt(v_pw, s.view_hash) = s.view_hash then raise exception 'same password'; end if;
    delete from public.channel_sessions where code = v_code and kind = 'view';
    update public.channel_secrets set view_hash = case when v_pw is null then null else extensions.crypt(v_pw, extensions.gen_salt('bf')) end,
      view_topic = case when v_pw is null then view_topic else encode(extensions.gen_random_bytes(16), 'hex') end where code = v_code;
    update public.channels set has_view_password = (v_pw is not null) where code = v_code;
  end if;
  update public.channels set updated_at = now() where code = v_code;
  return query select 'ok'::text, x.control_topic, x.view_topic, x.sub_hash is not null, x.view_hash is not null from public.channel_secrets x where x.code = v_code;
end $$;

-- 채널 삭제 = 메인 기기 + 로그인(만든 계정). 예전: 로그인만으로 어디서든(RLS) → 정책을 없앤다
drop policy if exists channels_owner_delete on public.channels;
create or replace function public.main_delete_channel(p_code text, p_token text)
returns text
language plpgsql security definer set search_path = '' as $$
declare v_code text := upper(p_code);
begin
  if auth.uid() is null then return 'login_required'; end if;
  if not exists (select 1 from public.channels where code = v_code) then return 'not_found'; end if;
  if not exists (select 1 from public.channels where code = v_code and owner = auth.uid()) then return 'not_owner'; end if;
  if not public._session_ok(v_code, p_token, 'main') then return 'token_rejected'; end if;
  delete from public.channels where code = v_code;
  return 'ok';
end $$;

-- 메인 되찾기: 로그인(만든 계정) + 서브 권한 → 이 기기의 서브 세션이 메인이 되고 예전 메인은 권한을 잃는다(메인은 1대)
create or replace function public.claim_main(p_code text, p_token text)
returns text
language plpgsql security definer set search_path = '' as $$
declare v_code text := upper(p_code);
begin
  if auth.uid() is null then return 'login_required'; end if;
  if not exists (select 1 from public.channels where code = v_code) then return 'not_found'; end if;
  if not exists (select 1 from public.channels where code = v_code and owner = auth.uid()) then return 'not_owner'; end if;
  if not public._session_ok(v_code, p_token, 'sub') then return 'token_rejected'; end if;
  delete from public.channel_sessions where code = v_code and kind = 'host';
  update public.channel_sessions set kind = 'host', last_used_at = now()
    where code = v_code and token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  return 'ok';
end $$;

-- ── 관리자(이스터에그): 로그인 + 관리자 비밀번호 → 아무 채널의 메인. 비밀번호는 해시만, 사용자가 직접 설정 ──
create table if not exists public.app_admin (
  id int primary key default 1 check (id = 1),
  pass_hash text,
  fails int not null default 0,
  locked_until timestamptz
);
alter table public.app_admin enable row level security;
revoke all on public.app_admin from anon, authenticated;

-- service_role 전용(npm run admin-password). 앱에서는 부를 수 없다
create or replace function public.admin_set_password(p_password text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_password is null or char_length(p_password) < 8 then raise exception 'password too short'; end if;
  insert into public.app_admin (id, pass_hash, fails, locked_until) values (1, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), 0, null)
    on conflict (id) do update set pass_hash = excluded.pass_hash, fails = 0, locked_until = null;
end $$;

-- 5번 틀리면 10분 잠금(서버 — 모든 기기 공통. 관리자 비밀번호는 하나라 기기별 잠금으로는 대입을 못 막는다)
create or replace function public.admin_claim_main(p_code text, p_password text)
returns table (status text, token text, title text, control_topic text, view_topic text, state jsonb)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_code text := upper(p_code); a public.app_admin; c public.channels; s public.channel_secrets; v_tok text;
begin
  if auth.uid() is null then return query select 'login_required'::text, null::text, null::text, null::text, null::text, null::jsonb; return; end if;
  select * into a from public.app_admin where id = 1 for update;
  if not found or a.pass_hash is null then return query select 'bad_password'::text, null::text, null::text, null::text, null::text, null::jsonb; return; end if;
  if a.locked_until is not null and a.locked_until > now() then return query select 'locked'::text, null::text, null::text, null::text, null::text, null::jsonb; return; end if;
  if extensions.crypt(coalesce(p_password, ''), a.pass_hash) <> a.pass_hash then
    update public.app_admin set fails = a.fails + 1, locked_until = case when a.fails + 1 >= 5 then now() + interval '10 minutes' else null end where id = 1;
    return query select (case when a.fails + 1 >= 5 then 'locked' else 'bad_password' end)::text, null::text, null::text, null::text, null::text, null::jsonb; return;
  end if;
  update public.app_admin set fails = 0, locked_until = null where id = 1;
  select * into c from public.channels where code = v_code;
  if not found then return query select 'not_found'::text, null::text, null::text, null::text, null::text, null::jsonb; return; end if;
  select * into s from public.channel_secrets where code = v_code;
  delete from public.channel_sessions where code = v_code and kind = 'host';
  v_tok := public._new_session(v_code, 'host');
  return query select 'ok'::text, v_tok, c.title, s.control_topic, s.view_topic, c.state;
end $$;

-- 예전 로그인 기반 관리 함수는 없앤다(이제 메인 기기에서만 — main_set_password)
drop function if exists public.kick_remotes(text, text);
drop function if exists public.set_view_password(text, text);

-- ── 권한 ──
revoke all on function public.create_channel(text, text, text, text) from public, anon;
grant execute on function public.create_channel(text, text, text, text) to authenticated;
revoke all on function public.join_control(text, text, text) from public;
grant execute on function public.join_control(text, text, text) to anon, authenticated;
revoke all on function public.join_view(text, text, text) from public;
grant execute on function public.join_view(text, text, text) to anon, authenticated;
revoke all on function public.host_join(text, text) from public;
grant execute on function public.host_join(text, text) to anon, authenticated;
revoke all on function public.main_set_password(text, text, text, text) from public;
grant execute on function public.main_set_password(text, text, text, text) to anon, authenticated;
revoke all on function public.main_delete_channel(text, text) from public, anon;
grant execute on function public.main_delete_channel(text, text) to authenticated;
revoke all on function public.claim_main(text, text) from public, anon;
grant execute on function public.claim_main(text, text) to authenticated;
revoke all on function public.admin_claim_main(text, text) from public, anon;
grant execute on function public.admin_claim_main(text, text) to authenticated;
revoke all on function public.admin_set_password(text) from public, anon, authenticated;
revoke all on function public._session_ok(text, text, text) from public, anon, authenticated;
revoke all on function public._new_session(text, text) from public, anon, authenticated;
revoke all on function public._apply_command(jsonb, jsonb) from public, anon, authenticated;
