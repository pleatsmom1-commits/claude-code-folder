-- =====================================================================
-- 밤낮딜리버리 - 접수완료 안 누른 주문 알림 문자 (2026-12-14 대표님 요청)
-- Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 [Run] 하세요. (여러 번 실행해도 안전합니다)
-- (schema.sql, order_hidden.sql 을 먼저 실행한 상태여야 합니다.)
--  - 오늘 오전 7시(한국시간) 전에 들어왔는데 아직 '접수대기'인 주문 수를 알려 주는 함수입니다.
--  - 사이트 서버(Cloudflare)가 오후 1시부터 30분마다 이 함수를 불러, 1건이라도 있으면 대표님께 문자를 보냅니다.
--  - 손님·업체 이름은 돌려주지 않고 '건수·업체 수·가장 오래된 접수시간'만 돌려줍니다. (데이터를 바꾸지 않습니다)
--  - 관리자가 [숨기기] 한 주문, 14일보다 오래된 주문은 세지 않습니다.
-- =====================================================================

create or replace function public.pending_accept_summary()
returns json
language sql
stable
security definer
set search_path = public
as $$
    with base as (
        select o.seller_company, o.created_at
        from public.orders o
        where o.status = '접수대기'
          and o.created_at < (date_trunc('day', now() at time zone 'Asia/Seoul') + interval '7 hours') at time zone 'Asia/Seoul'
          and o.created_at >= now() - interval '14 days'
          and not exists (select 1 from public.admin_hidden_orders h where h.order_id = o.id)
    )
    select json_build_object(
        'count', (select count(*) from base),
        'companies', (select count(distinct replace(lower(coalesce(seller_company, '')), ' ', '')) from base),
        'oldest', (select to_char(min(created_at) at time zone 'Asia/Seoul', 'MM/DD HH24:MI') from base)
    );
$$;

revoke all on function public.pending_accept_summary() from public;
grant execute on function public.pending_accept_summary() to anon, authenticated;

notify pgrst, 'reload schema';
