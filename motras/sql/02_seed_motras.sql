-- ============================================================
-- 현대모트라스 초기 시드 데이터
-- 01_schema.sql 실행 후 이 파일을 실행하세요.
--
-- 모비스와 달리 담당업체(총괄)는 "링고벨" 한 곳뿐이다.
-- 설치업체는 링고벨/예스아이엔티/벨플러스 3곳.
--
-- 사업장(sites) 12곳은 아직 이 스크립트에 포함하지 않았다 — 실제 데이터
-- (사업장명/현장 담당자/연락처/모니터링 PC 정보)를 다시 받은 뒤 별도
-- 03_real_site_data.sql 로 추가할 예정.
-- ============================================================

-- 마스터 관리자 1명 (토큰 자동 발급)
insert into app_admins (name) values ('마스터');

-- 담당업체(총괄) — 링고벨 한 곳뿐
insert into contractors (name) values ('링고벨');

-- 설치업체 3곳 (전부 링고벨 소속)
insert into installers (name, group_id)
values
  ('링고벨', (select id from contractors where name = '링고벨')),
  ('예스아이엔티', (select id from contractors where name = '링고벨')),
  ('벨플러스', (select id from contractors where name = '링고벨'));

-- 발급된 토큰 확인 (이 값으로 링크를 만든다)
select name, access_token from app_admins;
select name, access_token from contractors;
select i.id, i.name, g.name as group_name, i.access_token
from installers i join contractors g on g.id = i.group_id
order by i.id;
