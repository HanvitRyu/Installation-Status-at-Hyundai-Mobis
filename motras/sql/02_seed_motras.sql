-- ============================================================
-- 현대모트라스 초기 시드 데이터
-- 01_schema.sql 실행 후 이 파일을 실행하세요.
--
-- 모비스와 달리 담당업체(총괄)는 "링고벨" 한 곳뿐이다.
-- 설치업체는 아직 실제 업체명이 정해지지 않아 placeholder 3곳을 만들어두고,
-- 화면(마스터 토큰)에서 사업장별로 선택/배정할 수 있게 한다.
-- 실제 업체명이 정해지면 아래처럼 UPDATE로 이름만 바꾸면 된다(모비스 15번
-- 스크립트와 동일한 방식):
--   update installers set name = '실제업체명' where name = '설치업체1';
--
-- 사업장(sites) 12곳은 아직 이 스크립트에 포함하지 않았다 — 실제 데이터
-- (사업장명/현장 담당자/연락처/모니터링 PC 정보)를 다시 받은 뒤 별도
-- 03_real_site_data.sql 로 추가할 예정.
-- ============================================================

-- 마스터 관리자 1명 (토큰 자동 발급)
insert into app_admins (name) values ('마스터');

-- 담당업체(총괄) — 링고벨 한 곳뿐
insert into contractors (name) values ('링고벨');

-- 설치업체 placeholder 3곳 (전부 링고벨 소속)
insert into installers (name, group_id)
values
  ('설치업체1', (select id from contractors where name = '링고벨')),
  ('설치업체2', (select id from contractors where name = '링고벨')),
  ('설치업체3', (select id from contractors where name = '링고벨'));

-- 발급된 토큰 확인 (이 값으로 링크를 만든다)
select name, access_token from app_admins;
select name, access_token from contractors;
select i.id, i.name, g.name as group_name, i.access_token
from installers i join contractors g on g.id = i.group_id
order by i.id;
