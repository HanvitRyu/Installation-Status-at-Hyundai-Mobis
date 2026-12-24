-- ============================================================
-- 품목을 3종 → 4종으로 확장 (이미 01~03번까지 실행해둔 프로젝트용 마이그레이션).
-- 모트라스는 모비스와 달리 품목이 4종입니다:
--   A = GST-200N   (수량만 추적, 대수별 위치 입력 없음)
--   D = SLL-400A   (수량만 추적, 대수별 위치 입력 없음)
--   B = GX-8200        (기존과 동일 — 대수별 설치위치 입력)
--   C = GX-8200 TCP/IP (기존과 동일 — 대수별 설치위치+네트워크 정보 입력)
--
-- Supabase SQL Editor 에서 이 파일 전체를 한 번만 실행하세요.
-- ============================================================

-- 1) product 체크 제약조건에 'D' 추가
alter table installations drop constraint if exists installations_product_check;
alter table installations add constraint installations_product_check
  check (product in ('A','D','B','C'));

-- 2) 이미 생성된 12개 사업장에 'D'(SLL-400A) 품목 행 추가 (예정수량 0으로 초기화)
insert into installations (site_id, product, planned_qty)
select s.id, 'D', 0
from sites s
where not exists (
  select 1 from installations i where i.site_id = s.id and i.product = 'D'
);

-- 확인용
select site_id, product, planned_qty from installations order by site_id, product;
