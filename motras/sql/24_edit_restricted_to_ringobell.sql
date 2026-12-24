-- ============================================================
-- 모비스 프로젝트와 동일하게, 수정(쓰기) 권한을 담당업체(총괄) '링고벨' 토큰
-- + 마스터로만 제한한다. (모트라스는 담당업체가 링고벨 하나뿐이라 결과적으로
-- "링고벨 또는 마스터만 수정 가능"이 된다.)
--
-- 조회(get_sites/get_installations/get_installation_units/list_installers)는
-- 기존과 동일하게 유지한다 — 설치업체(들)는 여전히 자기 담당 사업장 현황을
-- 볼 수 있고, 저장 버튼/입력란만 비활성화(읽기 전용)된다.
--
-- 바뀌는 점(can_edit_site 기준):
--   - 기존: 마스터 / 설치업체 자신 / 설치업체가 속한 담당업체 / 사업장에 직접
--     잠정 배정된 담당업체 — 이렇게 네 경로 모두 수정 가능했음.
--   - 변경: 마스터 / 담당업체 '링고벨' 토큰 두 경로만 수정 가능. 설치업체
--     자체 토큰으로는 더 이상 수정할 수 없음.
--
-- save_site/save_installation/save_installation_units/save_unit_photo/
-- add_site_photo/delete_site_photo 및 설치사진 Storage 정책(insert/update/
-- select/delete)이 전부 이 함수 하나를 거치므로, 이 함수만 바꾸면 전체에 반영됨.
-- Supabase SQL Editor 에서 이 파일 전체를 한 번만 실행하세요.
-- ============================================================

create or replace function can_edit_site(p_token text, p_site_id bigint)
returns boolean language sql stable as $$
  select
    exists (select 1 from app_admins where access_token = p_token)
    or exists (
      select 1 from sites s
      join installers i on i.id = s.installer_id
      join contractors g on g.id = i.group_id
      where s.id = p_site_id and g.access_token = p_token and g.name = '링고벨'
    )
    or exists (
      select 1 from sites s
      join contractors g on g.id = s.group_id
      where s.id = p_site_id and g.access_token = p_token and g.name = '링고벨'
    );
$$;
