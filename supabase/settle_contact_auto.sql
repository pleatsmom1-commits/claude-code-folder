-- =====================================================================
-- 밤낮딜리버리 - 회원가입 승인하면 [정산] 탭 '정산 거래처 연락처'에 자동 등록 (2026-12-17)
-- Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 [Run] 하세요. (여러 번 실행해도 안전합니다)
--  - 셀러를 [승인] 하는 순간 그 업체 상호·휴대폰 번호가 정산 거래처 연락처에 들어갑니다.
--  - 이미 같은 상호가 있으면(띄어쓰기·영문 대소문자만 다른 것도 같은 상호) 새로 만들지 않습니다.
--  - 상호가 달라도 같은 휴대폰 번호가 이미 있으면 새로 만들지 않습니다.
--    그 상호에 연락처가 비어 있을 때만 가입 연락처로 채우고, 이미 있는 연락처는 절대 바꾸지 않습니다.
--  - 자동으로 들어간 줄은 메모에 '회원가입 자동 등록' 이라고 남습니다.
--  - settlement.sql 을 먼저 실행한 상태여야 합니다.
-- =====================================================================

-- 상호 비교용: 띄어쓰기 빼고 소문자로 (관리자 화면 settleNorm 과 같은 규칙)
create or replace function public.settle_norm(p text)
returns text
language sql
immutable
as $$
    select lower(regexp_replace(coalesce(p, ''), '\s+', '', 'g'));
$$;

-- 휴대폰/전화번호면 숫자만, 아니면 null (관리자 화면 settlePhone 과 같은 규칙)
create or replace function public.settle_phone(p text)
returns text
language sql
immutable
as $$
    select case
        when d ~ '^01[0-9]{8,9}$' or d ~ '^0[0-9]{8,10}$' then d
        else null
    end
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x;
$$;

create or replace function public.settle_contact_from_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_company text := trim(coalesce(new.company, ''));
    v_phone   text := public.settle_phone(new.phone);
    v_found   text;
begin
    -- 셀러가 '승인' 상태가 되는 순간에만 (이미 승인이던 계정의 정보 수정 때는 안 함)
    if coalesce(new.role, 'seller') <> 'seller' or new.status <> 'approved' then
        return new;
    end if;
    if tg_op = 'UPDATE' and old.status = 'approved' then
        return new;
    end if;
    if v_company = '' or v_company = '미등록' then
        return new;
    end if;

    select c.company into v_found
      from public.settle_contacts c
     where public.settle_norm(c.company) = public.settle_norm(v_company)
     limit 1;

    if v_found is null then
        -- 상호는 달라도 같은 휴대폰 번호가 이미 등록돼 있으면 같은 업체로 보고 추가하지 않음 (2026-12-17 대표님 요청)
        if v_phone is not null and exists (select 1 from public.settle_contacts c where c.phone = v_phone) then
            return new;
        end if;
        insert into public.settle_contacts (company, phone, memo, updated_at)
        values (v_company, v_phone, '회원가입 자동 등록', now())
        on conflict (company) do nothing;
    elsif v_phone is not null then
        -- 같은 상호가 이미 있으면 연락처가 비어 있을 때만 채움
        update public.settle_contacts
           set phone = v_phone, updated_at = now()
         where company = v_found
           and (phone is null or phone = '');
    end if;
    return new;
exception when others then
    -- 연락처 등록에 문제가 생겨도 승인 자체는 꼭 되게 합니다.
    raise warning 'settle_contact_from_profile: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists profiles_settle_contact on public.profiles;
create trigger profiles_settle_contact
    after insert or update of status on public.profiles
    for each row execute function public.settle_contact_from_profile();

notify pgrst, 'reload schema';
