(function () {
  "use strict";

  // 발주처(현대모비스)에게 공유하는 읽기전용 진행현황 보고 페이지.
  // index.html/app.js와 완전히 분리된 별도 페이지 — 담당업체/설치업체 이름은 어디에도
  // 불러오지도 표시하지도 않는다 (get_report_* RPC 자체가 그 컬럼들을 아예 반환하지 않음).

  var supabase = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);

  var params = new URLSearchParams(window.location.search);
  var token = params.get("token") || "";
  var PHOTO_BUCKET = "installation-photos";

  var state = {
    sites: [],
    installBysite: {},   // site_id -> { A: row, D: row, B: row, C: row }
    unitsBysite: {},     // site_id -> { D: [...], B: [...], C: [...] }
    sitePhotosBySite: {},
    installDateSort: null
  };

  var PRODUCTS = ["A", "D", "B", "C"];
  var PRODUCT_INFO = {
    A: { label: "GST-200N" },
    D: { label: "SLL-400A" },
    B: { label: "GX-8200" },
    C: { label: "GX-8200 TCP/IP" }
  };
  var UNIT_FIELDS = {
    D: [{ key: "location", label: "설치위치", fullWidth: true }],
    B: [{ key: "location", label: "설치위치", fullWidth: true }],
    C: [
      { key: "location", label: "설치위치", fullWidth: true },
      { key: "mac_address", label: "MAC주소" },
      { key: "ip", label: "IP" },
      { key: "gateway", label: "게이트웨이" },
      { key: "subnet_mask", label: "서브넷마스크" },
      { key: "host_ip", label: "호스트IP" }
    ]
  };

  var el = {
    identityBadge: document.getElementById("identity-badge"),
    statTotal: document.getElementById("stat-total"),
    statDone: document.getElementById("stat-done"),
    statPercent: document.getElementById("stat-percent"),
    search: document.getElementById("search-input"),
    filterStatus: document.getElementById("filter-status"),
    sortInstallDateBtn: document.getElementById("sort-install-date"),
    tbody: document.getElementById("sites-tbody"),
    tfootCount: document.getElementById("tfoot-count"),
    tfootA: document.getElementById("tfoot-a"),
    tfootD: document.getElementById("tfoot-d"),
    tfootB: document.getElementById("tfoot-b"),
    tfootC: document.getElementById("tfoot-c"),
    modal: document.getElementById("detail-modal"),
    modalClose: document.getElementById("modal-close"),
    detailTitle: document.getElementById("detail-title"),
    siteInfo: document.getElementById("detail-site-info"),
    productTbody: document.getElementById("product-tbody"),
    dUnitsList: document.getElementById("d-units-list"),
    bUnitsList: document.getElementById("b-units-list"),
    cUnitsList: document.getElementById("c-units-list"),
    sitePhotosList: document.getElementById("site-photos-list"),
    detailMeta: document.getElementById("detail-meta")
  };
  var UNIT_LISTS = { D: el.dUnitsList, B: el.bUnitsList, C: el.cUnitsList };

  function esc(v) {
    if (v === null || v === undefined) return "";
    return String(v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function statusBadgeClass(status) {
    if (status === "완료") return "st-done";
    if (status === "설치예정") return "st-scheduled";
    return "st-none";
  }

  function formatDateTime(iso) {
    if (!iso) return "-";
    var d = new Date(iso);
    return d.toLocaleString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  // 비공개 버킷 사진을 다운로드해서 objectURL로 바꿔준다. 세션 내 캐시.
  var photoUrlCache = {};
  function getPhotoUrl(path) {
    if (photoUrlCache[path]) return Promise.resolve(photoUrlCache[path]);
    return supabase.storage.from(PHOTO_BUCKET).download(path).then(function (res) {
      if (res.error || !res.data) return null;
      var url = URL.createObjectURL(res.data);
      photoUrlCache[path] = url;
      return url;
    }).catch(function () { return null; });
  }

  function hydratePhotoThumbnails(container) {
    container.querySelectorAll("[data-photo-path]").forEach(function (wrap) {
      var path = wrap.getAttribute("data-photo-path");
      var img = wrap.querySelector("img");
      if (!path || !img || img.src) return;
      getPhotoUrl(path).then(function (url) { if (url) img.src = url; });
    });
  }

  // ---------- load ----------
  async function loadAll() {
    var results = await Promise.all([
      supabase.rpc("get_report_sites", { p_token: token }),
      supabase.rpc("get_report_installations", { p_token: token }),
      supabase.rpc("get_report_units", { p_token: token }),
      supabase.rpc("get_report_site_photos", { p_token: token })
    ]);
    var sitesRes = results[0], instRes = results[1], unitsRes = results[2], sitePhotosRes = results[3];
    if (sitesRes.error) throw sitesRes.error;
    if (instRes.error) throw instRes.error;
    if (unitsRes.error) throw unitsRes.error;
    if (sitePhotosRes.error) throw sitePhotosRes.error;

    state.sites = (sitesRes.data || []).slice().sort(function (a, b) { return a.id - b.id; });

    state.installBysite = {};
    (instRes.data || []).forEach(function (row) {
      if (!state.installBysite[row.site_id]) state.installBysite[row.site_id] = {};
      state.installBysite[row.site_id][row.product] = row;
    });

    state.unitsBysite = {};
    (unitsRes.data || []).forEach(function (row) {
      if (!state.unitsBysite[row.site_id]) state.unitsBysite[row.site_id] = { D: [], B: [], C: [] };
      state.unitsBysite[row.site_id][row.product].push(row);
    });

    state.sitePhotosBySite = {};
    (sitePhotosRes.data || []).forEach(function (row) {
      if (!state.sitePhotosBySite[row.site_id]) state.sitePhotosBySite[row.site_id] = [];
      state.sitePhotosBySite[row.site_id].push(row);
    });
  }

  // ---------- render ----------
  function renderIdentity() {
    if (state.sites.length) {
      el.identityBadge.textContent = "읽기전용 보고 링크로 접속 중";
      el.identityBadge.className = "identity-badge is-contractor";
    } else {
      el.identityBadge.textContent = "접속 권한 없음 (유효한 보고 링크로 접속해주세요)";
      el.identityBadge.className = "identity-badge";
    }
  }

  function renderStats() {
    var total = state.sites.length;
    var done = state.sites.filter(function (s) { return s.status === "완료"; }).length;
    var pct = total ? Math.round((done / total) * 100) : 0;
    el.statTotal.textContent = total;
    el.statDone.textContent = done;
    el.statPercent.textContent = pct + "%";
  }

  function qtyCellHtml(inst) {
    if (!inst) return '<span class="qty-cell">- / -</span>';
    var planned = inst.planned_qty != null ? inst.planned_qty : 0;
    var actual = inst.actual_qty;
    var cls = "qty-cell";
    if (actual !== null && actual !== undefined) cls += actual >= planned ? " met" : " under";
    return '<span class="' + cls + '">' + planned + '<span class="sep">/</span><span class="actual">' + (actual === null || actual === undefined ? "-" : actual) + '</span></span>';
  }

  function updateSortButton() {
    var btn = el.sortInstallDateBtn;
    if (state.installDateSort === "asc") { btn.textContent = "▲"; btn.title = "설치일 빠른순 정렬 중 (클릭 시 늦은순)"; btn.classList.add("active"); }
    else if (state.installDateSort === "desc") { btn.textContent = "▼"; btn.title = "설치일 늦은순 정렬 중 (클릭 시 빠른순)"; btn.classList.add("active"); }
    else { btn.textContent = "↕"; btn.title = "설치일 빠른순 정렬"; btn.classList.remove("active"); }
  }

  function getFilteredSites() {
    var q = el.search.value.trim().toLowerCase();
    var statusFilter = el.filterStatus.value;
    var list = state.sites.filter(function (s) {
      if (statusFilter && s.status !== statusFilter) return false;
      if (q && s.name.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    if (state.installDateSort) {
      var dir = state.installDateSort === "asc" ? 1 : -1;
      list = list.slice().sort(function (a, b) {
        if (!a.install_date && !b.install_date) return 0;
        if (!a.install_date) return 1;
        if (!b.install_date) return -1;
        return a.install_date < b.install_date ? -dir : a.install_date > b.install_date ? dir : 0;
      });
    }
    return list;
  }

  function renderTable() {
    var filtered = getFilteredSites();
    renderStats();
    renderQuantityTotals(filtered);

    if (!filtered.length) {
      var msg = state.sites.length ? "조건에 맞는 사업장이 없습니다." : "조회 가능한 사업장이 없습니다.";
      el.tbody.innerHTML = '<tr class="empty-row"><td colspan="8">' + msg + "</td></tr>";
      return;
    }

    el.tbody.innerHTML = filtered.map(function (s, i) {
      var inst = state.installBysite[s.id] || {};
      return (
        '<tr data-site-id="' + s.id + '">' +
        "<td>" + (i + 1) + "</td>" +
        "<td>" + esc(s.name) + "</td>" +
        '<td><span class="status-badge ' + statusBadgeClass(s.status) + '">' + esc(s.status || "미착수") + "</span></td>" +
        "<td>" + qtyCellHtml(inst.A) + "</td>" +
        "<td>" + qtyCellHtml(inst.D) + "</td>" +
        "<td>" + qtyCellHtml(inst.B) + "</td>" +
        "<td>" + qtyCellHtml(inst.C) + "</td>" +
        "<td>" + esc(s.install_date || "-") + "</td>" +
        "</tr>"
      );
    }).join("");
  }

  function renderQuantityTotals(filtered) {
    var list = filtered || state.sites;
    var sums = { A: { planned_qty: 0, actual_qty: 0 }, D: { planned_qty: 0, actual_qty: 0 }, B: { planned_qty: 0, actual_qty: 0 }, C: { planned_qty: 0, actual_qty: 0 } };
    list.forEach(function (s) {
      var inst = state.installBysite[s.id] || {};
      PRODUCTS.forEach(function (p) {
        var row = inst[p];
        if (!row) return;
        sums[p].planned_qty += row.planned_qty || 0;
        if (row.actual_qty != null) sums[p].actual_qty += row.actual_qty;
      });
    });
    el.tfootCount.textContent = list.length;
    el.tfootA.innerHTML = qtyCellHtml(sums.A);
    el.tfootD.innerHTML = qtyCellHtml(sums.D);
    el.tfootB.innerHTML = qtyCellHtml(sums.B);
    el.tfootC.innerHTML = qtyCellHtml(sums.C);
  }

  // ---------- 사업장 상세 (읽기전용) ----------
  function renderSiteInfo(site) {
    var rows = [
      ["주소", site.address],
      ["모니터링 PC", [site.monitor_location, site.monitor_pc_ip].filter(Boolean).join(" / ")],
      ["현장 담당자", [site.site_contact_name, site.site_contact_phone].filter(Boolean).join(" · ")],
      ["담당자 이메일", site.site_contact_email]
    ].filter(function (r) { return r[1]; });
    el.siteInfo.classList.toggle("hidden", rows.length === 0);
    el.siteInfo.innerHTML = rows.map(function (r) {
      return '<div class="site-info-item"><span class="site-info-label">' + esc(r[0]) + '</span><span class="site-info-value">' + esc(r[1]) + "</span></div>";
    }).join("");
  }

  function buildUnitGroupHtml(product, n, values) {
    var fields = UNIT_FIELDS[product];
    var wideFields = fields.filter(function (f) { return f.fullWidth; });
    var narrowFields = fields.filter(function (f) { return !f.fullWidth; });
    var fieldToHtml = function (f) {
      return '<label>' + esc(f.label) + '<input type="text" value="' + esc(values[f.key] || "") + '" disabled></label>';
    };
    var wideHtml = wideFields.map(fieldToHtml).join("");
    var narrowHtml = narrowFields.length ? '<div class="unit-fields-narrow">' + narrowFields.map(fieldToHtml).join("") + "</div>" : "";
    var photoHtml = values.photo_path
      ? '<span class="unit-photo" data-photo-path="' + esc(values.photo_path) + '"><img class="unit-photo-thumb" alt="설치사진"></span>'
      : "";
    return (
      '<div class="network-unit-group" data-unit-no="' + n + '">' +
      '<div class="unit-label">' + esc(PRODUCT_INFO[product].label) + " " + n + "번째" + photoHtml + "</div>" +
      '<div class="unit-fields-wide">' + wideHtml + "</div>" + narrowHtml + "</div>"
    );
  }

  function renderUnits(product, siteId) {
    var container = UNIT_LISTS[product];
    var units = ((state.unitsBysite[siteId] || {})[product] || []).slice().sort(function (a, b) { return a.unit_no - b.unit_no; });
    if (!units.length) {
      container.innerHTML = '<p class="network-units-empty">등록된 ' + esc(PRODUCT_INFO[product].label) + ' 설치위치 정보가 없습니다.</p>';
      return;
    }
    container.innerHTML = units.map(function (u) { return buildUnitGroupHtml(product, u.unit_no, u); }).join("");
    hydratePhotoThumbnails(container);
  }

  var MAX_SITE_PHOTOS = 5;
  function renderSitePhotos(siteId) {
    var list = (state.sitePhotosBySite[siteId] || []).slice().sort(function (a, b) { return a.id - b.id; });
    if (!list.length) {
      el.sitePhotosList.innerHTML = '<p class="network-units-empty">등록된 사진이 없습니다.</p>';
      return;
    }
    el.sitePhotosList.innerHTML =
      '<div class="site-photos-grid">' + list.map(function (p) {
        return '<div class="site-photo-item" data-photo-path="' + esc(p.photo_path) + '"><img class="site-photo-thumb" alt="사진"></div>';
      }).join("") + "</div>" +
      '<p class="site-photos-count">' + list.length + " / " + MAX_SITE_PHOTOS + "장</p>";
    hydratePhotoThumbnails(el.sitePhotosList);
  }

  function openDetail(siteId) {
    var site = state.sites.find(function (s) { return s.id === siteId; });
    if (!site) return;

    el.detailTitle.textContent = site.name;
    renderSiteInfo(site);

    var inst = state.installBysite[siteId] || {};
    el.productTbody.innerHTML = PRODUCTS.map(function (p) {
      var row = inst[p] || { planned_qty: 0, actual_qty: null };
      return (
        "<tr>" +
        "<td><strong>" + esc(PRODUCT_INFO[p].label) + "</strong></td>" +
        "<td>" + (row.planned_qty != null ? row.planned_qty : 0) + "</td>" +
        "<td>" + (row.actual_qty ?? "-") + "</td>" +
        "</tr>"
      );
    }).join("");

    renderUnits("D", siteId);
    renderUnits("B", siteId);
    renderUnits("C", siteId);
    renderSitePhotos(siteId);

    el.detailMeta.textContent = site.updated_at ? "최종 수정: " + formatDateTime(site.updated_at) : "아직 수정 기록이 없습니다.";

    el.modal.classList.remove("hidden");
  }

  function closeDetail() { el.modal.classList.add("hidden"); }

  // ---------- events ----------
  function bindEvents() {
    el.search.addEventListener("input", renderTable);
    el.filterStatus.addEventListener("change", renderTable);
    el.sortInstallDateBtn.addEventListener("click", function () {
      state.installDateSort = state.installDateSort === "asc" ? "desc" : state.installDateSort === "desc" ? null : "asc";
      updateSortButton();
      renderTable();
    });
    el.tbody.addEventListener("click", function (e) {
      var tr = e.target.closest("tr[data-site-id]");
      if (!tr) return;
      openDetail(parseInt(tr.getAttribute("data-site-id"), 10));
    });
    el.modalClose.addEventListener("click", closeDetail);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !el.modal.classList.contains("hidden")) closeDetail();
    });

    // 사진 썸네일 클릭 시 새 탭에서 원본 크기로 열기
    [el.dUnitsList, el.bUnitsList, el.cUnitsList, el.sitePhotosList].forEach(function (list) {
      list.addEventListener("click", function (e) {
        var thumb = e.target.closest(".unit-photo-thumb, .site-photo-thumb");
        if (thumb && thumb.getAttribute("src")) window.open(thumb.src, "_blank");
      });
    });
  }

  // ---------- init ----------
  async function init() {
    bindEvents();
    el.tbody.innerHTML = '<tr class="empty-row"><td colspan="8">불러오는 중...</td></tr>';
    try {
      await loadAll();
      renderIdentity();
      renderTable();
    } catch (e) {
      el.tbody.innerHTML = '<tr class="empty-row"><td colspan="8">데이터를 불러오지 못했습니다: ' + esc(e.message || e) + "</td></tr>";
      console.error(e);
    }
  }

  init();
})();
