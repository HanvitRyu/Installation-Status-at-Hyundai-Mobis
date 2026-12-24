(function () {
  "use strict";

  var supabase = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);

  var params = new URLSearchParams(window.location.search);
  var token = params.get("token") || "";

  var state = {
    // isAdmin: 마스터. installerId/installerName: 설치업체로 접속. groupId/groupName: 담당업체(총괄)로 접속
    // (설치업체 토큰이면 installerId/groupId 둘 다 채워짐 — 자기 소속 그룹도 알 수 있게)
    identity: { isAdmin: false, installerId: null, installerName: null, groupId: null, groupName: null },
    sites: [],                 // [{id,name,installer_id,status,install_date,manager_name,note,updated_by,updated_at}]
    installBysite: {},         // site_id -> { A: row, D: row, B: row, C: row }
    unitsBysite: {},           // site_id -> { D: [{unit_no,location}], B: [{unit_no,location}], C: [{unit_no,location,ip,gateway,subnet_mask,host_ip}] }
    installersById: {},        // installer_id -> { name, group_id, group_name }
    installersList: [],        // [{id,name,group_id,group_name}]
    groupsList: [],            // [{id,name}] (installersList에서 유도)
    sitePhotosBySite: {},      // site_id -> [{id,site_id,photo_path,created_at}] (GST-502 등 기타 사진, 최대 5장)
    activeSiteId: null,
    activeEditable: false,
    installDateSort: null, // null | "asc" | "desc"
    cRemoval: null, // null | { target: number, units: [{location,ip,...}, ...] } — 모뎀(C) 실제수량이
                   // 예정수량보다 적을 때, 어떤 항목을 지울지 고르는 동안의 임시 상태
    csvSelectedIds: null // Set<siteId> | null — 엑셀 내보내기 선택 모달이 열려있는 동안의 선택 상태
  };

  var PRODUCTS = ["A", "D", "B", "C"];
  var PRODUCT_INFO = {
    A: { label: "GST-200N" },
    D: { label: "SLL-400A" },
    B: { label: "GX-8200" },
    C: { label: "GX-8200 TCP/IP" }
  };

  // 수량별 반복 입력 필드 정의. D·B는 위치만, C는 위치+네트워크 정보.
  // fullWidth: true 인 필드(설치위치)는 카드 안에서 한 줄 전체를 차지하고,
  // 나머지는 그 아래 2열로 배치된다.
  var UNIT_FIELDS = {
    D: [{ key: "location", label: "설치위치", fullWidth: true }],
    B: [{ key: "location", label: "설치위치", fullWidth: true }],
    C: [
      { key: "location", label: "설치위치", fullWidth: true },
      { key: "mac_address", label: "MAC주소", placeholder: "AA:BB:CC:DD:EE:FF" },
      { key: "ip", label: "IP" },
      { key: "gateway", label: "게이트웨이" },
      { key: "subnet_mask", label: "서브넷마스크" },
      { key: "host_ip", label: "호스트IP" }
    ]
  };

  // MAC주소는 입력값을 "AA:BB:CC:DD:EE:FF" 형태로 자동 정리해준다.
  function formatMacAddress(raw) {
    var hex = raw.replace(/[^0-9a-fA-F]/g, "").toUpperCase().slice(0, 12);
    var groups = hex.match(/.{1,2}/g);
    return groups ? groups.join(":") : hex;
  }

  // ---------- DOM refs ----------
  var el = {
    identityBadge: document.getElementById("identity-badge"),
    statTotal: document.getElementById("stat-total"),
    statDone: document.getElementById("stat-done"),
    statPercent: document.getElementById("stat-percent"),
    overallCalendarBtn: document.getElementById("overall-calendar-btn"),
    groupStats: document.getElementById("group-stats"),
    search: document.getElementById("search-input"),
    filterStatus: document.getElementById("filter-status"),
    filterGroup: document.getElementById("filter-group"),
    filterInstaller: document.getElementById("filter-installer"),
    sortInstallDateBtn: document.getElementById("sort-install-date"),
    exportBtn: document.getElementById("export-csv-btn"),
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
    readonlyNotice: document.getElementById("detail-readonly-notice"),
    fGroup: document.getElementById("f-group"),
    fInstaller: document.getElementById("f-installer"),
    fStatus: document.getElementById("f-status"),
    fInstallDate: document.getElementById("f-install-date"),
    fNote: document.getElementById("f-note"),
    productTbody: document.getElementById("product-tbody"),
    dUnitsList: document.getElementById("d-units-list"),
    bUnitsList: document.getElementById("b-units-list"),
    cUnitsList: document.getElementById("c-units-list"),
    cRemovalNotice: document.getElementById("c-removal-notice"),
    detailMeta: document.getElementById("detail-meta"),
    saveAllBtn: document.getElementById("save-all-btn"),
    saveAllMsg: document.getElementById("save-all-msg"),
    sitePhotosList: document.getElementById("site-photos-list"),
    unitPhotoFileInput: document.getElementById("unit-photo-file-input"),
    sitePhotoFileInput: document.getElementById("site-photo-file-input"),
    csvModal: document.getElementById("csv-export-modal"),
    csvModalClose: document.getElementById("csv-export-close"),
    csvSelectAll: document.getElementById("csv-select-all"),
    csvSelectAllCount: document.getElementById("csv-select-all-count"),
    csvGroups: document.getElementById("csv-groups"),
    csvPickedCount: document.getElementById("csv-picked-count"),
    csvDownloadBtn: document.getElementById("csv-export-download-btn")
  };

  var UNIT_LISTS = { D: el.dUnitsList, B: el.bUnitsList, C: el.cUnitsList };

  // ---------- helpers ----------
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

  function canEditSite(site) {
    if (!token) return false;
    if (state.identity.isAdmin) return true;
    if (state.identity.installerId !== null && site.installer_id === state.identity.installerId) return true;
    if (state.identity.groupId !== null && getEffectiveGroupId(site) === state.identity.groupId) return true;
    return false;
  }

  // 설치업체가 배정되어 있으면 그 소속 담당업체가 기준, 없으면 사업장에 직접 잠정 배정된 담당업체를 쓴다.
  function getEffectiveGroupId(site) {
    var inst = state.installersById[site.installer_id];
    if (inst) return inst.group_id;
    return site.group_id || null;
  }

  function getEffectiveGroupName(site) {
    var gid = getEffectiveGroupId(site);
    if (gid == null) return null;
    var g = state.groupsList.find(function (x) { return x.id === gid; });
    return g ? g.name : null;
  }

  function formatDateTime(iso) {
    if (!iso) return "-";
    var d = new Date(iso);
    return d.toLocaleString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  // ---------- 설치사진 (Storage 업로드/조회 공용 헬퍼) ----------
  var PHOTO_BUCKET = "installation-photos";

  // 폰카메라 원본은 용량이 커서, 올리기 전에 최대 1600px/JPEG 80%로 줄인다.
  function resizeImageFile(file, maxDim, quality) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var objUrl = URL.createObjectURL(file);
      img.onload = function () {
        var scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        var cw = Math.max(1, Math.round(img.width * scale));
        var ch = Math.max(1, Math.round(img.height * scale));
        var canvas = document.createElement("canvas");
        canvas.width = cw;
        canvas.height = ch;
        canvas.getContext("2d").drawImage(img, 0, 0, cw, ch);
        canvas.toBlob(function (blob) {
          URL.revokeObjectURL(objUrl);
          if (blob) resolve(blob); else reject(new Error("이미지 변환에 실패했습니다"));
        }, "image/jpeg", quality || 0.8);
      };
      img.onerror = function () {
        URL.revokeObjectURL(objUrl);
        reject(new Error("이미지를 읽을 수 없습니다"));
      };
      img.src = objUrl;
    });
  }

  // 비공개 버킷이라 <img src>로 바로 못 불러오고 다운로드해서 objectURL로 바꿔줘야 한다.
  // 같은 경로는 세션 내에서 한 번만 받아오도록 캐시.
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

  // container 안의 [data-photo-path] 요소들을 찾아 그 안의 <img>에 실제 사진을 채워준다.
  function hydratePhotoThumbnails(container) {
    container.querySelectorAll("[data-photo-path]").forEach(function (wrap) {
      var path = wrap.getAttribute("data-photo-path");
      var img = wrap.querySelector("img");
      if (!path || !img || img.src) return;
      getPhotoUrl(path).then(function (url) { if (url) img.src = url; });
    });
  }

  // ---------- load ----------
  // 조회는 전부 토큰 검증 RPC를 통해서만 이뤄진다 (get_sites/get_installations/get_installation_units).
  // 토큰이 없거나, 배정받은 설치업체/담당업체가 아니면 해당 사업장은 애초에 응답에 포함되지 않는다.
  async function loadAll() {
    var results = await Promise.all([
      supabase.rpc("get_sites", { p_token: token }),
      supabase.rpc("get_installations", { p_token: token }),
      supabase.rpc("get_installation_units", { p_token: token }),
      supabase.rpc("list_installers", { p_token: token }),
      supabase.rpc("identify", { p_token: token }),
      supabase.rpc("get_site_photos", { p_token: token })
    ]);

    var sitesRes = results[0], instRes = results[1], unitsRes = results[2], installersRes = results[3], identifyRes = results[4], sitePhotosRes = results[5];

    if (sitesRes.error) throw sitesRes.error;
    if (instRes.error) throw instRes.error;
    if (unitsRes.error) throw unitsRes.error;
    if (installersRes.error) throw installersRes.error;
    if (identifyRes.error) throw identifyRes.error;
    if (sitePhotosRes.error) throw sitePhotosRes.error;

    state.sitePhotosBySite = {};
    (sitePhotosRes.data || []).forEach(function (row) {
      if (!state.sitePhotosBySite[row.site_id]) state.sitePhotosBySite[row.site_id] = [];
      state.sitePhotosBySite[row.site_id].push(row);
    });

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

    state.installersList = installersRes.data || [];
    state.installersById = {};
    state.installersList.forEach(function (i) {
      state.installersById[i.id] = { name: i.name, group_id: i.group_id, group_name: i.group_name };
    });
    var groupMap = {};
    state.installersList.forEach(function (i) { groupMap[i.group_id] = i.group_name; });
    state.groupsList = Object.keys(groupMap).map(function (id) { return { id: parseInt(id, 10), name: groupMap[id] }; })
      .sort(function (a, b) { return a.id - b.id; });

    var idRow = (identifyRes.data && identifyRes.data[0]) || { is_admin: false, installer_id: null, installer_name: null, group_id: null, group_name: null };
    state.identity = {
      isAdmin: !!idRow.is_admin,
      installerId: idRow.installer_id,
      installerName: idRow.installer_name,
      groupId: idRow.group_id,
      groupName: idRow.group_name
    };
  }

  // ---------- render: identity + filters + stats ----------
  function renderIdentity() {
    var badge = el.identityBadge;
    if (state.identity.isAdmin) {
      badge.textContent = "마스터 관리자로 접속 중";
      badge.className = "identity-badge is-admin";
    } else if (state.identity.installerId) {
      badge.textContent = state.identity.installerName + " (" + state.identity.groupName + " 소속) 설치업체로 접속 중";
      badge.className = "identity-badge is-contractor";
    } else if (state.identity.groupId) {
      badge.textContent = state.identity.groupName + " 담당업체(총괄)로 접속 중";
      badge.className = "identity-badge is-contractor";
    } else {
      badge.textContent = "접속 권한 없음 (유효한 링크로 접속해주세요)";
      badge.className = "identity-badge";
    }
    el.exportBtn.classList.toggle("hidden", !state.identity.isAdmin);
    el.overallCalendarBtn.classList.toggle("hidden", !state.identity.isAdmin);
  }

  function renderFilterOptions() {
    var groupSel = el.filterGroup;
    groupSel.innerHTML = '<option value="">전체 담당업체</option>';
    state.groupsList.forEach(function (g) {
      var opt = document.createElement("option");
      opt.value = g.id;
      opt.textContent = g.name;
      groupSel.appendChild(opt);
    });

    var instSel = el.filterInstaller;
    instSel.innerHTML = '<option value="">전체 설치업체</option>';
    state.installersList.forEach(function (i) {
      var opt = document.createElement("option");
      opt.value = i.id;
      opt.textContent = i.name;
      instSel.appendChild(opt);
    });
  }

  // 상단 전체 통계는 검색/필터 선택과 무관하게 항상 전체 사업장(59개) 기준으로 고정한다.
  function renderStats() {
    var list = state.sites;
    var total = list.length;
    var done = list.filter(function (s) { return s.status === "완료"; }).length;
    var pct = total ? Math.round((done / total) * 100) : 0;
    el.statTotal.textContent = total;
    el.statDone.textContent = done;
    el.statPercent.textContent = pct + "%";
  }

  // 담당업체별 미니 통계도 검색/필터 선택과 무관하게 항상 전체 사업장 기준으로 고정한다.
  function renderGroupStats() {
    var list = state.sites;

    // 설치업체 토큰으로 접속한 경우, 담당업체(총괄)명이 아니라 본인 설치업체명으로
    // 카드 하나만 보여준다. (state.sites는 이미 본인 담당 사업장으로만 필터돼 있음)
    if (!state.identity.isAdmin && state.identity.installerId != null) {
      var total = list.length;
      var done = list.filter(function (s) { return s.status === "완료"; }).length;
      var pct = total ? Math.round((done / total) * 100) : 0;
      el.groupStats.innerHTML =
        '<div class="group-stat-card">' +
        '<div class="group-stat-name">' + esc(state.identity.installerName) + "</div>" +
        '<div class="group-stat-metrics">' +
        '<div><strong>' + total + '</strong><span>담당 사업장</span></div>' +
        '<div><strong>' + done + '</strong><span>완료</span></div>' +
        '<div class="accent"><strong>' + pct + '%</strong><span>완료율</span></div>' +
        '<button class="calendar-btn" data-group-id="' + state.identity.groupId + '" title="설치 일정 보기">📅 설치일정</button>' +
        "</div></div>";
      return;
    }

    var byGroup = {};
    list.forEach(function (s) {
      var gid = getEffectiveGroupId(s);
      if (gid == null) return; // 담당업체도 안 정해진 사업장은 그룹 통계에서 제외
      if (!byGroup[gid]) byGroup[gid] = { total: 0, done: 0 };
      byGroup[gid].total++;
      if (s.status === "완료") byGroup[gid].done++;
    });

    el.groupStats.innerHTML = state.groupsList.map(function (g) {
      var stat = byGroup[g.id] || { total: 0, done: 0 };
      var pct = stat.total ? Math.round((stat.done / stat.total) * 100) : 0;
      return (
        '<div class="group-stat-card">' +
        '<div class="group-stat-name">' + esc(g.name) + "</div>" +
        '<div class="group-stat-metrics">' +
        '<div><strong>' + stat.total + '</strong><span>담당 사업장</span></div>' +
        '<div><strong>' + stat.done + '</strong><span>완료</span></div>' +
        '<div class="accent"><strong>' + pct + '%</strong><span>완료율</span></div>' +
        '<button class="calendar-btn" data-group-id="' + g.id + '" title="설치 일정 보기">📅 설치일정</button>' +
        "</div></div>"
      );
    }).join("");
  }

  // ---------- 담당업체별 설치 일정 달력 (새 창) ----------
  function buildScheduleHtml(groupName, events, mainUrl) {
    var eventsJson = JSON.stringify(events).replace(/</g, "\\u003c");
    var mainUrlJson = JSON.stringify(mainUrl);
    return "<!doctype html>" +
      '<html lang="ko"><head><meta charset="UTF-8">' +
      "<title>" + esc(groupName) + " 설치 일정</title>" +
      "<style>" +
      ":root{--surface-1:#fcfcfb;--page-plane:#f9f9f7;--text-primary:#0b0b0b;--text-secondary:#52514e;" +
      "--text-muted:#898781;--gridline:#e1e0d9;--accent:#2a78d6;--status-good:#0ca30c;}" +
      "*{box-sizing:border-box;}" +
      'body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--page-plane);color:var(--text-primary);}' +
      "header{padding:16px 20px;background:var(--surface-1);border-bottom:1px solid var(--gridline);}" +
      "header h1{font-size:16px;margin:0;}" +
      ".nav{display:flex;align-items:center;gap:12px;padding:14px 20px;}" +
      ".nav button{border:1px solid var(--gridline);background:var(--surface-1);border-radius:6px;padding:6px 12px;cursor:pointer;font-size:14px;}" +
      ".nav .label{font-size:15px;font-weight:600;min-width:110px;text-align:center;}" +
      ".grid{display:grid;grid-template-columns:repeat(7,1fr);gap:1px;background:var(--gridline);margin:0 20px 20px;border:1px solid var(--gridline);}" +
      ".dow{background:var(--surface-1);text-align:center;font-size:12px;color:var(--text-muted);padding:6px 0;}" +
      ".cell{background:var(--surface-1);min-height:88px;padding:6px;font-size:12px;}" +
      ".cell .daynum{color:var(--text-muted);margin-bottom:4px;}" +
      ".cell.today .daynum{color:var(--accent);font-weight:700;}" +
      ".cell.empty{background:var(--page-plane);}" +
      ".chip{display:block;width:100%;text-align:left;border:none;font-size:11px;padding:2px 5px;border-radius:5px;margin-bottom:2px;background:rgba(137,135,129,0.14);color:var(--text-secondary);overflow:hidden;cursor:pointer;font-family:inherit;}" +
      ".chip:hover{filter:brightness(0.94);}" +
      ".chip .chip-name{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}" +
      ".chip .chip-status{display:block;font-size:9px;opacity:0.8;}" +
      ".chip.done{background:rgba(12,163,12,0.14);color:var(--status-good);}" +
      ".chip.scheduled{background:rgba(250,178,25,0.20);color:#c98500;}" +
      "</style></head><body>" +
      "<header><h1>" + esc(groupName) + " 설치 일정</h1></header>" +
      '<div class="nav"><button id="prev">◀</button><div class="label" id="label"></div><button id="next">▶</button></div>' +
      '<div class="grid" id="grid"></div>' +
      "<script>" +
      "var EVENTS = " + eventsJson + ";" +
      "var MAIN_URL = " + mainUrlJson + ";" +
      // 메인 화면(이 달력창을 띄운 창)이 아직 열려 있으면 그 창에서 바로 상세 모달을 띄운 뒤
      // 이 달력 팝업은 닫는다 (포커스 이동만으로는 브라우저에 따라 메인 창이 팝업 뒤에 가려질
      // 수 있어서, 팝업을 아예 닫아 확실하게 모달이 보이도록 함). 메인 화면이 닫혔거나 접근할
      // 수 없으면 이 창 자체를 메인 화면 링크로 이동시킨다.
      "function openSite(id){" +
      "  try {" +
      "    if (window.opener && !window.opener.closed && window.opener.__openSiteDetailFromCalendar) {" +
      "      window.opener.__openSiteDetailFromCalendar(id);" +
      "      window.opener.focus();" +
      "      window.close();" +
      "      return;" +
      "    }" +
      "  } catch (e) {}" +
      '  window.location.href = MAIN_URL + "#site-" + id;' +
      "}" +
      "var byDate = {};" +
      "EVENTS.forEach(function(e){ if(!byDate[e.date]) byDate[e.date]=[]; byDate[e.date].push(e); });" +
      "function pickInitialMonth(){" +
      "  if (EVENTS.length === 0) return new Date();" +
      "  var sorted = EVENTS.slice().sort(function(a,b){ return a.date < b.date ? -1 : 1; });" +
      "  var todayStr = new Date().toISOString().slice(0,10);" +
      "  var upcoming = sorted.find(function(e){ return e.date >= todayStr; });" +
      '  return new Date((upcoming || sorted[0]).date + "T00:00:00");' +
      "}" +
      "var cur = pickInitialMonth();" +
      "function render(){" +
      "  var y = cur.getFullYear(), m = cur.getMonth();" +
      '  document.getElementById("label").textContent = y + "년 " + (m+1) + "월";' +
      '  var grid = document.getElementById("grid");' +
      '  grid.innerHTML = "";' +
      '  ["일","월","화","수","목","금","토"].forEach(function(d){' +
      '    var el = document.createElement("div"); el.className = "dow"; el.textContent = d; grid.appendChild(el);' +
      "  });" +
      "  var firstDay = new Date(y, m, 1);" +
      "  var startOffset = firstDay.getDay();" +
      "  var daysInMonth = new Date(y, m+1, 0).getDate();" +
      '  var todayStr = new Date().toISOString().slice(0,10);' +
      "  for (var i=0; i<startOffset; i++){" +
      '    var e = document.createElement("div"); e.className = "cell empty"; grid.appendChild(e);' +
      "  }" +
      "  for (var d=1; d<=daysInMonth; d++){" +
      '    var dateStr = y + "-" + String(m+1).padStart(2,"0") + "-" + String(d).padStart(2,"0");' +
      '    var cell = document.createElement("div");' +
      '    cell.className = "cell" + (dateStr === todayStr ? " today" : "");' +
      '    var num = document.createElement("div"); num.className = "daynum"; num.textContent = d;' +
      "    cell.appendChild(num);" +
      "    (byDate[dateStr] || []).forEach(function(ev){" +
      '      var chip = document.createElement("button");' +
      '      chip.type = "button";' +
      '      var cls = ev.status === "완료" ? "done" : ev.status === "설치예정" ? "scheduled" : "none";' +
      '      chip.className = "chip " + cls;' +
      '      chip.title = ev.name + " 상세보기";' +
      '      chip.addEventListener("click", function(){ openSite(ev.id); });' +
      '      var nameEl = document.createElement("span"); nameEl.className = "chip-name"; nameEl.textContent = ev.name;' +
      '      var statusEl = document.createElement("span"); statusEl.className = "chip-status"; statusEl.textContent = (ev.status || "미착수") + (ev.installerName ? " (" + ev.installerName + ")" : "");' +
      "      chip.appendChild(nameEl);" +
      "      chip.appendChild(statusEl);" +
      "      cell.appendChild(chip);" +
      "    });" +
      "    grid.appendChild(cell);" +
      "  }" +
      "}" +
      'document.getElementById("prev").addEventListener("click", function(){ cur = new Date(cur.getFullYear(), cur.getMonth()-1, 1); render(); });' +
      'document.getElementById("next").addEventListener("click", function(){ cur = new Date(cur.getFullYear(), cur.getMonth()+1, 1); render(); });' +
      "render();" +
      "<\/script></body></html>";
  }

  // groupId가 null이면 담당업체 구분 없이 접속 권한이 있는 전체 사업장 일정을 보여준다.
  function openScheduleWindow(groupId, groupName) {
    var events = state.sites
      .filter(function (s) {
        if (!s.install_date) return false;
        if (groupId == null) return true;
        var inst = state.installersById[s.installer_id];
        return inst && inst.group_id === groupId;
      })
      .map(function (s) {
        var inst = state.installersById[s.installer_id];
        return { id: s.id, name: s.name, date: s.install_date, status: s.status, installerName: inst ? inst.name : null };
      });

    var win = window.open("", "_blank", "width=720,height=780");
    if (!win) {
      alert("팝업이 차단되었습니다. 브라우저의 팝업 차단을 해제한 뒤 다시 시도해주세요.");
      return;
    }
    var mainUrl = window.location.href.split("#")[0];
    win.document.write(buildScheduleHtml(groupName, events, mainUrl));
    win.document.close();
  }

  // ---------- render: table ----------
  function qtyCellHtml(inst) {
    if (!inst) return '<span class="qty-cell">- / -</span>';
    var planned = inst.planned_qty != null ? inst.planned_qty : 0;
    var actual = inst.actual_qty;
    var cls = "qty-cell";
    if (actual !== null && actual !== undefined) {
      cls += actual >= planned ? " met" : " under";
    }
    return '<span class="' + cls + '">' + planned + '<span class="sep">/</span><span class="actual">' + (actual === null || actual === undefined ? "-" : actual) + '</span></span>';
  }

  function updateSortButton() {
    var btn = el.sortInstallDateBtn;
    if (state.installDateSort === "asc") {
      btn.textContent = "▲"; btn.title = "설치일 빠른순 정렬 중 (클릭 시 늦은순)"; btn.classList.add("active");
    } else if (state.installDateSort === "desc") {
      btn.textContent = "▼"; btn.title = "설치일 늦은순 정렬 중 (클릭 시 빠른순)"; btn.classList.add("active");
    } else {
      btn.textContent = "↕"; btn.title = "설치일 빠른순 정렬"; btn.classList.remove("active");
    }
  }

  function getFilteredSites() {
    var q = el.search.value.trim().toLowerCase();
    var statusFilter = el.filterStatus.value;
    var groupFilter = el.filterGroup.value;
    var installerFilter = el.filterInstaller.value;

    var list = state.sites.filter(function (s) {
      if (statusFilter && s.status !== statusFilter) return false;
      var inst = state.installersById[s.installer_id];
      var effGroupId = getEffectiveGroupId(s);
      if (installerFilter && String(s.installer_id) !== installerFilter) return false;
      if (groupFilter && String(effGroupId) !== groupFilter) return false;
      if (q) {
        var haystack = (s.name + " " + (inst ? inst.name : "") + " " + (getEffectiveGroupName(s) || "")).toLowerCase();
        if (haystack.indexOf(q) === -1) return false;
      }
      return true;
    });

    if (state.installDateSort) {
      var dir = state.installDateSort === "asc" ? 1 : -1;
      list = list.slice().sort(function (a, b) {
        if (!a.install_date && !b.install_date) return 0;
        if (!a.install_date) return 1;  // 설치일 없는 사업장은 항상 맨 뒤로
        if (!b.install_date) return -1;
        return a.install_date < b.install_date ? -dir : a.install_date > b.install_date ? dir : 0;
      });
    }

    return list;
  }

  function renderTable() {
    var filtered = getFilteredSites();
    renderStats();
    renderGroupStats();
    renderQuantityTotals(filtered);

    if (!filtered.length) {
      var msg = state.sites.length
        ? "조건에 맞는 사업장이 없습니다."
        : "조회 가능한 사업장이 없습니다. 설치업체/담당업체/마스터 링크(?token=...)로 접속해주세요.";
      el.tbody.innerHTML = '<tr class="empty-row"><td colspan="11">' + msg + "</td></tr>";
      return;
    }

    var html = filtered.map(function (s, i) {
      var inst = state.installBysite[s.id] || {};
      var installer = state.installersById[s.installer_id];
      return (
        '<tr data-site-id="' + s.id + '">' +
        "<td>" + (i + 1) + "</td>" +
        "<td>" + esc(getEffectiveGroupName(s) || "미배정") + "</td>" +
        "<td>" + esc(s.name) + "</td>" +
        "<td>" + esc(installer ? installer.name : "미배정") + "</td>" +
        '<td><span class="status-badge ' + statusBadgeClass(s.status) + '">' + esc(s.status || "미착수") + "</span></td>" +
        "<td>" + qtyCellHtml(inst.A) + "</td>" +
        "<td>" + qtyCellHtml(inst.D) + "</td>" +
        "<td>" + qtyCellHtml(inst.B) + "</td>" +
        "<td>" + qtyCellHtml(inst.C) + "</td>" +
        "<td>" + esc(s.install_date || "-") + "</td>" +
        "<td>" + esc(s.updated_by ? s.updated_by + " · " + formatDateTime(s.updated_at) : "-") + "</td>" +
        "</tr>"
      );
    }).join("");

    el.tbody.innerHTML = html;
  }

  // 표에 현재 조회(필터링)된 사업장 기준 품목별 예정/실제 수량 합계 — 정렬 상태와 무관하게 항상 정확함
  function renderQuantityTotals(filtered) {
    var list = filtered || state.sites;
    var sums = {
      A: { planned_qty: 0, actual_qty: 0 },
      D: { planned_qty: 0, actual_qty: 0 },
      B: { planned_qty: 0, actual_qty: 0 },
      C: { planned_qty: 0, actual_qty: 0 }
    };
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

  // ---------- units (product B: 위치만 / product C: 위치+네트워크 정보), 실제수량만큼 반복 ----------
  function getUnitFieldsFromDom(product) {
    var container = UNIT_LISTS[product];
    var fields = UNIT_FIELDS[product];
    var map = {};
    container.querySelectorAll(".network-unit-group").forEach(function (g) {
      var n = parseInt(g.getAttribute("data-unit-no"), 10);
      var vals = {};
      fields.forEach(function (f) {
        vals[f.key] = g.querySelector('[data-field="' + f.key + '"]').value;
      });
      var photoEl = g.querySelector(".unit-photo[data-photo-path]");
      vals.photo_path = photoEl ? photoEl.getAttribute("data-photo-path") : null;
      map[n] = vals;
    });
    return map;
  }

  // 필드 하나(카드) 안에서 fullWidth 필드는 자기 줄을 통째로 차지하고,
  // 나머지 필드들은 그 아래 .unit-fields-narrow 안에 2열로 묶인다.
  function buildUnitGroupHtml(product, n, values, editable, removable) {
    var fields = UNIT_FIELDS[product];
    var wideFields = fields.filter(function (f) { return f.fullWidth; });
    var narrowFields = fields.filter(function (f) { return !f.fullWidth; });
    var fieldToHtml = function (f) {
      var v = values[f.key] || "";
      return '<label>' + esc(f.label) + '<input type="text" data-field="' + f.key + '" placeholder="' + esc(f.placeholder || "") + '" value="' + esc(v) + '" ' + (editable && !removable ? "" : "disabled") + "></label>";
    };
    var wideHtml = wideFields.map(fieldToHtml).join("");
    var narrowHtml = narrowFields.length
      ? '<div class="unit-fields-narrow">' + narrowFields.map(fieldToHtml).join("") + "</div>"
      : "";
    var removeToggle = removable
      ? '<label class="unit-remove-toggle"><input type="checkbox" class="unit-remove-checkbox" data-idx="' + (n - 1) + '"><span class="unit-remove-x">✕</span> 삭제</label>'
      : "";
    var photoHtml = "";
    if (!removable) {
      if (values.photo_path) {
        photoHtml =
          '<span class="unit-photo" data-photo-path="' + esc(values.photo_path) + '">' +
          '<img class="unit-photo-thumb" alt="설치사진">' +
          (editable ? '<button type="button" class="unit-photo-btn unit-photo-replace" data-product="' + product + '" data-unit-no="' + n + '">교체</button>' : "") +
          "</span>";
      } else if (editable) {
        photoHtml = '<button type="button" class="unit-photo-btn unit-photo-add" data-product="' + product + '" data-unit-no="' + n + '">📷 설치사진</button>';
      }
    }
    return (
      '<div class="network-unit-group' + (removable ? " removal" : "") + '" data-unit-no="' + n + '">' +
      '<div class="unit-label">' + esc(PRODUCT_INFO[product].label) + " " + n + "번째" + photoHtml + removeToggle + "</div>" +
      '<div class="unit-fields-wide">' + wideHtml + "</div>" + narrowHtml + "</div>"
    );
  }

  function renderUnits(product, siteId, count, editable) {
    var container = UNIT_LISTS[product];
    var fields = UNIT_FIELDS[product];
    var domValues = getUnitFieldsFromDom(product);
    var stateValues = {};
    ((state.unitsBysite[siteId] || {})[product] || []).forEach(function (u) { stateValues[u.unit_no] = u; });

    count = Math.max(0, parseInt(count, 10) || 0);
    if (count === 0) {
      container.innerHTML = '<p class="network-units-empty">' + esc(PRODUCT_INFO[product].label) + ' 실제수량을 입력하면 그 대수만큼 입력란이 생성됩니다.</p>';
      return;
    }

    var html = "";
    for (var n = 1; n <= count; n++) {
      var dom = domValues[n] || {};
      var st = stateValues[n] || {};
      var merged = {};
      fields.forEach(function (f) { merged[f.key] = dom[f.key] !== undefined ? dom[f.key] : (st[f.key] || ""); });
      merged.photo_path = st.photo_path || null;
      html += buildUnitGroupHtml(product, n, merged, editable, false);
    }
    container.innerHTML = html;
    hydratePhotoThumbnails(container);
  }

  // 유닛 사진 업로드 후, 해당 유닛 카드만 다시 그려서 썸네일을 반영한다.
  // (현재 dom에 입력 중인 다른 필드 값들은 getUnitFieldsFromDom을 통해 그대로 유지됨)
  function refreshUnitPhotoDisplay(product) {
    var container = UNIT_LISTS[product];
    var count = container.querySelectorAll(".network-unit-group").length;
    renderUnits(product, state.activeSiteId, count, state.activeEditable);
  }

  // 유닛 사진 1장 업로드(교체 포함). 업로드 전 리사이즈하고, Storage 업로드 후 photo_path를 저장한다.
  function uploadUnitPhoto(product, unitNo, file) {
    var siteId = state.activeSiteId;
    var path = token + "/" + siteId + "/" + product + "-" + unitNo + ".jpg";
    return resizeImageFile(file, 1600, 0.82).then(function (blob) {
      return supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { upsert: true, contentType: "image/jpeg" });
    }).then(function (res) {
      if (res.error) throw res.error;
      delete photoUrlCache[path]; // 교체된 사진이면 캐시된 이전 썸네일을 버린다
      return supabase.rpc("save_unit_photo", { p_token: token, p_site_id: siteId, p_product: product, p_unit_no: unitNo, p_photo_path: path });
    }).then(function (res) {
      if (res.error) throw res.error;
      var list = state.unitsBysite[siteId] && state.unitsBysite[siteId][product];
      if (!list) {
        state.unitsBysite[siteId] = state.unitsBysite[siteId] || { D: [], B: [], C: [] };
        list = state.unitsBysite[siteId][product] = [];
      }
      var existing = list.find(function (u) { return u.unit_no === unitNo; });
      if (existing) existing.photo_path = path;
      else list.push({ unit_no: unitNo, photo_path: path });
    });
  }

  // ---------- 모뎀(C) 전용: 실제수량이 예정수량보다 적을 때 삭제할 항목 선택 ----------
  function renderCRemovalUI() {
    var remaining = state.cRemoval.units.length - state.cRemoval.target;
    el.cRemovalNotice.textContent = "실제수량이 예정수량보다 적습니다. 삭제할 " + remaining + "개를 선택해주세요.";
    el.cRemovalNotice.classList.remove("hidden");
    el.saveAllBtn.disabled = true;
    el.cUnitsList.innerHTML = state.cRemoval.units.map(function (u, idx) {
      return buildUnitGroupHtml("C", idx + 1, u, false, true);
    }).join("");
  }

  function exitCRemovalMode() {
    var finalUnits = state.cRemoval ? state.cRemoval.units : [];
    var target = state.cRemoval ? state.cRemoval.target : finalUnits.length;
    state.cRemoval = null;
    el.cRemovalNotice.classList.add("hidden");
    el.saveAllBtn.disabled = false;
    el.cUnitsList.innerHTML = finalUnits.length
      ? finalUnits.map(function (u, idx) { return buildUnitGroupHtml("C", idx + 1, u, state.activeEditable, false); }).join("")
      : '<p class="network-units-empty">GX-8200 TCP/IP 실제수량을 입력하면 그 대수만큼 입력란이 생성됩니다.</p>';
    hydratePhotoThumbnails(el.cUnitsList);
    // 삭제 도중 다시 수량을 늘려 정리 없이 빠져나온 경우, 목표치만큼 칸을 마저 채워준다.
    if (target > finalUnits.length) {
      renderUnits("C", state.activeSiteId, target, state.activeEditable);
    }
  }

  // 모뎀(C) "실제수량" 입력을 다 마쳤을 때(포커스 아웃) 호출. 예정보다 적으면 삭제 선택 모드로 들어간다.
  function handleCActualQtyChange(rawValue) {
    var newVal = parseInt(rawValue, 10);
    if (isNaN(newVal) || newVal < 0) newVal = 0;

    if (state.cRemoval) {
      state.cRemoval.target = newVal;
      if (state.cRemoval.units.length <= newVal) exitCRemovalMode();
      else renderCRemovalUI();
      return;
    }

    var currentCount = el.cUnitsList.querySelectorAll(".network-unit-group").length;
    if (newVal >= currentCount) {
      renderUnits("C", state.activeSiteId, newVal, state.activeEditable);
      return;
    }

    var domValues = getUnitFieldsFromDom("C");
    var orderedValues = [];
    for (var n = 1; n <= currentCount; n++) orderedValues.push(domValues[n] || {});
    state.cRemoval = { target: newVal, units: orderedValues };
    renderCRemovalUI();
  }

  // 사업장 상세 상단의 참고용 정보(주소/현장담당자/모니터링 PC) — 읽기 전용, 값 없으면 줄 생략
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

  // ---------- GST-502 등 기타 사진 (사업장 단위, 최대 5장) ----------
  var MAX_SITE_PHOTOS = 5;

  function renderSitePhotos(siteId, editable) {
    var list = (state.sitePhotosBySite[siteId] || []).slice().sort(function (a, b) { return a.id - b.id; });
    var itemsHtml = list.map(function (p) {
      return (
        '<div class="site-photo-item" data-photo-path="' + esc(p.photo_path) + '">' +
        '<img class="site-photo-thumb" alt="사진">' +
        (editable ? '<button type="button" class="site-photo-delete" data-photo-id="' + p.id + '" data-photo-path="' + esc(p.photo_path) + '" title="삭제">✕</button>' : "") +
        "</div>"
      );
    }).join("");
    var addHtml = (editable && list.length < MAX_SITE_PHOTOS)
      ? '<button type="button" class="site-photo-add">+ 사진 추가</button>'
      : "";
    el.sitePhotosList.innerHTML =
      (list.length || editable
        ? '<div class="site-photos-grid">' + itemsHtml + addHtml + "</div>" +
          '<p class="site-photos-count">' + list.length + " / " + MAX_SITE_PHOTOS + "장</p>"
        : '<p class="network-units-empty">등록된 사진이 없습니다.</p>');
    hydratePhotoThumbnails(el.sitePhotosList);
  }

  function addSitePhotoUpload(file) {
    var siteId = state.activeSiteId;
    var list = state.sitePhotosBySite[siteId] || [];
    if (list.length >= MAX_SITE_PHOTOS) {
      alert("사진은 최대 " + MAX_SITE_PHOTOS + "장까지 업로드할 수 있습니다.");
      return;
    }
    var path = token + "/" + siteId + "/misc-" + Date.now() + ".jpg";
    resizeImageFile(file, 1600, 0.82).then(function (blob) {
      return supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: "image/jpeg" });
    }).then(function (res) {
      if (res.error) throw res.error;
      return supabase.rpc("add_site_photo", { p_token: token, p_site_id: siteId, p_photo_path: path });
    }).then(function (res) {
      if (res.error) throw res.error;
      if (!state.sitePhotosBySite[siteId]) state.sitePhotosBySite[siteId] = [];
      state.sitePhotosBySite[siteId].push({ id: res.data, site_id: siteId, photo_path: path });
      renderSitePhotos(siteId, state.activeEditable);
    }).catch(function (err) {
      alert("사진 업로드에 실패했습니다: " + (err.message || err));
    });
  }

  function deleteSitePhoto(photoId, path) {
    if (!confirm("이 사진을 삭제할까요?")) return;
    supabase.storage.from(PHOTO_BUCKET).remove([path]).then(function () {
      return supabase.rpc("delete_site_photo", { p_token: token, p_photo_id: photoId });
    }).then(function (res) {
      if (res && res.error) throw res.error;
      delete photoUrlCache[path];
      var siteId = state.activeSiteId;
      state.sitePhotosBySite[siteId] = (state.sitePhotosBySite[siteId] || []).filter(function (p) { return p.id !== photoId; });
      renderSitePhotos(siteId, state.activeEditable);
    }).catch(function (err) {
      alert("사진 삭제에 실패했습니다: " + (err.message || err));
    });
  }

  // ---------- detail modal ----------
  function openDetail(siteId) {
    var site = state.sites.find(function (s) { return s.id === siteId; });
    if (!site) return;
    state.activeSiteId = siteId;

    var editable = canEditSite(site);

    el.detailTitle.textContent = site.name;
    renderSiteInfo(site);
    el.readonlyNotice.classList.toggle("hidden", editable);

    el.fGroup.innerHTML = '<option value="">미배정</option>' + state.groupsList.map(function (g) {
      return '<option value="' + g.id + '">' + esc(g.name) + "</option>";
    }).join("");
    el.fGroup.value = getEffectiveGroupId(site) || "";
    // 설치업체가 이미 정해져 있으면 담당업체는 거기서 자동으로 정해지므로 직접 수정 불가.
    el.fGroup.disabled = !state.identity.isAdmin || !!site.installer_id;

    var optgroupsHtml = state.groupsList.map(function (g) {
      var opts = state.installersList.filter(function (i) { return i.group_id === g.id; }).map(function (i) {
        return '<option value="' + i.id + '">' + esc(i.name) + "</option>";
      }).join("");
      return '<optgroup label="' + esc(g.name) + '">' + opts + "</optgroup>";
    }).join("");
    el.fInstaller.innerHTML = '<option value="">미배정</option>' + optgroupsHtml;
    el.fInstaller.value = site.installer_id || "";
    el.fInstaller.disabled = !state.identity.isAdmin;

    el.fStatus.value = site.status || "미착수";
    el.fInstallDate.value = site.install_date || "";
    el.fNote.value = site.note || "";
    [el.fStatus, el.fInstallDate, el.fNote].forEach(function (f) { f.disabled = !editable; });
    el.saveAllBtn.classList.toggle("hidden", !editable);
    el.saveAllBtn.disabled = false; // 이전 사업장에서 삭제 선택 모드로 잠겼던 상태가 남아있지 않도록 초기화
    el.saveAllMsg.textContent = "";
    el.saveAllMsg.className = "save-msg";

    state.activeEditable = editable;

    var inst = state.installBysite[siteId] || {};
    el.productTbody.innerHTML = PRODUCTS.map(function (p) {
      var row = inst[p] || { planned_qty: 0, actual_qty: null };
      var info = PRODUCT_INFO[p];
      return (
        '<tr data-product="' + p + '">' +
        "<td><strong>" + esc(info.label) + "</strong></td>" +
        "<td>" + (row.planned_qty != null ? row.planned_qty : 0) + "</td>" +
        '<td><input type="number" class="f-actual-qty" min="0" value="' + (row.actual_qty ?? "") + '" ' + (editable ? "" : "disabled") + "></td>" +
        "</tr>"
      );
    }).join("");

    el.dUnitsList.innerHTML = ""; // clear previous site's fields so they aren't read back as stale DOM values
    el.bUnitsList.innerHTML = "";
    el.cUnitsList.innerHTML = "";
    state.cRemoval = null;
    el.cRemovalNotice.classList.add("hidden");

    var dRow = inst.D;
    var dQty = dRow && dRow.actual_qty != null ? dRow.actual_qty : ((state.unitsBysite[siteId] || {}).D || []).length;
    renderUnits("D", siteId, dQty, editable);

    var bRow = inst.B;
    var bQty = bRow && bRow.actual_qty != null ? bRow.actual_qty : ((state.unitsBysite[siteId] || {}).B || []).length;
    renderUnits("B", siteId, bQty, editable);

    // 모뎀(C): 실제수량이 아직 없으면 예정수량만큼 미리 칸을 만들어둔다.
    // 이미 실제수량이 저장돼 있으면(=이전에 정리 완료된 상태) 그 수를 그대로 따른다.
    var cRow = inst.C;
    var cExisting = ((state.unitsBysite[siteId] || {}).C || []).length;
    var cQty = cRow && cRow.actual_qty != null ? cRow.actual_qty : (cRow ? cRow.planned_qty || 0 : 0);
    cQty = Math.max(cQty, cExisting);
    renderUnits("C", siteId, cQty, editable);

    renderSitePhotos(siteId, editable);

    el.detailMeta.textContent = site.updated_by
      ? "최종 수정: " + site.updated_by + " · " + formatDateTime(site.updated_at)
      : "아직 수정 기록이 없습니다.";

    el.modal.classList.remove("hidden");
    if (history.replaceState) history.replaceState(null, "", window.location.pathname + window.location.search + "#site-" + siteId);
  }

  // 설치일정 달력(별도 팝업 창)에서 사업장을 클릭했을 때, 그 팝업이 window.opener를 통해
  // 이 창의 상세 모달을 바로 띄울 수 있도록 열어둔 통로.
  window.__openSiteDetailFromCalendar = openDetail;

  function closeDetail() {
    el.modal.classList.add("hidden");
    state.activeSiteId = null;
    state.cRemoval = null;
    el.cRemovalNotice.classList.add("hidden");
    el.saveAllBtn.disabled = false;
    if (history.replaceState) history.replaceState(null, "", window.location.pathname + window.location.search);
  }

  function collectUnitsFromDom(product) {
    var container = UNIT_LISTS[product];
    var fields = UNIT_FIELDS[product];
    var units = [];
    container.querySelectorAll(".network-unit-group").forEach(function (g) {
      var unit = { unit_no: parseInt(g.getAttribute("data-unit-no"), 10) };
      fields.forEach(function (f) { unit[f.key] = g.querySelector('[data-field="' + f.key + '"]').value || null; });
      units.push(unit);
    });
    return units;
  }

  async function handleSaveAll() {
    var siteId = state.activeSiteId;
    var site = state.sites.find(function (s) { return s.id === siteId; });
    if (!site || !canEditSite(site)) return;

    el.saveAllBtn.disabled = true;
    el.saveAllMsg.textContent = "저장 중...";
    el.saveAllMsg.className = "save-msg";
    try {
      var siteRes = await supabase.rpc("save_site", {
        p_token: token,
        p_site_id: siteId,
        p_status: el.fStatus.value,
        p_install_date: el.fInstallDate.value || null,
        p_manager_name: site.manager_name || null,
        p_note: el.fNote.value || null
      });
      if (siteRes.error) throw siteRes.error;

      if (state.identity.isAdmin) {
        if (el.fInstaller.value) {
          // 설치업체를 지정하면 담당업체는 그 소속으로 서버에서 자동 동기화된다.
          var newInstallerId = parseInt(el.fInstaller.value, 10);
          var assignInstRes = await supabase.rpc("assign_installer", {
            p_token: token, p_site_id: siteId, p_installer_id: newInstallerId
          });
          if (assignInstRes.error) throw assignInstRes.error;
          var installer = state.installersList.find(function (i) { return i.id === newInstallerId; });
          site.installer_id = newInstallerId;
          site.group_id = installer ? installer.group_id : site.group_id;
        } else {
          // 설치업체가 미배정이면 담당업체만 별도로 저장한다.
          var newGroupId = el.fGroup.value ? parseInt(el.fGroup.value, 10) : null;
          var assignGroupRes = await supabase.rpc("assign_group", {
            p_token: token, p_site_id: siteId, p_group_id: newGroupId
          });
          if (assignGroupRes.error) throw assignGroupRes.error;
          site.installer_id = null;
          site.group_id = newGroupId;
        }
      }

      if (!state.installBysite[siteId]) state.installBysite[siteId] = {};
      if (!state.unitsBysite[siteId]) state.unitsBysite[siteId] = { D: [], B: [], C: [] };

      for (var i = 0; i < PRODUCTS.length; i++) {
        var product = PRODUCTS[i];
        var rowEl = el.productTbody.querySelector('tr[data-product="' + product + '"]');
        var qtyInput = rowEl.querySelector(".f-actual-qty");
        var qty = qtyInput.value === "" ? null : parseInt(qtyInput.value, 10);

        var instRes = await supabase.rpc("save_installation", {
          p_token: token,
          p_site_id: siteId,
          p_product: product,
          p_actual_qty: qty
        });
        if (instRes.error) throw instRes.error;

        if (!state.installBysite[siteId][product]) state.installBysite[siteId][product] = { planned_qty: 0 };
        state.installBysite[siteId][product].actual_qty = qty;

        if (product === "D" || product === "B" || product === "C") {
          var units = collectUnitsFromDom(product);
          var unitsRes = await supabase.rpc("save_installation_units", {
            p_token: token, p_site_id: siteId, p_product: product, p_units: units
          });
          if (unitsRes.error) throw unitsRes.error;
          state.unitsBysite[siteId][product] = units.map(function (u) { return Object.assign({ site_id: siteId, product: product }, u); });
        }
      }

      site.status = el.fStatus.value;
      site.install_date = el.fInstallDate.value || null;
      site.note = el.fNote.value || null;
      site.updated_by = state.identity.isAdmin
        ? "[관리자] " + (state.identity.installerName || state.identity.groupName || "마스터")
        : (state.identity.installerName || state.identity.groupName);
      site.updated_at = new Date().toISOString();

      el.saveAllMsg.textContent = "저장되었습니다.";
      el.saveAllMsg.className = "save-msg ok";
      el.detailMeta.textContent = "최종 수정: " + formatDateTime(site.updated_at);
      renderTable();
    } catch (e) {
      el.saveAllMsg.textContent = "저장 실패: " + (e.message || e);
      el.saveAllMsg.className = "save-msg err";
    } finally {
      el.saveAllBtn.disabled = false;
    }
  }

  // ---------- 사업장별 엑셀 내보내기 ----------
  // "CSV 내보내기" 버튼(이름은 그대로 유지)을 누르면 사업장 선택 모달이 뜨고,
  // 선택한 사업장들이 파일 하나 안에 사업장당 시트 1개로 담긴 .xlsx가 만들어진다.
  // 담당업체별로 묶어서 고를 수 있지만, 실제 시트 내용에는 담당업체/설치업체 정보를 넣지 않는다
  // (외주 업체 노출 방지 — 선택 화면은 관리자 본인만 보는 화면이라 그룹핑은 유지).

  function openCsvExportModal() {
    state.csvSelectedIds = new Set(state.sites.map(function (s) { return s.id; })); // 기본값: 전체 선택
    renderCsvExportModal();
    el.csvModal.classList.remove("hidden");
  }

  function closeCsvExportModal() {
    el.csvModal.classList.add("hidden");
    state.csvSelectedIds = null;
  }

  function renderCsvExportModal() {
    var byGroup = {}; // groupId(또는 "none") -> site[]
    state.sites.forEach(function (s) {
      var gid = getEffectiveGroupId(s);
      var key = gid == null ? "none" : gid;
      if (!byGroup[key]) byGroup[key] = [];
      byGroup[key].push(s);
    });

    var groupDefs = state.groupsList.map(function (g) {
      return { key: String(g.id), name: g.name, sites: byGroup[g.id] || [] };
    });
    if (byGroup.none && byGroup.none.length) {
      groupDefs.push({ key: "none", name: "미배정", sites: byGroup.none });
    }

    el.csvGroups.innerHTML = groupDefs.filter(function (g) { return g.sites.length; }).map(function (g) {
      var rows = g.sites.map(function (s) {
        return (
          '<label class="csv-site-row">' +
          '<input type="checkbox" class="csv-site-checkbox" data-site-id="' + s.id + '">' +
          '<span class="csv-site-name">' + esc(s.name) + '</span>' +
          '<span class="status-badge ' + statusBadgeClass(s.status) + '">' + esc(s.status || "미착수") + "</span>" +
          "</label>"
        );
      }).join("");
      return (
        '<div class="csv-group" data-group-key="' + g.key + '">' +
        '<div class="csv-group-head">' +
        '<label><input type="checkbox" class="csv-group-checkbox" data-group-key="' + g.key + '"> ' + esc(g.name) + "</label>" +
        '<span class="csv-count">' + g.sites.length + '개 중 <span class="csv-group-picked">0</span>개</span>' +
        "</div>" +
        '<div class="csv-site-grid">' + rows + "</div>" +
        "</div>"
      );
    }).join("");

    updateCsvExportUI();
  }

  // 선택 상태(state.csvSelectedIds)를 체크박스/카운트 표시에 반영. 그룹 체크박스는
  // 그룹 내 선택 개수에 따라 checked/미체크/indeterminate(일부 선택) 3단계로 표시된다.
  function updateCsvExportUI() {
    var total = state.sites.length;
    var pickedTotal = state.csvSelectedIds.size;
    el.csvSelectAllCount.textContent = total + "개 중 " + pickedTotal + "개 선택됨";
    el.csvSelectAll.checked = total > 0 && pickedTotal === total;
    el.csvSelectAll.indeterminate = pickedTotal > 0 && pickedTotal < total;

    el.csvGroups.querySelectorAll(".csv-group").forEach(function (groupEl) {
      var checkboxes = groupEl.querySelectorAll(".csv-site-checkbox");
      var pickedInGroup = 0;
      checkboxes.forEach(function (cb) {
        var siteId = parseInt(cb.getAttribute("data-site-id"), 10);
        var on = state.csvSelectedIds.has(siteId);
        cb.checked = on;
        if (on) pickedInGroup++;
      });
      var groupCb = groupEl.querySelector(".csv-group-checkbox");
      groupCb.checked = checkboxes.length > 0 && pickedInGroup === checkboxes.length;
      groupCb.indeterminate = pickedInGroup > 0 && pickedInGroup < checkboxes.length;
      var pickedLabel = groupEl.querySelector(".csv-group-picked");
      if (pickedLabel) pickedLabel.textContent = pickedInGroup;
    });

    el.csvPickedCount.innerHTML = "선택된 사업장 <b>" + pickedTotal + "개</b> — 각 사업장이 시트 1개로 생성됩니다";
    el.csvDownloadBtn.disabled = pickedTotal === 0;
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Storage에서 사진 원본을 받아 엑셀에 삽입할 수 있는 ArrayBuffer로 바꿔준다. 실패하면 null
  // (썸네일 하나 실패했다고 전체 내보내기가 멈추지 않도록).
  function getPhotoBuffer(path) {
    return supabase.storage.from(PHOTO_BUCKET).download(path).then(function (res) {
      if (res.error || !res.data) return null;
      return res.data.arrayBuffer();
    }).catch(function () { return null; });
  }

  // 엑셀 시트 이름 규칙(31자 제한, \/?*[]: 금지, 중복 불가)에 맞게 사업장명을 다듬는다.
  function sanitizeSheetName(name, usedNames) {
    var clean = (name || "사업장").replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").trim();
    if (!clean) clean = "사업장";
    if (clean.length > 31) clean = clean.slice(0, 31);
    var base = clean, n = 2;
    while (usedNames[clean]) {
      var suffix = "(" + n + ")";
      clean = base.slice(0, 31 - suffix.length) + suffix;
      n++;
    }
    usedNames[clean] = true;
    return clean;
  }

  var XL = {
    header: { argb: "FFEEF3FA" },
    label: { argb: "FFF9F9F7" },
    border: { argb: "FFE1E0D9" },
    good: { argb: "FF0CA30C" },
    warning: { argb: "FFC98500" },
    neutral: { argb: "FF898781" },
    white: { argb: "FFFFFFFF" }
  };

  function xlThinBorder() {
    var side = { style: "thin", color: XL.border };
    return { top: side, left: side, bottom: side, right: side };
  }

  var UNIT_COLS = 8; // 구분/사진/설치위치/MAC주소/IP/게이트웨이/서브넷마스크/호스트IP

  // C열(설치위치)은 글자수가 긴 경우가 많아 70(≈560px)으로 넓게 잡는다. 나머지 컬럼은 기존 값 유지.
  var COL_WIDTH_UNITS = [16, 10, 70, 20, 15, 15, 15, 15]; // A~H
  var PX_PER_UNIT = 8; // "너비70 = 560px" 기준 환산치

  // 사진(GST-502 등 기타사진) 배치는 셀 폭이 아니라 실제 픽셀 간격으로 계산해서,
  // C열처럼 특정 컬럼만 넓어져도 사진들 간격이 어긋나지 않게 한다.
  function pxToColAnchor(colWidthsPx, xPx) {
    var acc = 0;
    for (var i = 0; i < colWidthsPx.length; i++) {
      if (xPx < acc + colWidthsPx[i] || i === colWidthsPx.length - 1) {
        return i + Math.max(0, xPx - acc) / colWidthsPx[i];
      }
      acc += colWidthsPx[i];
    }
    return 0;
  }

  // 사업장 하나를 워크시트 한 장으로 채운다. 담당업체/설치업체 정보는 넣지 않는다.
  async function addSiteSheet(workbook, siteId, usedNames) {
    var site = state.sites.find(function (s) { return s.id === siteId; });
    if (!site) return;

    var sheet = workbook.addWorksheet(sanitizeSheetName(site.name, usedNames));
    sheet.columns = COL_WIDTH_UNITS.map(function (w) { return { width: w }; });
    var colWidthsPx = COL_WIDTH_UNITS.map(function (w) { return w * PX_PER_UNIT; });

    var r = 1;

    // 제목 + 상태
    sheet.mergeCells(r, 1, r, 5);
    var titleCell = sheet.getCell(r, 1);
    titleCell.value = site.name;
    titleCell.font = { bold: true, size: 16 };
    var statusColor = site.status === "완료" ? XL.good : site.status === "설치예정" ? XL.warning : XL.neutral;
    sheet.mergeCells(r, 6, r, UNIT_COLS);
    var statusCell = sheet.getCell(r, 6);
    statusCell.value = site.status || "미착수";
    statusCell.font = { bold: true, color: XL.white };
    statusCell.alignment = { horizontal: "center", vertical: "middle" };
    statusCell.fill = { type: "pattern", pattern: "solid", fgColor: statusColor };
    sheet.getRow(r).height = 26;
    r += 2;

    // 기본 정보 (라벨 | 값 형태로 한 줄씩)
    var kvRows = [
      ["주소", site.address],
      ["설치일", site.install_date],
      ["현장 담당자", [site.site_contact_name, site.site_contact_phone].filter(Boolean).join(" · ")],
      ["담당자 이메일", site.site_contact_email],
      ["모니터링 PC", [site.monitor_location, site.monitor_pc_ip].filter(Boolean).join(" / ")],
      ["최종 수정", site.updated_by ? site.updated_by + " · " + formatDateTime(site.updated_at) : ""],
      ["비고", site.note]
    ];
    kvRows.forEach(function (kv) {
      var labelCell = sheet.getCell(r, 1);
      labelCell.value = kv[0];
      labelCell.font = { bold: true, color: { argb: "FF52514E" } };
      labelCell.fill = { type: "pattern", pattern: "solid", fgColor: XL.label };
      labelCell.border = xlThinBorder();
      sheet.mergeCells(r, 2, r, UNIT_COLS);
      var valueCell = sheet.getCell(r, 2);
      valueCell.value = kv[1] || "-";
      valueCell.border = xlThinBorder();
      r++;
    });
    r++;

    // 품목별 예정/실제 수량 — C열(설치위치용으로 넓힌 컬럼)은 건너뛰고 D열에 실제수량을 배치해서
    // 넓은 빈 셀 사이에 숫자가 붕 뜨는 걸 피한다.
    var inst = state.installBysite[siteId] || {};
    var headRow = sheet.getRow(r);
    [[1, "품목"], [2, "예정수량"], [4, "실제수량"]].forEach(function (pair) {
      var c = headRow.getCell(pair[0]);
      c.value = pair[1];
      c.font = { bold: true, color: { argb: "FF52514E" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: XL.header };
      c.border = xlThinBorder();
    });
    r++;
    PRODUCTS.forEach(function (p) {
      var row = inst[p] || { planned_qty: 0, actual_qty: null };
      var planned = row.planned_qty != null ? row.planned_qty : 0;
      var actual = row.actual_qty;
      var nameCell = sheet.getCell(r, 1); nameCell.value = PRODUCT_INFO[p].label; nameCell.border = xlThinBorder();
      var plannedCell = sheet.getCell(r, 2); plannedCell.value = planned; plannedCell.alignment = { horizontal: "right" }; plannedCell.border = xlThinBorder();
      var actualCell = sheet.getCell(r, 4);
      actualCell.value = actual != null ? actual : "-";
      actualCell.alignment = { horizontal: "right" };
      actualCell.border = xlThinBorder();
      if (actual != null) actualCell.font = { bold: true, color: actual >= planned ? XL.good : XL.warning };
      r++;
    });
    r++;

    // 유닛별 설치위치·네트워크 정보 (+사진)
    var units = state.unitsBysite[siteId] || { D: [], B: [], C: [] };
    var unitHeaders = ["구분", "사진", "설치위치", "MAC주소", "IP", "게이트웨이", "서브넷마스크", "호스트IP"];
    var unitHeadRow = sheet.getRow(r);
    unitHeaders.forEach(function (h, i) {
      var c = unitHeadRow.getCell(i + 1);
      c.value = h;
      c.font = { bold: true, color: { argb: "FF52514E" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: XL.header };
      c.border = xlThinBorder();
    });
    r++;

    var unitRows = [];
    (units.D || []).slice().sort(function (a, b) { return a.unit_no - b.unit_no; }).forEach(function (u) {
      unitRows.push({ label: "SLL-400A " + u.unit_no + "번째", location: u.location, photo_path: u.photo_path, network: false });
    });
    (units.B || []).slice().sort(function (a, b) { return a.unit_no - b.unit_no; }).forEach(function (u) {
      unitRows.push({ label: "GX-8200 " + u.unit_no + "번째", location: u.location, photo_path: u.photo_path, network: false });
    });
    (units.C || []).slice().sort(function (a, b) { return a.unit_no - b.unit_no; }).forEach(function (u) {
      unitRows.push({
        label: "GX-8200 TCP/IP " + u.unit_no + "번째", location: u.location, photo_path: u.photo_path, network: true,
        mac_address: u.mac_address, ip: u.ip, gateway: u.gateway, subnet_mask: u.subnet_mask, host_ip: u.host_ip
      });
    });

    for (var ui = 0; ui < unitRows.length; ui++) {
      var u = unitRows[ui];
      sheet.getCell(r, 1).value = u.label;
      sheet.getCell(r, 3).value = u.location || "-";
      sheet.getCell(r, 4).value = u.network ? (u.mac_address || "-") : "-";
      sheet.getCell(r, 5).value = u.network ? (u.ip || "-") : "-";
      sheet.getCell(r, 6).value = u.network ? (u.gateway || "-") : "-";
      sheet.getCell(r, 7).value = u.network ? (u.subnet_mask || "-") : "-";
      sheet.getCell(r, 8).value = u.network ? (u.host_ip || "-") : "-";
      for (var uc = 1; uc <= UNIT_COLS; uc++) sheet.getCell(r, uc).border = xlThinBorder();
      sheet.getRow(r).height = 34;

      if (u.photo_path) {
        var buf = await getPhotoBuffer(u.photo_path);
        if (buf) {
          var imgId = workbook.addImage({ buffer: buf, extension: "jpeg" });
          sheet.addImage(imgId, { tl: { col: 1.05, row: r - 1 + 0.08 }, ext: { width: 52, height: 39 } });
        }
      }
      r++;
    }
    if (!unitRows.length) {
      sheet.mergeCells(r, 1, r, UNIT_COLS);
      var emptyCell = sheet.getCell(r, 1);
      emptyCell.value = "등록된 설치위치 정보가 없습니다.";
      emptyCell.font = { color: { argb: "FF898781" } };
      r++;
    }
    r++;

    // GST-502 등 기타 사진 (사업장 단위, 최대 5장)
    var sitePhotos = (state.sitePhotosBySite[siteId] || []).slice().sort(function (a, b) { return a.id - b.id; });
    sheet.mergeCells(r, 1, r, UNIT_COLS);
    var photoHeadCell = sheet.getCell(r, 1);
    photoHeadCell.value = "GST-200N 등 기타 사진";
    photoHeadCell.font = { bold: true, color: { argb: "FF52514E" } };
    photoHeadCell.fill = { type: "pattern", pattern: "solid", fgColor: XL.header };
    r++;

    if (sitePhotos.length) {
      var photoRow = r;
      sheet.getRow(photoRow).height = 78;
      var MISC_PHOTO_W = 96, MISC_PHOTO_GAP = 14, MISC_PHOTO_START_X = 6;
      for (var pi = 0; pi < sitePhotos.length; pi++) {
        var pbuf = await getPhotoBuffer(sitePhotos[pi].photo_path);
        if (!pbuf) continue;
        var pImgId = workbook.addImage({ buffer: pbuf, extension: "jpeg" });
        var xPx = MISC_PHOTO_START_X + pi * (MISC_PHOTO_W + MISC_PHOTO_GAP);
        sheet.addImage(pImgId, {
          tl: { col: pxToColAnchor(colWidthsPx, xPx), row: photoRow - 1 + 0.05 },
          ext: { width: MISC_PHOTO_W, height: 72 }
        });
      }
      r = photoRow + 1;
    } else {
      var noPhotoCell = sheet.getCell(r, 1);
      noPhotoCell.value = "등록된 사진이 없습니다.";
      noPhotoCell.font = { color: { argb: "FF898781" } };
      r++;
    }
  }

  async function runCsvExport() {
    var siteIds = state.sites.map(function (s) { return s.id; })
      .filter(function (id) { return state.csvSelectedIds && state.csvSelectedIds.has(id); });
    if (!siteIds.length) return;

    el.csvDownloadBtn.disabled = true;
    try {
      var workbook = new ExcelJS.Workbook();
      var usedNames = {};
      for (var i = 0; i < siteIds.length; i++) {
        el.csvDownloadBtn.textContent = "엑셀 생성 중... (" + (i + 1) + "/" + siteIds.length + ")";
        await addSiteSheet(workbook, siteIds[i], usedNames);
      }
      el.csvDownloadBtn.textContent = "파일 저장 중...";
      var buffer = await workbook.xlsx.writeBuffer();
      var blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      downloadBlob(blob, "설치현황_" + new Date().toISOString().slice(0, 10).replace(/-/g, "") + ".xlsx");
      closeCsvExportModal();
    } catch (err) {
      alert("엑셀 생성에 실패했습니다: " + (err.message || err));
    } finally {
      el.csvDownloadBtn.disabled = false;
      el.csvDownloadBtn.textContent = "엑셀 다운로드";
    }
  }

  // ---------- events ----------
  function bindEvents() {
    el.search.addEventListener("input", renderTable);
    el.filterStatus.addEventListener("change", renderTable);
    el.filterGroup.addEventListener("change", renderTable);
    el.filterInstaller.addEventListener("change", renderTable);
    el.exportBtn.addEventListener("click", openCsvExportModal);
    el.csvModalClose.addEventListener("click", closeCsvExportModal);
    el.csvModal.addEventListener("click", function (e) { if (e.target === el.csvModal) closeCsvExportModal(); });

    el.csvSelectAll.addEventListener("change", function () {
      if (el.csvSelectAll.checked) state.sites.forEach(function (s) { state.csvSelectedIds.add(s.id); });
      else state.csvSelectedIds.clear();
      updateCsvExportUI();
    });

    el.csvGroups.addEventListener("change", function (e) {
      if (e.target.classList.contains("csv-group-checkbox")) {
        var groupEl = e.target.closest(".csv-group");
        var turnOn = e.target.checked;
        groupEl.querySelectorAll(".csv-site-checkbox").forEach(function (cb) {
          var siteId = parseInt(cb.getAttribute("data-site-id"), 10);
          if (turnOn) state.csvSelectedIds.add(siteId); else state.csvSelectedIds.delete(siteId);
        });
        updateCsvExportUI();
      } else if (e.target.classList.contains("csv-site-checkbox")) {
        var siteId = parseInt(e.target.getAttribute("data-site-id"), 10);
        if (e.target.checked) state.csvSelectedIds.add(siteId); else state.csvSelectedIds.delete(siteId);
        updateCsvExportUI();
      }
    });

    el.csvDownloadBtn.addEventListener("click", runCsvExport);

    el.overallCalendarBtn.addEventListener("click", function () {
      openScheduleWindow(null, "전체 사업장");
    });

    el.groupStats.addEventListener("click", function (e) {
      var btn = e.target.closest(".calendar-btn");
      if (!btn) return;
      var groupId = parseInt(btn.getAttribute("data-group-id"), 10);
      var group = state.groupsList.find(function (g) { return g.id === groupId; });
      openScheduleWindow(groupId, group ? group.name : "");
    });

    el.sortInstallDateBtn.addEventListener("click", function () {
      state.installDateSort = state.installDateSort === "asc" ? "desc" : "asc";
      updateSortButton();
      renderTable();
    });

    // 설치업체를 고르면 담당업체는 그 소속으로 자동 동기화되고 잠기며,
    // 설치업체를 다시 미배정으로 되돌리면 담당업체를 직접 고를 수 있게 열어준다.
    el.fInstaller.addEventListener("change", function () {
      if (!state.identity.isAdmin) return;
      if (el.fInstaller.value) {
        var installer = state.installersList.find(function (i) { return String(i.id) === el.fInstaller.value; });
        el.fGroup.value = installer ? installer.group_id : "";
        el.fGroup.disabled = true;
      } else {
        el.fGroup.disabled = false;
      }
    });

    el.tbody.addEventListener("click", function (e) {
      var tr = e.target.closest("tr[data-site-id]");
      if (!tr) return;
      openDetail(parseInt(tr.getAttribute("data-site-id"), 10));
    });

    el.modalClose.addEventListener("click", closeDetail);
    // 바깥(배경) 클릭으로는 닫히지 않게 한다 — 저장 안 하고 실수로 닫히는 걸 방지.
    // X버튼 또는 ESC로만 닫힌다.
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !el.modal.classList.contains("hidden")) closeDetail();
    });

    // ---------- 유닛(GX-8200/TCP-IP)별 설치사진 1장 ----------
    var pendingUnitPhotoTarget = null; // {product, unitNo}
    [el.dUnitsList, el.bUnitsList, el.cUnitsList].forEach(function (list) {
      list.addEventListener("click", function (e) {
        var btn = e.target.closest(".unit-photo-add, .unit-photo-replace");
        if (btn) {
          pendingUnitPhotoTarget = { product: btn.getAttribute("data-product"), unitNo: parseInt(btn.getAttribute("data-unit-no"), 10) };
          el.unitPhotoFileInput.value = "";
          el.unitPhotoFileInput.click();
          return;
        }
        var thumb = e.target.closest(".unit-photo-thumb");
        if (thumb && thumb.getAttribute("src")) window.open(thumb.src, "_blank");
      });
    });
    el.unitPhotoFileInput.addEventListener("change", function () {
      var file = el.unitPhotoFileInput.files[0];
      if (!file || !pendingUnitPhotoTarget) return;
      var target = pendingUnitPhotoTarget;
      pendingUnitPhotoTarget = null;
      uploadUnitPhoto(target.product, target.unitNo, file)
        .then(function () { refreshUnitPhotoDisplay(target.product); })
        .catch(function (err) { alert("사진 업로드에 실패했습니다: " + (err.message || err)); });
    });

    // ---------- GST-502 등 기타 사진 (사업장 단위, 최대 5장) ----------
    el.sitePhotosList.addEventListener("click", function (e) {
      var delBtn = e.target.closest(".site-photo-delete");
      if (delBtn) {
        deleteSitePhoto(parseInt(delBtn.getAttribute("data-photo-id"), 10), delBtn.getAttribute("data-photo-path"));
        return;
      }
      var addBtn = e.target.closest(".site-photo-add");
      if (addBtn) {
        el.sitePhotoFileInput.value = "";
        el.sitePhotoFileInput.click();
        return;
      }
      var thumb = e.target.closest(".site-photo-thumb");
      if (thumb && thumb.getAttribute("src")) window.open(thumb.src, "_blank");
    });
    el.sitePhotoFileInput.addEventListener("change", function () {
      var file = el.sitePhotoFileInput.files[0];
      if (file) addSitePhotoUpload(file);
    });

    el.saveAllBtn.addEventListener("click", handleSaveAll);
    el.productTbody.addEventListener("input", function (e) {
      if (!e.target.classList.contains("f-actual-qty")) return;
      var rowEl = e.target.closest("tr[data-product]");
      var product = rowEl.getAttribute("data-product");
      if (product !== "B" && product !== "D") return; // C는 change(포커스 아웃)에서 처리 — 삭제 선택 플로우 때문
      renderUnits(product, state.activeSiteId, e.target.value, state.activeEditable);
    });
    el.productTbody.addEventListener("change", function (e) {
      if (!e.target.classList.contains("f-actual-qty")) return;
      var rowEl = e.target.closest("tr[data-product]");
      if (rowEl.getAttribute("data-product") !== "C") return;
      handleCActualQtyChange(e.target.value);
    });
    el.cUnitsList.addEventListener("focusout", function (e) {
      if (e.target.getAttribute("data-field") !== "mac_address") return;
      e.target.value = formatMacAddress(e.target.value);
    });
    el.cUnitsList.addEventListener("change", function (e) {
      if (!e.target.classList.contains("unit-remove-checkbox")) return;
      if (!state.cRemoval) return;
      var idx = parseInt(e.target.getAttribute("data-idx"), 10);
      state.cRemoval.units.splice(idx, 1);
      if (state.cRemoval.units.length <= state.cRemoval.target) exitCRemovalMode();
      else renderCRemovalUI();
    });
  }

  // ---------- init ----------
  async function init() {
    bindEvents();
    el.tbody.innerHTML = '<tr class="empty-row"><td colspan="10">불러오는 중...</td></tr>';
    try {
      await loadAll();
      renderIdentity();
      renderFilterOptions();
      renderTable();

      var hashMatch = /^#site-(\d+)$/.exec(window.location.hash);
      if (hashMatch) openDetail(parseInt(hashMatch[1], 10));
    } catch (e) {
      el.tbody.innerHTML = '<tr class="empty-row"><td colspan="10">데이터를 불러오지 못했습니다: ' + esc(e.message || e) + "</td></tr>";
      console.error(e);
    }
  }

  init();
})();
