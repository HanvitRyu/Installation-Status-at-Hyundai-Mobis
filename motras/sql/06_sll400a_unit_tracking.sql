-- ============================================================
-- SLL-400A(D)도 GX-8200(B)처럼 "실제수량만큼 대수별 설치위치+사진" 입력이
-- 되도록 변경. (처음엔 GST-200N처럼 수량만 추적하기로 했었는데, 요청에 따라
-- GX-8200과 동일한 방식으로 변경함 — 네트워크 정보는 없음, 위치+사진만.)
--
-- 전제: 04_four_products_migration.sql 까지 실행된 상태.
-- Supabase SQL Editor 에서 이 파일 전체를 한 번만 실행하세요.
-- ============================================================

-- 1) installation_units.product 체크 제약조건에 'D' 추가
alter table installation_units drop constraint if exists installation_units_product_check;
alter table installation_units add constraint installation_units_product_check
  check (product in ('B','C','D'));

-- 2) save_installation_units RPC가 'D'도 받아들이도록 수정
create or replace function save_installation_units(
  p_token text, p_site_id bigint, p_product text, p_units jsonb
) returns void language plpgsql security definer as $$
declare
  v_photos jsonb;
begin
  if not can_edit_site(p_token, p_site_id) then
    raise exception '이 사업장을 수정할 권한이 없습니다';
  end if;
  if p_product not in ('B','C','D') then
    raise exception '수량별 상세 정보는 GX-8200/GX-8200 TCP/IP/SLL-400A 품목에만 입력할 수 있습니다';
  end if;

  select jsonb_object_agg(unit_no, photo_path) into v_photos
  from installation_units
  where site_id = p_site_id and product = p_product and photo_path is not null;

  delete from installation_units where site_id = p_site_id and product = p_product;

  insert into installation_units (site_id, product, unit_no, location, ip, mac_address, gateway, subnet_mask, host_ip)
  select
    p_site_id, p_product,
    (u->>'unit_no')::int,
    u->>'location', u->>'ip', u->>'mac_address', u->>'gateway', u->>'subnet_mask', u->>'host_ip'
  from jsonb_array_elements(p_units) as u;

  if v_photos is not null then
    update installation_units
    set photo_path = v_photos ->> unit_no::text
    where site_id = p_site_id and product = p_product
      and v_photos ? unit_no::text;
  end if;
end; $$;
