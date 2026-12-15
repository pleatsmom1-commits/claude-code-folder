-- [재고 확인 없이 바로 접수] 로 들어온 엑셀 주문 표시 칸 (2026-12-15)
-- 관리자 주문 목록에 '재고확인 생략' 표시가 뜹니다. 여러 번 실행해도 안전합니다.
alter table public.orders add column if not exists stock_check_skipped boolean default false;
notify pgrst, 'reload schema';
