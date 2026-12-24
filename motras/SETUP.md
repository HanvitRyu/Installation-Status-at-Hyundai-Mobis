# 현대모트라스 설치현황 — 초기 세팅 절차

모비스 프로젝트와 완전히 동일한 구조(담당업체→설치업체→사업장 2단계 권한,
품목별 설치 진행상황 추적)를 그대로 재사용한다. 차이는 담당업체가 "링고벨"
한 곳뿐이라는 것, 사업장이 12곳뿐이라는 것, 품목이 4종(A=GST-200N,
D=SLL-400A, B=GX-8200, C=GX-8200 TCP/IP)이라는 것.

## 절차

1. **Supabase 새 프로젝트 생성** (supabase.com, 무료 티어로 충분. 리전은
   모비스와 동일하게 ap-northeast-2 권장)

2. **SQL Editor에서 순서대로 실행** (각각 전체 복붙 → Run):
   1. `sql/01_schema.sql` — 테이블/RLS/RPC
   2. `sql/02_seed_motras.sql` — 마스터/링고벨/설치업체 placeholder 3곳
   3. `sql/19_installation_unit_photos.sql` — 사진 업로드 기능
   4. `sql/22_fix_unit_photo_lost_on_new_unit.sql` — 사진 유실 방지 수정
   5. `sql/23_public_report.sql` — 발주처 공유용 읽기전용 리포트 링크
   6. `sql/24_edit_restricted_to_ringobell.sql` — 수정 권한 링고벨/마스터로 제한
   7. `sql/03_real_site_data.sql` — 사업장 12곳 실제 데이터 (실제 담당자 PII
      포함이라 git에는 올리지 않음, 로컬 파일로만 보관)
   8. `sql/04_four_products_migration.sql` — 품목 4종(A/D/B/C) 반영
   9. `sql/05_planned_quantities.sql` — 사업장별 품목 예정수량 반영
   10. `sql/06_sll400a_unit_tracking.sql` — SLL-400A(D)도 GX-8200(B)처럼
       대수별 설치위치+사진 추적되도록 반영

3. **`js/config.js` 교체**: 새 프로젝트의 Project Settings → API 에서
   `SUPABASE_URL`, `anon public` 키를 복사해서 `REPLACE_ME` 부분 채우기.

4. **GitHub Pages 배포**: 새 저장소(또는 모비스 저장소 내 새 경로)에 push.

5. **확인**: 마스터 토큰(`?token=...`)으로 접속해서 사업장 12개, 설치업체
   배정, 품목 진행상황이 정상 표시되는지 확인.

## 비고

- 설치업체 실제 업체명이 정해지면: `update installers set name = '실제업체명' where name = '설치업체1';`
- 모비스처럼 `.env`/`backups/` 는 git에 올리지 않는다 (개인정보·service_role 키 포함).
