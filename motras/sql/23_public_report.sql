-- 발주처(현대모비스)에게 공유할 읽기전용 진행현황 리포트 링크.
-- 사업장 자체의 정보(주소·연락처·품목 수량·설치위치·네트워크 정보·사진)는 전부 보여주되,
-- 담당업체(총괄)·설치업체 이름과 최종수정자는 절대 반환하지 않는다.
-- 전부 스키마 변경(새 테이블/새 함수)만 포함하며, 기존 사업장 데이터 값은 전혀 건드리지 않는다.

create table if not exists report_links (
  id           bigint generated always as identity primary key,
  label        text,
  access_token text unique not null default gen_random_uuid()::text,
  created_at   timestamptz default now()
);
alter table report_links enable row level security;
-- 정책 없음 → anon 직접 접근 전면 차단, 아래 RPC로만 토큰 검증 후 조회

create or replace function is_report_token(p_token text)
returns boolean language sql stable security definer as $$
  select exists (select 1 from report_links where access_token = p_token);
$$;

-- 사업장 목록. installer_id/group_id, updated_by(최종수정자)는 의도적으로 컬럼 자체를 뺐다
-- (업체명·수정자명 노출 방지). 나머지 사업장 정보는 전부 그대로 반환.
create or replace function get_report_sites(p_token text)
returns table(
  id bigint, name text, status text, install_date date, note text,
  address text, site_contact_name text, site_contact_phone text, site_contact_email text,
  monitor_location text, monitor_pc_ip text, updated_at timestamptz
)
language sql stable security definer as $$
  select s.id, s.name, s.status, s.install_date, s.note,
         s.address, s.site_contact_name, s.site_contact_phone, s.site_contact_email,
         s.monitor_location, s.monitor_pc_ip, s.updated_at
  from sites s
  where is_report_token(p_token)
  order by s.id;
$$;

-- 품목별 예정/실제 수량 (업체 정보 없이 site_id로만 연결되는 테이블이라 그대로 반환)
create or replace function get_report_installations(p_token text)
returns setof installations
language sql stable security definer as $$
  select ins.* from installations ins where is_report_token(p_token);
$$;

-- 유닛별 설치위치·네트워크 정보 (+사진 경로)
create or replace function get_report_units(p_token text)
returns setof installation_units
language sql stable security definer as $$
  select u.* from installation_units u where is_report_token(p_token);
$$;

-- GST-502 등 기타 사진
create or replace function get_report_site_photos(p_token text)
returns setof site_photos
language sql stable security definer as $$
  select sp.* from site_photos sp where is_report_token(p_token);
$$;

-- 리포트 링크 1개 발급 (전체 사업장 공용, 하나만 발급).
insert into report_links (label) values ('현대모트라스 보고용');

-- 발급된 링크 확인용 (읽기 전용) — access_token 뒤에 붙여서 report.html?token=... 로 전달
select id, label, access_token from report_links;
