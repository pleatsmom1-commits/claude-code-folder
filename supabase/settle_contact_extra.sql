-- =====================================================================
-- 밤낮딜리버리 - 정산 거래처 '추가 연락처' 칸
--  [정산서 발송] 탭 > 정산 거래처 연락처 표에 '추가 연락처' 칸을 만듭니다.
--  여기 적은 번호(여러 개는 쉼표로)에도 정산서 알림톡·공지/독촉 문자가 함께 갑니다.
--  Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 [Run] 하세요. 여러 번 실행해도 안전합니다.
-- =====================================================================
alter table public.settle_contacts add column if not exists phone2 text;   -- 숫자만, 여러 개면 쉼표로 (예: 01012345678,01022223333)
comment on column public.settle_contacts.phone2 is '추가 연락처 (정산서·문자를 함께 받는 번호, 쉼표로 구분)';

-- 확인: 아래 결과가 나오면 성공
select count(*) as 거래처수, count(phone2) as 추가연락처_있는곳 from public.settle_contacts;
