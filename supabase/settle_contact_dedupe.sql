-- =====================================================================
-- (필요할 때만) 자동 등록된 줄 중, 다른 상호로 같은 휴대폰 번호가 이미 등록된 줄 지우기 (2026-12-17)
-- 1) 먼저 아래 [확인]만 실행해 목록을 보고, 2) 지워도 되면 [지우기]를 실행하세요.
-- 지우는 대상은 메모가 '회원가입 자동 등록'인 줄뿐입니다. 대표님이 직접 등록한 줄은 지우지 않습니다.
-- =====================================================================
-- [확인]
select a.company as 자동등록_상호, a.phone as 연락처, string_agg(b.company, ', ') as 같은번호_기존상호
  from public.settle_contacts a
  join public.settle_contacts b
    on b.phone = a.phone and b.company <> a.company and coalesce(b.memo, '') <> '회원가입 자동 등록'
 where a.memo = '회원가입 자동 등록' and a.phone is not null
 group by a.company, a.phone
 order by 1;

-- [지우기]
-- delete from public.settle_contacts a
--  where a.memo = '회원가입 자동 등록' and a.phone is not null
--    and exists (select 1 from public.settle_contacts b
--                 where b.phone = a.phone and b.company <> a.company and coalesce(b.memo, '') <> '회원가입 자동 등록')
-- returning a.company as 지운_상호, a.phone as 연락처;
