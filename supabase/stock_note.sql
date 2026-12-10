-- =====================================================================
-- 밤낮딜리버리 - 재고표 "셀러에게 보이는 메모" 칸
-- Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 [Run] 하세요. 여러 번 실행해도 안전합니다.
-- (inventory.sql 을 먼저 실행한 상태여야 합니다.)
--
--  - inventory.seller_note : 관리자가 상품 줄마다 적는 메모. 그 상품의 셀러도 재고표에서 봅니다(읽기만).
--    (예전부터 있던 inventory.memo 는 최종재고 엑셀용 내부 메모라 셀러에게 보이지 않게 그대로 둡니다)
--  - 메모는 관리자만 아래 함수(inventory_set_note)로 바꿀 수 있습니다. 수량은 바뀌지 않고 재고 기록에도 남지 않습니다.
-- =====================================================================

alter table public.inventory add column if not exists seller_note text not null default '';
alter table public.inventory add column if not exists seller_note_at timestamptz;

create or replace function public.inventory_set_note(p_product_id bigint, p_note text)
returns public.inventory
language plpgsql
security definer
set search_path = public
as $$
declare
    v_prod public.products;
    v_inv  public.inventory;
    v_note text := left(btrim(coalesce(p_note, '')), 500);
begin
    if not public.is_admin() then
        raise exception '관리자만 메모를 적을 수 있습니다.' using errcode = '42501';
    end if;
    select * into v_prod from public.products where id = p_product_id;
    if not found or v_prod.deleted_at is not null then
        raise exception '상품을 찾을 수 없습니다. (삭제된 상품일 수 있습니다)';
    end if;

    insert into public.inventory (product_id, company) values (p_product_id, v_prod.company)
    on conflict (product_id) do nothing;

    update public.inventory set
        seller_note = v_note,
        seller_note_at = case when v_note = '' then null else now() end
    where product_id = p_product_id
    returning * into v_inv;
    return v_inv;
end $$;

revoke all on function public.inventory_set_note(bigint, text) from public, anon;
grant execute on function public.inventory_set_note(bigint, text) to authenticated;

notify pgrst, 'reload schema';
