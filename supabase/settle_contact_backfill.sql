-- =====================================================================
-- (한 번만, 원할 때만) 이미 승인된 셀러 중 '정산 거래처 연락처'에 없는 업체를 한꺼번에 추가 (2026-12-17)
-- settle_contact_auto.sql 을 먼저 실행한 뒤 실행하세요. 여러 번 실행해도 안전합니다.
--  - 같은 상호(띄어쓰기·영문 대소문자 무시)가 이미 있으면 추가하지 않고, 기존 연락처도 바꾸지 않습니다.
--  - 추가된 줄은 메모에 '회원가입 자동 등록' 이라고 남아 화면에 [회원가입] 표시가 붙습니다.
-- =====================================================================
insert into public.settle_contacts (company, phone, memo, updated_at)
select distinct on (public.settle_norm(p.company))
       trim(p.company), public.settle_phone(p.phone), '회원가입 자동 등록', now()
  from public.profiles p
 where p.role = 'seller'
   and p.status = 'approved'
   and trim(coalesce(p.company, '')) not in ('', '미등록')
   and not exists (select 1 from public.settle_contacts c
                    where public.settle_norm(c.company) = public.settle_norm(p.company))
   and (public.settle_phone(p.phone) is null
        or not exists (select 1 from public.settle_contacts c where c.phone = public.settle_phone(p.phone)))
 order by public.settle_norm(p.company), p.created_at
on conflict (company) do nothing;

-- 결과: 이번에 들어간(또는 예전에 자동으로 들어간) 업체 목록
select company as 상호, phone as 연락처 from public.settle_contacts
 where memo = '회원가입 자동 등록' order by company;
