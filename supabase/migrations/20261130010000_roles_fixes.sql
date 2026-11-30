-- 역할 재설계 보완(2026-11-30 리뷰).
-- 1) 예전 규칙에서 이미 만료된(30일 미사용) 호스트 세션은 지운다 — 20261130000000 이 메인을 '만료 없음'으로 바꾸면서
--    예전에 로그인으로 등록했다가 버려진 PC 들이 다시 메인이 되는 것을 막는다. 최근에 쓴 메인은 그대로.
delete from public.channel_sessions where kind = 'host' and last_used_at <= now() - interval '30 days';

-- 2) [제어]: 비밀번호를 넣었으면 비밀번호부터 본다 — 리모컨 토큰이 있는 기기도 서브 비밀번호로 서브가 될 수 있게
--    (예전 순서는 토큰이 맞으면 비밀번호를 무시하고 리모컨으로 보냈다)
create or replace function public.join_control(p_code text, p_password text default null, p_token text default null)
returns table (status text, title text, control_topic text, view_topic text, token text, state jsonb, role text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_code text := upper(p_code); c public.channels; s public.channel_secrets;
begin
  select * into c from public.channels where code = v_code;
  if not found then return query select 'not_found'::text, null::text, null::text, null::text, null::text, null::jsonb, null::text; return; end if;
  select * into s from public.channel_secrets where code = v_code;
  if p_password is null then
    if public._session_ok(v_code, p_token, 'control') then
      return query select 'ok'::text, c.title, s.control_topic, s.view_topic, null::text, c.state, 'control'::text; return;
    end if;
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

revoke all on function public.join_control(text, text, text) from public;
grant execute on function public.join_control(text, text, text) to anon, authenticated;
