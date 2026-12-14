-- =====================================================================
-- 미상품화 재고도 (킵) 출고에 쓰기 (2026-12-14 대표님)
--  [출고확정] 때 상품화 재고에서 먼저 빼고, 모자란 만큼 미상품화 재고에서 뺍니다.
--  어디서 몇 개 뺐는지 order_stock_picks.qty_b 에 적어 두고, 되돌리기 때 원래대로 돌려 놓습니다.
--  여러 번 실행해도 안전합니다. (inventory_orders.sql 다음에 실행)
-- =====================================================================
alter table public.order_stock_picks add column if not exists qty_b integer not null default 0;

create or replace function public.inventory_pick(p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    v_item  jsonb;
    v_prod  public.products;
    v_inv   public.inventory;
    v_qty   integer;
    v_a     integer;
    v_b     integer;
    v_count integer := 0;
begin
    if not public.is_admin() then
        raise exception '관리자만 출고확정할 수 있습니다.' using errcode = '42501';
    end if;
    for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
        if exists (select 1 from public.order_stock_picks where order_id = v_item->>'order_id') then continue; end if;
        v_qty := (v_item->>'qty')::int;
        if v_qty is null or v_qty <= 0 then continue; end if;
        select * into v_prod from public.products where id = (v_item->>'product_id')::bigint;
        select * into v_inv from public.inventory where product_id = v_prod.id;
        v_a := least(v_qty, greatest(coalesce(v_inv.qty_a, 0), 0));   -- 상품화 먼저
        v_b := v_qty - v_a;                                            -- 모자란 만큼 미상품화 (모자라면 inventory_move 가 전체 취소)
        perform public.inventory_move(v_prod.id, '출고', -v_a, -v_b, 0,
            '주문 ' || coalesce(v_item->>'note', v_item->>'order_id') || case when v_b > 0 then ' (미상품화 ' || v_b || '개)' else '' end);
        insert into public.order_stock_picks (order_id, product_id, company, qty, qty_b)
        values (v_item->>'order_id', v_prod.id, v_prod.company, v_qty, v_b);
        v_count := v_count + 1;
    end loop;
    return v_count;
end $$;

-- 출고확정 되돌리기: 빠졌던 곳(상품화·미상품화)으로 돌려 놓음
create or replace function public.inventory_unpick(p_order_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_pick public.order_stock_picks;
begin
    if not public.is_admin() then
        raise exception '관리자만 되돌릴 수 있습니다.' using errcode = '42501';
    end if;
    delete from public.order_stock_picks where order_id = p_order_id returning * into v_pick;
    if not found then return false; end if;
    perform public.inventory_move(v_pick.product_id, '출고', v_pick.qty - coalesce(v_pick.qty_b, 0), coalesce(v_pick.qty_b, 0), 0,
        '출고확정 되돌림 (주문 ' || p_order_id || ')');
    return true;
end $$;

revoke all on function public.inventory_pick(jsonb) from public, anon;
revoke all on function public.inventory_unpick(text) from public, anon;
grant execute on function public.inventory_pick(jsonb) to authenticated;
grant execute on function public.inventory_unpick(text) to authenticated;

notify pgrst, 'reload schema';
