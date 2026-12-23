-- =====================================================================
-- 로그인 2차 인증 + 로그인 팝업 공지 (login-security.js, worker/mfa.js)
--  여러 번 실행해도 안전합니다. 기존 표·데이터는 건드리지 않고 새 표·함수만 만듭니다.
--
--  1) 2차 인증
--   - 처음 쓰는 기기로 로그인하면 등록 휴대폰으로 6자리 인증번호(3분, 10번 틀리면 10분 잠금, 3번 넘게 틀리면 셀러에게 문자 알림)
--   - 휴대폰이 없으면 셀러가 직접 정한 6자리 예비번호 (쓰면 등록 휴대폰으로 알림)
--   - 한 번 인증한 기기는 기억 (기기 목록에서 지우기 가능)
--   - 인증번호는 서버(Cloudflare)만 알고, DB 에는 알아볼 수 없게 바꾼 값만 저장합니다.
--     서버와 DB 가 서로 확인하는 비밀값(mfa_secret)은 이 SQL 이 만들고, 맨 아래 결과로 한 번 보여줍니다.
--     → 그 값을 Cloudflare 비밀값 MFA_SECRET 에 넣어야 인증번호 기능이 켜집니다.
--   - 지금 단계에서는 화면에서만 막습니다. (DB 전체를 '인증 끝난 로그인만' 으로 막는 건 실제 사이트 반영 뒤 다음 단계)
--
--  2) 로그인 팝업 공지
--   - 관리자 [거래처] > [로그인 팝업 공지] 에서 쓰고, 셀러가 로그인하면 팝업으로 보입니다.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 서버(Cloudflare)와 DB 가 같이 아는 비밀값. 화면(브라우저)에서는 절대 읽을 수 없습니다.
-- ---------------------------------------------------------------------
create table if not exists public.mfa_secret (
    id     int primary key default 1 check (id = 1),
    secret text not null
);
alter table public.mfa_secret enable row level security;
revoke all on public.mfa_secret from anon, authenticated;
insert into public.mfa_secret (id, secret)
values (1, encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (id) do nothing;

-- 2차 인증 설정 (모든 계정 필수 시작일). 비어 있으면 '직접 설정한 계정만' 2차 인증을 씁니다.
create table if not exists public.mfa_config (
    id            int primary key default 1 check (id = 1),
    required_from timestamptz,
    updated_at    timestamptz not null default now()
);
-- 기억된 기기도 며칠마다 인증번호를 다시 받는지 (0 = 다시 묻지 않음)
alter table public.mfa_config add column if not exists device_days int not null default 14;
-- 이 날까지는 아직 설정 안 한 아이디도 [다음에 할게요]로 미룰 수 있음
alter table public.mfa_config add column if not exists skip_until timestamptz;
-- 먼저 시험할 아이디만 필수로 (비어 있으면 모든 아이디)
alter table public.mfa_config add column if not exists pilot_users uuid[];
insert into public.mfa_config (id) values (1) on conflict (id) do nothing;
alter table public.mfa_config enable row level security;
drop policy if exists mfa_config_read on public.mfa_config;
create policy mfa_config_read on public.mfa_config for select to authenticated using (true);
grant select on public.mfa_config to authenticated;

-- 계정별 2차 인증 정보 (휴대폰, 예비번호는 알아볼 수 없게 바꾼 값만)
create table if not exists public.mfa_users (
    user_id      uuid primary key references auth.users (id) on delete cascade,
    phone        text,
    spare_hash   text,
    spare_set_at timestamptz,
    setup_at     timestamptz,
    fail_count   int not null default 0,
    locked_until timestamptz,
    updated_at   timestamptz not null default now()
);
alter table public.mfa_users enable row level security;
revoke all on public.mfa_users from anon, authenticated;

-- 보낸 인증번호 (번호 자체는 저장하지 않음)
create table if not exists public.mfa_codes (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references auth.users (id) on delete cascade,
    purpose    text not null,            -- login(로그인) / setup(처음 설정) / phone(번호 바꾸기)
    phone      text not null,
    code_hash  text not null,
    expires_at timestamptz not null,
    used_at    timestamptz,
    created_at timestamptz not null default now()
);
create index if not exists mfa_codes_user_idx on public.mfa_codes (user_id, created_at desc);
alter table public.mfa_codes enable row level security;
revoke all on public.mfa_codes from anon, authenticated;

-- 기억된 기기
create table if not exists public.mfa_devices (
    id           uuid primary key default gen_random_uuid(),
    user_id      uuid not null references auth.users (id) on delete cascade,
    token_hash   text not null,
    label        text,          -- 예: Windows · 크롬
    place        text,          -- 예: 서울 중구 (인터넷 주소 기준, 대략)
    isp          text,          -- 예: KT
    ip_masked    text,          -- 예: 121.134.***.***
    created_at   timestamptz not null default now(),
    last_used_at timestamptz not null default now()
);
-- 그 기기에서 마지막으로 인증번호(예비번호)를 넣은 때 — 정기 확인 기준
alter table public.mfa_devices add column if not exists verified_at timestamptz;
update public.mfa_devices set verified_at = created_at where verified_at is null;
alter table public.mfa_devices alter column verified_at set default now();
create unique index if not exists mfa_devices_token_idx on public.mfa_devices (token_hash);
create index if not exists mfa_devices_user_idx on public.mfa_devices (user_id);
alter table public.mfa_devices enable row level security;
revoke all on public.mfa_devices from anon, authenticated;

-- 틀렸을 때 셀러에게 보낸 마지막 알림 시각 (10분에 한 번까지)
alter table public.mfa_users add column if not exists alert_at timestamptz;

-- 로그인 화면에서 비밀번호를 틀린 기록 (3번 넘으면 셀러에게 문자, 10분에 한 번까지)
create table if not exists public.login_pw_fails (
    id         bigint generated always as identity primary key,
    email      text not null,
    ip         text,
    created_at timestamptz not null default now()
);
create index if not exists login_pw_fails_email_idx on public.login_pw_fails (email, created_at desc);
alter table public.login_pw_fails enable row level security;
revoke all on public.login_pw_fails from anon, authenticated;
create table if not exists public.login_pw_alerts (
    email   text primary key,
    sent_at timestamptz not null
);
alter table public.login_pw_alerts enable row level security;
revoke all on public.login_pw_alerts from anon, authenticated;

-- 10번 틀려 잠긴 셀러가 보내는 [관리자에게 초기화 요청] (관리자가 전화로 본인 확인 뒤 초기화)
create table if not exists public.mfa_reset_requests (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references auth.users (id) on delete cascade,
    place      text,
    created_at timestamptz not null default now(),
    done_at    timestamptz
);
create index if not exists mfa_reset_requests_user_idx on public.mfa_reset_requests (user_id, created_at desc);
alter table public.mfa_reset_requests enable row level security;
revoke all on public.mfa_reset_requests from anon, authenticated;

-- 인증을 마친 로그인 (로그인 1번 = session_id 1개)
create table if not exists public.mfa_sessions (
    session_id  uuid primary key,
    user_id     uuid not null references auth.users (id) on delete cascade,
    method      text not null,       -- device(기억된 기기) / code(인증번호) / spare(예비번호)
    verified_at timestamptz not null default now()
);
create index if not exists mfa_sessions_user_idx on public.mfa_sessions (user_id);
-- 번호·예비번호 바꾸기 전 본인 다시 확인한 때 (10분 동안 유효)
alter table public.mfa_sessions add column if not exists reauth_at timestamptz;
alter table public.mfa_sessions enable row level security;
revoke all on public.mfa_sessions from anon, authenticated;

-- ---------------------------------------------------------------------
-- 작은 도움 함수
-- ---------------------------------------------------------------------
create or replace function public.mfa_session_id()
returns uuid language sql stable as $$
    select nullif(auth.jwt() ->> 'session_id', '')::uuid;
$$;

create or replace function public.mfa_hash(p text)
returns text language sql immutable set search_path = public, extensions as $$
    select encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex');
$$;

create or replace function public.mfa_mask_phone(p text)
returns text language sql immutable as $$
    select case when p is null or length(p) < 8 then coalesce(p, '')
                else left(p, 3) || '-****-' || right(p, 4) end;
$$;

-- 지금 로그인이 2차 인증을 마쳤는지 (다음 단계에서 DB 막을 때 씀)
-- 정기 확인 기간보다 오래된 인증은 끝난 것으로 봄. 다시 묻지 않게 했으면 null
create or replace function public.mfa_fresh_after()
returns timestamptz language sql stable security definer set search_path = public as $$
    select case when coalesce(device_days, 0) > 0 then now() - make_interval(days => device_days) end
      from public.mfa_config where id = 1;
$$;

create or replace function public.mfa_is_verified()
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.mfa_sessions
                   where session_id = public.mfa_session_id() and user_id = auth.uid()
                     and verified_at > coalesce(public.mfa_fresh_after(), '-infinity'::timestamptz));
$$;

-- 번호·예비번호를 바꾸기 직전에 기존 휴대폰 인증번호나 기존 예비번호로 본인을 다시 확인했는지 (10분)
create or replace function public.mfa_reauthed(p_user uuid, p_session uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.mfa_sessions where session_id = p_session and user_id = p_user
                     and reauth_at > now() - interval '10 minutes');
$$;

-- 이 계정이 지금 2차 인증을 꼭 해야 하는지
create or replace function public.mfa_required(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.mfa_users where user_id = p_user and setup_at is not null)
        or exists (select 1 from public.mfa_config where required_from is not null and now() >= required_from
                     and (pilot_users is null or p_user = any(pilot_users)));
$$;

-- 쉬운 예비번호 막기 (같은 숫자, 연속 숫자, 같은 묶음 반복, 휴대폰 뒷자리)
create or replace function public.mfa_spare_weak(p text, p_phone text)
returns text language plpgsql immutable as $$
declare
    i int; up boolean := true; down boolean := true;
begin
    if p is null or p !~ '^\d{6}$' then return '예비번호는 숫자 6자리로 정해 주세요.'; end if;
    if p ~ '^(\d)\1{5}$' then return '같은 숫자만 쓴 번호는 쓸 수 없어요.'; end if;
    for i in 2..6 loop
        if (substr(p, i, 1)::int - substr(p, i - 1, 1)::int + 10) % 10 <> 1 then up := false; end if;
        if (substr(p, i - 1, 1)::int - substr(p, i, 1)::int + 10) % 10 <> 1 then down := false; end if;
    end loop;
    if up or down then return '123456 처럼 이어지는 숫자는 쓸 수 없어요.'; end if;
    if substr(p, 1, 2) = substr(p, 3, 2) and substr(p, 3, 2) = substr(p, 5, 2) then return '같은 두 자리가 반복되는 번호는 쓸 수 없어요.'; end if;
    if substr(p, 1, 3) = substr(p, 4, 3) then return '같은 세 자리가 반복되는 번호는 쓸 수 없어요.'; end if;
    if p_phone is not null and length(p_phone) >= 4 and position(right(p_phone, 4) in p) > 0 then
        return '휴대폰 번호 뒷자리가 들어간 번호는 쓸 수 없어요.';
    end if;
    return null;
end;
$$;

create or replace function public.mfa_check_secret(p_secret text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
    if p_secret is null or not exists (select 1 from public.mfa_secret where secret = p_secret) then
        raise exception 'mfa_secret_mismatch';
    end if;
end;
$$;

-- 틀렸을 때 횟수 올리기 (10번 틀리면 10분 잠금). 남은 횟수 돌려줌.
-- 3번 넘게 틀리면 셀러 휴대폰으로 알림 보낼 번호(alert_phone)도 돌려줌 (10분에 한 번까지)
create or replace function public.mfa_fail(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_count int;
    v_alert text;
    u public.mfa_users;
begin
    insert into public.mfa_users (user_id, fail_count) values (p_user, 1)
    on conflict (user_id) do update set updated_at = now(),
        fail_count = case when public.mfa_users.updated_at < now() - interval '1 hour' then 1 else public.mfa_users.fail_count + 1 end
    returning * into u;
    v_count := u.fail_count;
    if v_count >= 3 and u.phone is not null and (u.alert_at is null or u.alert_at < now() - interval '10 minutes') then
        update public.mfa_users set alert_at = now() where user_id = p_user;
        v_alert := u.phone;
    end if;
    if v_count >= 10 then
        update public.mfa_users set fail_count = 0, locked_until = now() + interval '10 minutes' where user_id = p_user;
        return jsonb_build_object('ok', false, 'error', 'locked', 'locked_until', now() + interval '10 minutes', 'alert_phone', v_alert);
    end if;
    return jsonb_build_object('ok', false, 'error', 'wrong', 'left', 10 - v_count, 'alert_phone', v_alert);
end;
$$;

create or replace function public.mfa_locked(p_user uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
    select locked_until from public.mfa_users where user_id = p_user and locked_until > now();
$$;

-- 인증 끝 처리: 이 로그인을 '인증됨'으로, 원하면 이 기기 기억
create or replace function public.mfa_finish(p_user uuid, p_session uuid, p_method text, p_remember boolean,
    p_device text, p_label text, p_place text, p_isp text, p_ip text)
returns void language plpgsql security definer set search_path = public as $$
begin
    if p_session is not null then
        insert into public.mfa_sessions (session_id, user_id, method) values (p_session, p_user, p_method)
        on conflict (session_id) do update set verified_at = now(), method = excluded.method, user_id = excluded.user_id;
    end if;
    update public.mfa_users set fail_count = 0, locked_until = null, updated_at = now() where user_id = p_user;
    if coalesce(p_remember, false) and coalesce(p_device, '') <> '' then
        insert into public.mfa_devices (user_id, token_hash, label, place, isp, ip_masked)
        values (p_user, public.mfa_hash(p_device), left(p_label, 60), left(p_place, 60), left(p_isp, 40), left(p_ip, 40))
        on conflict (token_hash) do update set user_id = excluded.user_id, label = excluded.label, place = excluded.place,
            isp = excluded.isp, ip_masked = excluded.ip_masked, last_used_at = now(), verified_at = now();
    end if;
    -- 가끔 오래된 기록 정리
    if random() < 0.02 then
        delete from public.mfa_codes where created_at < now() - interval '2 days';
        delete from public.mfa_sessions where verified_at < now() - interval '60 days';
    end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 화면이 부르는 함수 (로그인한 본인)
-- ---------------------------------------------------------------------
-- 로그인 직후: 이 로그인이 인증을 마쳤는지, 기억된 기기인지, 무엇을 해야 하는지
create or replace function public.mfa_status(p_device text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_uid uuid := auth.uid();
    v_sid uuid := public.mfa_session_id();
    u public.mfa_users;
    v_prof public.profiles;
    v_cfg public.mfa_config;
    v_dev public.mfa_devices;
    v_fresh timestamptz := coalesce(public.mfa_fresh_after(), '-infinity'::timestamptz);
    v_expired boolean := false;
begin
    if v_uid is null then raise exception '로그인이 필요합니다.'; end if;
    select * into u from public.mfa_users where user_id = v_uid;
    select * into v_prof from public.profiles where id = v_uid;
    select * into v_cfg from public.mfa_config where id = 1;

    if v_sid is not null and exists (select 1 from public.mfa_sessions
                                     where session_id = v_sid and user_id = v_uid and verified_at > v_fresh) then
        return jsonb_build_object('state', 'ok', 'setup', u.setup_at is not null, 'required_from', v_cfg.required_from);
    end if;

    if u.setup_at is not null and coalesce(p_device, '') <> '' then
        select * into v_dev from public.mfa_devices where token_hash = public.mfa_hash(p_device) and user_id = v_uid;
        if v_dev.id is not null and coalesce(v_dev.verified_at, v_dev.created_at) > v_fresh then
            update public.mfa_devices set last_used_at = now() where id = v_dev.id;
            if v_sid is not null then
                -- 이 로그인의 인증 시각 = 기기를 마지막으로 인증한 때 (정기 확인 날짜가 되면 같이 끝남)
                insert into public.mfa_sessions (session_id, user_id, method, verified_at)
                values (v_sid, v_uid, 'device', coalesce(v_dev.verified_at, v_dev.created_at))
                on conflict (session_id) do update set method = 'device', verified_at = excluded.verified_at;
            end if;
            return jsonb_build_object('state', 'ok', 'setup', true, 'device', true, 'required_from', v_cfg.required_from);
        end if;
        v_expired := v_dev.id is not null;   -- 기억된 기기지만 정기 확인 날짜가 지남
    end if;

    if not public.mfa_required(v_uid) then
        return jsonb_build_object('state', 'optional', 'setup', false, 'required_from', v_cfg.required_from,
                                  'phone', v_prof.phone);
    end if;
    if u.setup_at is null then
        return jsonb_build_object('state', 'setup', 'setup', false, 'required_from', v_cfg.required_from,
                                  'phone', v_prof.phone, 'locked_until', public.mfa_locked(v_uid),
                                  'can_skip', coalesce(v_cfg.skip_until > now(), false), 'skip_until', v_cfg.skip_until);
    end if;
    return jsonb_build_object('state', 'code', 'setup', true, 'phone_masked', public.mfa_mask_phone(u.phone),
                              'has_spare', u.spare_hash is not null, 'locked_until', public.mfa_locked(v_uid),
                              'periodic', v_expired, 'device_days', v_cfg.device_days);
end;
$$;

-- [내 정보] 로그인 보안 칸
drop function if exists public.mfa_me();
create or replace function public.mfa_me(p_device text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    u public.mfa_users;
begin
    if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
    select * into u from public.mfa_users where user_id = auth.uid();
    return jsonb_build_object(
        'setup', u.setup_at is not null,
        'phone_masked', public.mfa_mask_phone(u.phone),
        'spare_set_at', u.spare_set_at,
        'verified', public.mfa_is_verified(),
        'required_from', (select required_from from public.mfa_config where id = 1),
        'device_days', (select device_days from public.mfa_config where id = 1),
        'devices', coalesce((
            select jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'place', d.place, 'isp', d.isp,
                       'ip', d.ip_masked, 'created_at', d.created_at, 'last_used_at', d.last_used_at,
                       'verified_at', d.verified_at,
                       'mine', d.token_hash = public.mfa_hash(p_device)) order by d.last_used_at desc)
            from public.mfa_devices d where d.user_id = auth.uid()), '[]'::jsonb)
    );
end;
$$;

-- 기기 지우기 (인증을 마친 로그인에서만)
create or replace function public.mfa_device_forget(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.mfa_is_verified() then raise exception '2차 인증을 마친 뒤에 지울 수 있어요.'; end if;
    delete from public.mfa_devices where id = p_id and user_id = auth.uid();
end;
$$;

-- 이 기기 빼고 모두 기억 지우기 + 다른 로그인 인증 풀기
create or replace function public.mfa_forget_others(p_device text)
returns int language plpgsql security definer set search_path = public as $$
declare
    n int;
begin
    if not public.mfa_is_verified() then raise exception '2차 인증을 마친 뒤에 할 수 있어요.'; end if;
    delete from public.mfa_devices where user_id = auth.uid() and token_hash <> public.mfa_hash(coalesce(p_device, ''));
    get diagnostics n = row_count;
    delete from public.mfa_sessions where user_id = auth.uid() and session_id <> public.mfa_session_id();
    return n;
end;
$$;

-- 예비번호 확인 (화면에서 쉬운 번호인지 미리 보기)
create or replace function public.mfa_spare_check(p_spare text, p_phone text default null)
returns text language sql stable security definer set search_path = public as $$
    select public.mfa_spare_weak(p_spare, coalesce(nullif(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), ''),
        (select phone from public.mfa_users where user_id = auth.uid())));
$$;

-- ---------------------------------------------------------------------
-- 서버(Cloudflare, worker/mfa.js)만 부르는 함수 — 비밀값이 맞아야 실행
-- ---------------------------------------------------------------------
-- 인증번호 보내기 전: 보낼 번호 정하고, 번호(바꾼 값) 저장. 보낼 휴대폰 번호를 돌려줌
create or replace function public.mfa_w_issue(p_secret text, p_user uuid, p_session uuid, p_purpose text,
    p_phone text, p_code_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    u public.mfa_users;
    v_phone text;
    v_verified boolean;
begin
    perform public.mfa_check_secret(p_secret);
    if p_purpose not in ('login', 'setup', 'phone', 'reauth') then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
    if public.mfa_locked(p_user) is not null then
        return jsonb_build_object('ok', false, 'error', 'locked', 'locked_until', public.mfa_locked(p_user));
    end if;
    if (select count(*) from public.mfa_codes where user_id = p_user and created_at > now() - interval '10 minutes') >= 5 then
        return jsonb_build_object('ok', false, 'error', 'too_many');
    end if;
    if (select count(*) from public.mfa_codes where user_id = p_user and created_at > now() - interval '1 day') >= 20 then
        return jsonb_build_object('ok', false, 'error', 'too_many_day');
    end if;
    select * into u from public.mfa_users where user_id = p_user;
    v_verified := exists (select 1 from public.mfa_sessions where session_id = p_session and user_id = p_user
                        and verified_at > coalesce(public.mfa_fresh_after(), '-infinity'::timestamptz));

    if p_purpose in ('login', 'reauth') then
        if u.setup_at is null or u.phone is null then return jsonb_build_object('ok', false, 'error', 'no_setup'); end if;
        if p_purpose = 'reauth' and not v_verified then return jsonb_build_object('ok', false, 'error', 'need_verify'); end if;
        v_phone := u.phone;
    else
        -- 이미 설정한 계정의 번호 바꾸기·다시 설정은 인증을 마친 로그인 + 방금 본인 다시 확인한 뒤에만
        if u.setup_at is not null and not v_verified then return jsonb_build_object('ok', false, 'error', 'need_verify'); end if;
        if u.setup_at is not null and not public.mfa_reauthed(p_user, p_session) then return jsonb_build_object('ok', false, 'error', 'need_reauth'); end if;
        v_phone := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
        if v_phone !~ '^01\d{8,9}$' then return jsonb_build_object('ok', false, 'error', 'bad_phone'); end if;
    end if;

    update public.mfa_codes set used_at = now() where user_id = p_user and purpose = p_purpose and used_at is null;
    insert into public.mfa_codes (user_id, purpose, phone, code_hash, expires_at)
    values (p_user, p_purpose, v_phone, p_code_hash, now() + interval '3 minutes');
    return jsonb_build_object('ok', true, 'phone', v_phone, 'phone_masked', public.mfa_mask_phone(v_phone));
end;
$$;

-- 인증번호 확인. setup 이면 휴대폰·예비번호 저장, phone 이면 번호 바꾸기
create or replace function public.mfa_w_verify(p_secret text, p_user uuid, p_session uuid, p_purpose text,
    p_code_hash text, p_spare text, p_remember boolean, p_device text, p_label text, p_place text, p_isp text, p_ip text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    c public.mfa_codes;
    u public.mfa_users;
    v_weak text;
    v_old text;
begin
    perform public.mfa_check_secret(p_secret);
    if public.mfa_locked(p_user) is not null then
        return jsonb_build_object('ok', false, 'error', 'locked', 'locked_until', public.mfa_locked(p_user));
    end if;
    select * into c from public.mfa_codes
     where user_id = p_user and purpose = p_purpose and used_at is null
     order by created_at desc limit 1;
    if c.id is null then return jsonb_build_object('ok', false, 'error', 'no_code'); end if;
    if c.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
    if c.code_hash <> p_code_hash then return public.mfa_fail(p_user); end if;

    select * into u from public.mfa_users where user_id = p_user;
    if p_purpose = 'reauth' then
        if not exists (select 1 from public.mfa_sessions where session_id = p_session and user_id = p_user
                        and verified_at > coalesce(public.mfa_fresh_after(), '-infinity'::timestamptz)) then
            return jsonb_build_object('ok', false, 'error', 'need_verify');
        end if;
        update public.mfa_codes set used_at = now() where id = c.id;
        update public.mfa_sessions set reauth_at = now() where session_id = p_session and user_id = p_user;
        update public.mfa_users set fail_count = 0, locked_until = null, updated_at = now() where user_id = p_user;
        return jsonb_build_object('ok', true);
    end if;
    if p_purpose in ('setup', 'phone') and u.setup_at is not null and not public.mfa_reauthed(p_user, p_session) then
        return jsonb_build_object('ok', false, 'error', 'need_reauth');
    end if;
    if p_purpose = 'setup' then
        if u.setup_at is not null and not exists (select 1 from public.mfa_sessions where session_id = p_session and user_id = p_user
                        and verified_at > coalesce(public.mfa_fresh_after(), '-infinity'::timestamptz)) then
            return jsonb_build_object('ok', false, 'error', 'need_verify');
        end if;
        v_weak := public.mfa_spare_weak(p_spare, c.phone);
        if v_weak is not null then return jsonb_build_object('ok', false, 'error', 'weak', 'message', v_weak); end if;
    elsif p_purpose = 'phone' then
        if not exists (select 1 from public.mfa_sessions where session_id = p_session and user_id = p_user
                        and verified_at > coalesce(public.mfa_fresh_after(), '-infinity'::timestamptz)) then
            return jsonb_build_object('ok', false, 'error', 'need_verify');
        end if;
    end if;

    update public.mfa_codes set used_at = now() where id = c.id;

    if p_purpose = 'setup' then
        insert into public.mfa_users (user_id, phone, spare_hash, spare_set_at, setup_at)
        values (p_user, c.phone, extensions.crypt(p_spare, extensions.gen_salt('bf')), now(), now())
        on conflict (user_id) do update set phone = excluded.phone, spare_hash = excluded.spare_hash,
            spare_set_at = now(), setup_at = coalesce(public.mfa_users.setup_at, now()), updated_at = now();
    elsif p_purpose = 'phone' then
        v_old := u.phone;
        update public.mfa_users set phone = c.phone, updated_at = now() where user_id = p_user;
    end if;

    perform public.mfa_finish(p_user, p_session, 'code', case when p_purpose = 'phone' then false else p_remember end,
                              p_device, p_label, p_place, p_isp, p_ip);
    return jsonb_build_object('ok', true, 'old_phone', v_old, 'phone', c.phone);
end;
$$;

-- 예비번호로 들어가기. 성공하면 등록 휴대폰(알림 보낼 번호)을 돌려줌
create or replace function public.mfa_w_spare(p_secret text, p_user uuid, p_session uuid, p_spare text,
    p_remember boolean, p_device text, p_label text, p_place text, p_isp text, p_ip text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    u public.mfa_users;
begin
    perform public.mfa_check_secret(p_secret);
    if public.mfa_locked(p_user) is not null then
        return jsonb_build_object('ok', false, 'error', 'locked', 'locked_until', public.mfa_locked(p_user));
    end if;
    select * into u from public.mfa_users where user_id = p_user;
    if u.spare_hash is null then return jsonb_build_object('ok', false, 'error', 'no_spare'); end if;
    if extensions.crypt(coalesce(p_spare, ''), u.spare_hash) <> u.spare_hash then return public.mfa_fail(p_user); end if;
    perform public.mfa_finish(p_user, p_session, 'spare', p_remember, p_device, p_label, p_place, p_isp, p_ip);
    return jsonb_build_object('ok', true, 'phone', u.phone);
end;
$$;

-- 바꾸기 전 본인 다시 확인: 지금 예비번호로 (틀리면 로그인과 같이 10번에 10분 잠김)
create or replace function public.mfa_w_reauth_spare(p_secret text, p_user uuid, p_session uuid, p_spare text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    u public.mfa_users;
begin
    perform public.mfa_check_secret(p_secret);
    if public.mfa_locked(p_user) is not null then
        return jsonb_build_object('ok', false, 'error', 'locked', 'locked_until', public.mfa_locked(p_user));
    end if;
    if not exists (select 1 from public.mfa_sessions where session_id = p_session and user_id = p_user
                    and verified_at > coalesce(public.mfa_fresh_after(), '-infinity'::timestamptz)) then
        return jsonb_build_object('ok', false, 'error', 'need_verify');
    end if;
    select * into u from public.mfa_users where user_id = p_user;
    if u.spare_hash is null then return jsonb_build_object('ok', false, 'error', 'no_spare'); end if;
    if extensions.crypt(coalesce(p_spare, ''), u.spare_hash) <> u.spare_hash then return public.mfa_fail(p_user); end if;
    update public.mfa_sessions set reauth_at = now() where session_id = p_session and user_id = p_user;
    update public.mfa_users set fail_count = 0, locked_until = null, updated_at = now() where user_id = p_user;
    return jsonb_build_object('ok', true);
end;
$$;

-- 비밀번호 틀림 기록 (로그인 화면이 알려 줌, 로그인 전이라 이메일로). 알림 보낼 휴대폰을 돌려줌.
-- 있는 아이디인지는 알려 주지 않음 (늘 ok). 같은 인터넷 주소에서 너무 많이 오면 기록하지 않음.
create or replace function public.mfa_w_pw_fail(p_secret text, p_email text, p_ip text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_email text := lower(trim(coalesce(p_email, '')));
    v_prof public.profiles;
    v_phone text;
    v_cnt int;
begin
    perform public.mfa_check_secret(p_secret);
    if v_email !~ '^[^@\s]+@[^@\s]+$' then return jsonb_build_object('ok', true); end if;
    if (select count(*) from public.login_pw_fails where ip = p_ip and created_at > now() - interval '1 hour') >= 60 then
        return jsonb_build_object('ok', true);
    end if;
    insert into public.login_pw_fails (email, ip) values (v_email, left(p_ip, 60));
    if random() < 0.02 then delete from public.login_pw_fails where created_at < now() - interval '7 days'; end if;
    select count(*) into v_cnt from public.login_pw_fails where email = v_email and created_at > now() - interval '1 hour';
    if v_cnt < 3 then return jsonb_build_object('ok', true); end if;
    select p.* into v_prof from auth.users au join public.profiles p on p.id = au.id where lower(au.email) = v_email limit 1;
    if v_prof.id is null then select * into v_prof from public.profiles where lower(email) = v_email limit 1; end if;
    if v_prof.id is null then return jsonb_build_object('ok', true); end if;
    v_phone := coalesce((select phone from public.mfa_users where user_id = v_prof.id), v_prof.phone);
    if v_phone is null then return jsonb_build_object('ok', true); end if;
    if exists (select 1 from public.login_pw_alerts where email = v_email and sent_at > now() - interval '10 minutes') then
        return jsonb_build_object('ok', true);
    end if;
    insert into public.login_pw_alerts (email, sent_at) values (v_email, now())
    on conflict (email) do update set sent_at = now();
    return jsonb_build_object('ok', true, 'alert_phone', v_phone, 'count', v_cnt);
end;
$$;

-- 관리자: 잠금만 풀기 (휴대폰·예비번호·기억된 기기는 그대로)
create or replace function public.mfa_admin_unlock(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception '관리자만 할 수 있어요.'; end if;
    update public.mfa_users set locked_until = null, fail_count = 0, updated_at = now() where user_id = p_user;
    update public.mfa_reset_requests set done_at = now() where user_id = p_user and done_at is null;
end;
$$;

-- 잠긴 셀러: 관리자에게 초기화 요청 (잠긴 동안만, 하루 3번까지). 관리자 알림에 쓸 업체 정보를 돌려줌
create or replace function public.mfa_w_reset_request(p_secret text, p_user uuid, p_session uuid, p_place text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    v_prof public.profiles;
begin
    perform public.mfa_check_secret(p_secret);
    if public.mfa_locked(p_user) is null then return jsonb_build_object('ok', false, 'error', 'not_locked'); end if;
    if exists (select 1 from public.mfa_reset_requests where user_id = p_user and done_at is null
                and created_at > now() - interval '1 day') then
        return jsonb_build_object('ok', true, 'already', true);
    end if;
    if (select count(*) from public.mfa_reset_requests where user_id = p_user and created_at > now() - interval '1 day') >= 3 then
        return jsonb_build_object('ok', false, 'error', 'too_many');
    end if;
    insert into public.mfa_reset_requests (user_id, place) values (p_user, left(p_place, 60));
    select * into v_prof from public.profiles where id = p_user;
    return jsonb_build_object('ok', true, 'already', false, 'company', v_prof.company, 'name', v_prof.name, 'phone', v_prof.phone);
end;
$$;

-- 예비번호 바꾸기 (인증을 마친 로그인 + 방금 본인 다시 확인한 뒤에만). 알림 보낼 휴대폰을 돌려줌
create or replace function public.mfa_w_spare_change(p_secret text, p_user uuid, p_session uuid, p_spare text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    u public.mfa_users;
    v_weak text;
begin
    perform public.mfa_check_secret(p_secret);
    if not exists (select 1 from public.mfa_sessions where session_id = p_session and user_id = p_user
                        and verified_at > coalesce(public.mfa_fresh_after(), '-infinity'::timestamptz)) then
        return jsonb_build_object('ok', false, 'error', 'need_verify');
    end if;
    if not public.mfa_reauthed(p_user, p_session) then return jsonb_build_object('ok', false, 'error', 'need_reauth'); end if;
    select * into u from public.mfa_users where user_id = p_user;
    if u.setup_at is null then return jsonb_build_object('ok', false, 'error', 'no_setup'); end if;
    v_weak := public.mfa_spare_weak(p_spare, u.phone);
    if v_weak is not null then return jsonb_build_object('ok', false, 'error', 'weak', 'message', v_weak); end if;
    update public.mfa_users set spare_hash = extensions.crypt(p_spare, extensions.gen_salt('bf')), spare_set_at = now(),
        updated_at = now() where user_id = p_user;
    return jsonb_build_object('ok', true, 'phone', u.phone);
end;
$$;

-- ---------------------------------------------------------------------
-- 관리자
-- ---------------------------------------------------------------------
-- 계정별 2차 인증 상태 (셀러 관리 목록 표시용)
drop function if exists public.mfa_admin_list();
create or replace function public.mfa_admin_list()
returns table (user_id uuid, setup_at timestamptz, devices int, locked_until timestamptz, request_at timestamptz)
language sql stable security definer set search_path = public as $$
    select u.user_id, u.setup_at, (select count(*)::int from public.mfa_devices d where d.user_id = u.user_id),
           case when u.locked_until > now() then u.locked_until end,
           (select max(r.created_at) from public.mfa_reset_requests r where r.user_id = u.user_id and r.done_at is null)
      from public.mfa_users u
     where public.is_admin();
$$;

-- [2차 인증 초기화]: 휴대폰·예비번호·기억된 기기를 지워, 다음 로그인 때 처음부터 다시 설정하게 함
create or replace function public.mfa_admin_reset(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_prof public.profiles;
    v_me public.profiles;
begin
    if not public.is_admin() then raise exception '관리자만 할 수 있어요.'; end if;
    select * into v_prof from public.profiles where id = p_user;
    select * into v_me from public.profiles where id = auth.uid();
    delete from public.mfa_devices where user_id = p_user;
    delete from public.mfa_sessions where user_id = p_user;
    delete from public.mfa_codes where user_id = p_user;
    delete from public.mfa_users where user_id = p_user;
    update public.mfa_reset_requests set done_at = now() where user_id = p_user and done_at is null;
    -- 작업 기록 (supabase/staff_activity.sql 이 있으면)
    if to_regclass('public.admin_activity') is not null then
        execute 'insert into public.admin_activity (actor_id, actor_name, actor_level, table_name, action, row_key, info)
                 values ($1, $2, $3, ''mfa_users'', ''delete'', $4, $5)'
        using auth.uid(), coalesce(nullif(trim(v_me.name), ''), v_me.email, ''), coalesce(v_me.admin_level, 'owner'),
              p_user::text, jsonb_build_object('업체', v_prof.company, '이메일', v_prof.email, '내용', '2차 인증 초기화');
    end if;
end;
$$;

-- 모든 계정 2차 인증 필수 시작일 (null = 직접 설정한 계정만)
create or replace function public.mfa_admin_set_required(p_from timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception '관리자만 할 수 있어요.'; end if;
    update public.mfa_config set required_from = p_from, updated_at = now() where id = 1;
end;
$$;

-- [다음에 할게요] 가능한 마지막 날 (비우면 미루기 없음)
create or replace function public.mfa_admin_set_skip(p_until timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception '관리자만 할 수 있어요.'; end if;
    update public.mfa_config set skip_until = p_until, updated_at = now() where id = 1;
end;
$$;

-- 기억된 기기 정기 확인 주기 (7 / 14 / 0=안 함)
create or replace function public.mfa_admin_set_days(p_days int)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception '관리자만 할 수 있어요.'; end if;
    if p_days is null or p_days < 0 or p_days > 90 then raise exception '0~90일 사이로 정해 주세요.'; end if;
    update public.mfa_config set device_days = p_days, updated_at = now() where id = 1;
end;
$$;

revoke all on function public.mfa_check_secret(text) from public, anon, authenticated;
revoke all on function public.mfa_fail(uuid) from public, anon, authenticated;
revoke all on function public.mfa_finish(uuid, uuid, text, boolean, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.mfa_locked(uuid) from public, anon, authenticated;
revoke all on function public.mfa_required(uuid) from public, anon, authenticated;
grant execute on function public.mfa_status(text) to authenticated;
grant execute on function public.mfa_me(text) to authenticated;
grant execute on function public.mfa_is_verified() to authenticated;
grant execute on function public.mfa_device_forget(uuid) to authenticated;
grant execute on function public.mfa_forget_others(text) to authenticated;
grant execute on function public.mfa_spare_check(text, text) to authenticated;
grant execute on function public.mfa_admin_list() to authenticated;
grant execute on function public.mfa_admin_reset(uuid) to authenticated;
grant execute on function public.mfa_admin_set_required(timestamptz) to authenticated;
grant execute on function public.mfa_admin_set_days(int) to authenticated;
grant execute on function public.mfa_admin_set_skip(timestamptz) to authenticated;
revoke all on function public.mfa_fresh_after() from public, anon;
grant execute on function public.mfa_fresh_after() to authenticated;
grant execute on function public.mfa_w_issue(text, uuid, uuid, text, text, text) to anon, authenticated;
grant execute on function public.mfa_w_verify(text, uuid, uuid, text, text, text, boolean, text, text, text, text, text) to anon, authenticated;
grant execute on function public.mfa_w_spare(text, uuid, uuid, text, boolean, text, text, text, text, text) to anon, authenticated;
grant execute on function public.mfa_w_spare_change(text, uuid, uuid, text) to anon, authenticated;
grant execute on function public.mfa_w_reauth_spare(text, uuid, uuid, text) to anon, authenticated;
grant execute on function public.mfa_w_reset_request(text, uuid, uuid, text) to anon, authenticated;
grant execute on function public.mfa_w_pw_fail(text, text, text) to anon, authenticated;
grant execute on function public.mfa_admin_unlock(uuid) to authenticated;
revoke all on function public.mfa_reauthed(uuid, uuid) from public, anon, authenticated;

-- =====================================================================
-- 2) 로그인 팝업 공지
-- =====================================================================
create table if not exists public.login_popups (
    id               bigint generated always as identity primary key,
    title            text not null,
    body             text not null default '',
    image_url        text,
    btn_label        text,
    btn_url          text,                    -- '#mfa-setup' 이면 [2차 인증 설정] 창을 엶
    start_at         timestamptz not null default now(),
    end_at           timestamptz,
    target_companies text[],                  -- 비어 있으면 전체 셀러
    allow_hide_today boolean not null default true,
    must_confirm     boolean not null default false,
    also_notice      boolean not null default false,
    sort_order       int not null default 1,
    enabled          boolean not null default true,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);
alter table public.login_popups add column if not exists allow_hide_week boolean not null default false;   -- [일주일 보지 않기] 버튼
alter table public.login_popups enable row level security;

drop policy if exists login_popups_admin_all on public.login_popups;
create policy login_popups_admin_all on public.login_popups
    for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- 공지사항(/notice/)에도 올린 팝업은 누구나 읽기
drop policy if exists login_popups_notice_read on public.login_popups;
create policy login_popups_notice_read on public.login_popups
    for select to anon, authenticated using (also_notice and enabled and start_at <= now());
grant select, insert, update, delete on public.login_popups to authenticated;
grant select on public.login_popups to anon;

create table if not exists public.login_popup_views (
    popup_id     bigint not null references public.login_popups (id) on delete cascade,
    user_id      uuid not null references auth.users (id) on delete cascade,
    company      text,
    seen_at      timestamptz not null default now(),
    confirmed_at timestamptz,
    primary key (popup_id, user_id)
);
alter table public.login_popup_views enable row level security;
drop policy if exists login_popup_views_admin_read on public.login_popup_views;
create policy login_popup_views_admin_read on public.login_popup_views
    for select to authenticated using (public.is_admin());
grant select on public.login_popup_views to authenticated;

-- 셀러: 지금 나에게 보여줄 팝업
create or replace function public.login_popups_for_me()
returns setof public.login_popups language sql stable security definer set search_path = public as $$
    select p.* from public.login_popups p, public.profiles me
     where me.id = auth.uid() and me.role <> 'admin'
       and p.enabled and p.start_at <= now() and (p.end_at is null or p.end_at > now())
       and (p.target_companies is null or cardinality(p.target_companies) = 0 or me.company = any (p.target_companies))
       and not (p.must_confirm and exists (select 1 from public.login_popup_views v
                    where v.popup_id = p.id and v.user_id = me.id and v.confirmed_at is not null))
     order by p.sort_order, p.id desc;
$$;

-- 셀러: 봤음 / 확인했음 기록
create or replace function public.login_popup_seen(p_id bigint, p_confirm boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_company text;
begin
    if auth.uid() is null then return; end if;
    select company into v_company from public.profiles where id = auth.uid() and role <> 'admin';
    if not found then return; end if;
    insert into public.login_popup_views (popup_id, user_id, company, confirmed_at)
    values (p_id, auth.uid(), v_company, case when p_confirm then now() end)
    on conflict (popup_id, user_id) do update
        set seen_at = now(), confirmed_at = coalesce(public.login_popup_views.confirmed_at, excluded.confirmed_at);
end;
$$;
grant execute on function public.login_popups_for_me() to authenticated;
grant execute on function public.login_popup_seen(bigint, boolean) to authenticated;

-- 팝업 쓰기·고치기도 관리자 작업 기록에 남김 (supabase/staff_activity.sql 이 있으면)
do $$
begin
    if to_regprocedure('public.log_admin_activity()') is not null then
        drop trigger if exists zz_admin_activity on public.login_popups;
        create trigger zz_admin_activity after insert or update or delete on public.login_popups
            for each row execute function public.log_admin_activity();
    end if;
end;
$$;

notify pgrst, 'reload schema';

-- 결과: 아래 'Cloudflare에 넣을 값' 칸의 글자를 복사해 Cloudflare 비밀값 MFA_SECRET 에 넣어 주세요.
select secret as "Cloudflare에 넣을 값 (MFA_SECRET)" from public.mfa_secret where id = 1;
