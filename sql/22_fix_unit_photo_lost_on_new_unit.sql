-- 버그 수정: "실제수량"을 늘려서 새로 생긴 유닛 카드(아직 저장 전이라 installation_units에
-- 행이 없는 상태)에 사진부터 올리면, save_unit_photo가 UPDATE만 시도하다 대상 행이 없어서
-- 조용히 아무 일도 안 하고 끝났다. 그 뒤 "저장"을 누르면 그제서야 행이 새로 만들어지는데
-- 사진 연결 정보가 없어 사진이 유실됐다 (설치업체들이 겪은 문제).
--
-- 고침: 해당 unit_no 행이 아직 없으면 그 자리에서 만들어준다 (installation_units에 걸린
-- unique(site_id, product, unit_no) 제약을 이용한 upsert라 원자적이고 경합에도 안전하다).
-- 이후 "저장"을 누르면 기존 save_installation_units의 백업/복원 로직이 이 행의 photo_path를
-- 정상적으로 이어받는다. 기존 데이터는 전혀 건드리지 않는 순수 함수 로직 변경.
create or replace function save_unit_photo(
  p_token text, p_site_id bigint, p_product text, p_unit_no integer, p_photo_path text
) returns void language plpgsql security definer as $$
begin
  if not can_edit_site(p_token, p_site_id) then
    raise exception '이 사업장을 수정할 권한이 없습니다';
  end if;

  insert into installation_units (site_id, product, unit_no, photo_path)
  values (p_site_id, p_product, p_unit_no, p_photo_path)
  on conflict (site_id, product, unit_no)
  do update set photo_path = excluded.photo_path;
end; $$;
