-- =====================================================================
-- 밤낮딜리버리 - 접수완료 전 [접수순서 바꾸기] (대표님 요청 2026-12-29)
-- Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 [Run] 하세요. (여러 번 실행해도 안전합니다)
-- (schema.sql, order_combine.sql 을 먼저 실행한 상태여야 합니다)
--
--  한 업체(셀러)의 [접수대기] 주문끼리 순서를 바꿉니다.
--   - 그 주문들이 이미 가진 번호(NO. / 셀러 #)를 새 순서대로 다시 나눠 줍니다.
--     → 다른 업체 주문의 번호·위치는 그대로, 새 번호도 생기지 않습니다.
--   - 합배송(같은 번호로 묶인 상품)은 한 덩어리로 같이 움직입니다.
--   - 접수시간(created_at)은 바뀌지 않습니다.
--  할 수 있는 사람: 관리자 = 모든 업체 / 셀러 = 내 주문만
--  막는 경우: 접수완료·출고완료 상품이 섞인 주문, 다른 업체 주문이 섞인 경우
-- =====================================================================

create or replace function public.reorder_pending_orders(p_seller uuid, p_order_nos bigint[])
returns setof public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_n integer;
    v_found integer;
    v_slots bigint[];
    v_seller_slots integer[];
begin
    if not (public.is_admin() or (v_uid is not null and v_uid = p_seller and public.is_approved_seller())) then
        raise exception '내 주문만 순서를 바꿀 수 있습니다.' using errcode = '42501';
    end if;

    v_n := coalesce(array_length(p_order_nos, 1), 0);
    if v_n < 2 then
        raise exception '순서를 바꿀 주문이 2개 이상이어야 합니다.' using errcode = 'P0001';
    end if;
    if exists (select 1 from unnest(p_order_nos) x where x is null)
       or (select count(distinct x) from unnest(p_order_nos) x) <> v_n then
        raise exception '잘못된 요청입니다.' using errcode = '22023';
    end if;

    -- 바꾸는 동안 다른 사람이 접수완료하지 못하게 잠급니다.
    perform 1 from public.orders where order_no = any(p_order_nos) for update;

    select count(distinct order_no) into v_found from public.orders where order_no = any(p_order_nos);
    if v_found <> v_n then
        raise exception '찾을 수 없는 주문이 있습니다. 새로고침 후 다시 해주세요.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.orders where order_no = any(p_order_nos) and seller_id is distinct from p_seller) then
        raise exception '다른 업체의 주문이 섞여 있어 순서를 바꿀 수 없습니다.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.orders where order_no = any(p_order_nos)
               and (coalesce(status, '접수대기') <> '접수대기' or coalesce(ship_status, '미출고') = '출고완료')) then
        raise exception '이미 접수완료(또는 출고)된 주문이 있어 순서를 바꿀 수 없습니다. 새로고침 후 다시 해주세요.' using errcode = 'P0001';
    end if;

    -- 지금 가진 번호들 (작은 번호 = 먼저 접수)
    select array_agg(order_no order by order_no) into v_slots
    from (select distinct order_no from public.orders where order_no = any(p_order_nos)) s;
    -- 셀러 화면 번호: 모든 주문에 있을 때만 같이 나눠 줍니다.
    select case when count(sno) = v_n then array_agg(sno order by sno) end into v_seller_slots
    from (select order_no, min(seller_order_no) as sno from public.orders
          where order_no = any(p_order_nos) group by order_no) s;

    perform set_config('bamnat.renumber', 'on', true);
    -- 한 번에 바꿉니다 (p_order_nos 의 i번째 주문 → i번째로 작은 번호)
    update public.orders o
       set order_no = m.new_no,
           seller_order_no = coalesce(m.new_sno, o.seller_order_no)
      from (select a.old_no, v_slots[a.i] as new_no, v_seller_slots[a.i] as new_sno
            from unnest(p_order_nos) with ordinality as a(old_no, i)) m
     where o.order_no = m.old_no
       and (o.order_no is distinct from m.new_no or o.seller_order_no is distinct from coalesce(m.new_sno, o.seller_order_no));
    perform set_config('bamnat.renumber', '', true);

    return query select * from public.orders where order_no = any(v_slots);
end;
$$;

revoke all on function public.reorder_pending_orders(uuid, bigint[]) from public, anon;
grant execute on function public.reorder_pending_orders(uuid, bigint[]) to authenticated;

notify pgrst, 'reload schema';
