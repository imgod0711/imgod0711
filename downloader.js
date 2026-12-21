// downloader.js — 외부 JS 로더 북마크릿이 불러오는 본체
// UI는 Apple HIG 원칙 적용: 유리 재질 패널, 위계 있는 타이포, 44pt 터치 타깃,
// 주요 행동 하나만 강조, 정직한 진행률, 라이트/다크 자동 대응.
(async () => {
  const doc = document;
  const VER = "1.2.82-dev";
  const old = doc.getElementById("_v");
  if (old) {
    if (old._r) return;
    old.remove();
  }
  const abs = (u, base) => new URL(u, base || location.href).href;
  const fail = (m) => { throw Error(m); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const reducedTransparency = matchMedia("(prefers-reduced-transparency: reduce)").matches;
  const bgAlpha = reducedTransparency ? ".97" : ".62"; // 리퀴드 글래스: 뒤가 비치되 텍스트는 읽히게 // 투명도 줄이기 설정이면 패널을 거의 불투명하게 (HIG)
  const panelBlur = reducedTransparency ? "none" : "blur(20px) saturate(2.1) brightness(1.08) contrast(1.02)"; // 투명도 줄이기면 블러도 꺼서 뒤 내용이 비치지 않게
  const moreContrast = matchMedia("(prefers-contrast: more)").matches; // 대비 강화 설정이면 보조 텍스트·테두리를 진하게
  const forcedColors = matchMedia("(forced-colors: active)").matches; // Windows 고대비에선 그림자·배경이 강제 팔레트로 대체됨
  // 가로 모드 노치: 좌우 safe-area만큼 너비를 줄이고 중심을 그 차이만큼 옮겨 양쪽 여백이 같아지게 (env 미지원 브라우저는 기존 선언 유지)
  const panelMaxW = "calc(100% - 24px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px))";
  const panelW = `min(560px,${panelMaxW})`;
  const panelLeft = "calc(50% + (env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px)) / 2)";
  const dark = (() => {
    // 사이트 배경 밝기를 먼저 보고, 투명하면 시스템 설정을 따른다
    for (const node of [doc.body, doc.documentElement]) {
      if (!node) continue;
      const m = getComputedStyle(node).backgroundColor.match(/[\d.]+/g);
      if (!m || m.length < 3) continue;
      const [r, g, b, a = 1] = m.map(Number);
      if (a === 0) continue;
      return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
    }
    return matchMedia("(prefers-color-scheme: dark)").matches;
  })();

  // ================= 비디오 후보 찾기 =================
  const cand = new Map(); // url -> {u,type,score}
  const addCand = (raw, score) => {
    if (!raw) return;
    let u;
    try { u = abs(String(raw).trim()); } catch { return; }
    const m = u.match(/\.(m3u8|mpd|mp4|webm|mov|m4v)(?:[?#]|$)/i);
    if (!m) return;
    const type = m[1].toLowerCase() === "m3u8" ? "HLS" : m[1].toLowerCase() === "mpd" ? "DASH" : "FILE";
    let s = score + (type === "FILE" ? 0 : 20);
    const low = u.toLowerCase();
    if (/master|playlist|index|main|stream/.test(low)) s += 8;
    const isAd = /ad[sx]?[._/-]|preview|trailer|sample|thumb|teaser|promo|banner|logo|icon|sprite|doubleclick|googlesyndication|adservice/.test(low);
    if (isAd) s -= 35;
    if (/1080|720|2160|4k/.test(low)) s += 4;
    if (/(360|240|144)p?\b/.test(low)) s -= 6;
    try { if (new URL(u).host === location.host) s += 3; } catch {}
    const prev = cand.get(u);
    if (!prev || prev.score < s) cand.set(u, { u, type, score: s, ad: isAd });
  };
  const scanText = (txt, score) => {
    if (!txt) return;
    const clean = txt
      .replace(/&amp;/g, "&")
      .replace(/\\\//g, "/")
      .replace(/\\u0026/gi, "&")
      .replace(/\\u003d/gi, "=");
    (clean.match(/[^\s"'<>\\]+?\.(?:m3u8|mpd|mp4|webm|mov|m4v)(?:\?[^\s"'<>\\]*)?/gi) || [])
      .forEach((u) => addCand(u, score));
  };
  const scanRoot = (root, baseScore) => {
    // video/source 태그와 data-* 속성
    root.querySelectorAll("video,source").forEach((el) => {
      addCand(el.currentSrc || el.src, baseScore + 30);
      ["data-src", "data-url", "data-video", "data-hls", "data-stream", "data-file"]
        .forEach((a) => addCand(el.getAttribute && el.getAttribute(a), baseScore + 18));
    });
    root.querySelectorAll("[data-src],[data-url],[data-video],[data-hls],[data-stream]")
      .forEach((el) => {
        ["data-src", "data-url", "data-video", "data-hls", "data-stream"]
          .forEach((a) => addCand(el.getAttribute(a), baseScore + 10));
      });
    // og:video / twitter stream 메타
    root.querySelectorAll(
      'meta[property="og:video"],meta[property="og:video:url"],meta[property="og:video:secure_url"],meta[name="twitter:player:stream"]'
    ).forEach((el) => addCand(el.content, baseScore + 25));
    // 스크립트 안의 URL
    root.querySelectorAll("script").forEach((el) => scanText(el.textContent, baseScore + 12));
    // 섀도우 DOM 안의 video
    root.querySelectorAll("div,section,article,main").forEach((el) => {
      if (el.shadowRoot) {
        el.shadowRoot.querySelectorAll("video,source").forEach((v) =>
          addCand(v.currentSrc || v.src, baseScore + 28));
      }
    });
  };
  const collect = () => {
    // 1) 실제로 네트워크로 불러온 리소스 (가장 신뢰도 높음, 최근일수록 가점)
    try {
      const res = performance.getEntriesByType("resource");
      res.forEach((r, idx) => {
        let s = 60 + (idx / Math.max(1, res.length)) * 20;
        if (r.initiatorType === "fetch" || r.initiatorType === "xmlhttprequest") s += 8;
        addCand(r.name, s);
      });
    } catch {}
    // 2) 현재 문서
    scanRoot(doc, 40);
    // 3) 같은 출처 iframe 내부
    doc.querySelectorAll("iframe").forEach((fr) => {
      try {
        if (fr.contentDocument) scanRoot(fr.contentDocument, 35);
      } catch {} // 교차 출처는 접근 불가
    });
    // 4) 그래도 없으면 전체 HTML 스캔 (느리므로 마지막 수단)
    if (!cand.size) {
      try { scanText(doc.documentElement.innerHTML, 30); } catch {}
    }
  };
  collect();
  if (!cand.size) {
    // 패널 먼저 띄우고 탐색 표시, 재생 시작/늦은 플레이어 자동 감지 (최대 2.5초)
    const searching = doc.createElement("div");
    searching.id = "_v";
    searching._r = true; // 탐색 중 재실행하면 패널이 중복으로 쌓이지 않게
    searching.style.cssText =
      "position:fixed!important;top:12px;top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);" +
      "z-index:2147483647;background:" + (dark ? "rgba(28,28,30," : "rgba(250,250,252,") + bgAlpha + ");color:" + (dark ? "#f5f5f7" : "#1c1c1e") + ";border-radius:16px;cursor:pointer;" +
      "-webkit-backdrop-filter:" + panelBlur + ";backdrop-filter:" + panelBlur + ";" + // 본 패널과 같은 유리 재질 (투명도 줄이기 설정도 함께 따름)
      "padding:14px 18px;font:15px system-ui,sans-serif;-webkit-text-size-adjust:100%;text-size-adjust:100%;box-shadow:0 12px 40px rgba(0,0,0,.28);" +
      "max-width:calc(100% - 24px);box-sizing:border-box;text-align:center";
    searching.style.maxWidth = panelMaxW;
    searching.style.left = panelLeft;
    searching.style.colorScheme = dark ? "dark" : "light"; // 본 패널과 같은 사이트 테마
    searching.lang = "ko"; // 페이지 언어와 달라도 한국어 UI로 읽히게
    searching.setAttribute("role", "status"); // 스크린리더에도 탐색 중임을 알림
    doc.documentElement.append(searching);
    searching.textContent = "동영상 탐색 중… 재생을 시작해 보세요 · 눌러서 취소"; // DOM에 붙인 뒤 텍스트를 넣어야 라이브 영역으로 읽히는 기기가 있음
    let cancelled = false;
    searching.onclick = () => { cancelled = true; searching.remove(); };
    const deadline = Date.now() + 1200; // 이미지 전용 페이지에서 오래 기다리지 않게
    while (!cand.size && !cancelled && Date.now() < deadline) {
      await sleep(500);
      if (!cancelled) collect();
    }
    searching.remove();
    if (cancelled) return;
  }
  const allCands = [...cand.values()].sort((a, b) => b.score - a.score);
  const nonAd = allCands.filter((c) => !c.ad); // 광고·프리뷰 후보 제외 (전부 광고면 유지)
  const list = (nonAd.length ? nonAd : allCands).slice(0, 50);

  // ================= 제목 찾기 =================
  const titles = new Map();
  const BAD = [
    /^\d{1,2}:\d{2}(:\d{2})?$/,                       // 재생 시간 05:09
    /^[\d.,\s]+$/,                                     // 숫자만
    /^\d{4}[-./]\d{1,2}[-./]\d{1,2}/,                  // 날짜
    /(조회수|views?|댓글|comments?|좋아요|likes?)\s*[\d.,]+/i,
    /^[\d.,]+\s*(만|천)?\s*(회|개|MB|GB|KB)$/i,
    /^\d{3,4}p$/i,                                     // 1080p
    /^(동영상|비디오|video|재생|play|로그인|login|홈|home|메뉴|menu)$/i,
  ];
  const addTitle = (raw, score) => {
    if (!raw) return;
    let t = String(raw)
      .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\s+/g, " ")
      .trim();
    if (t.length < 3 || t.length > 100) return;
    if (typeof siteName !== "undefined" && siteName && t.toLowerCase() === siteName.toLowerCase()) return;
    if (/^https?:\/\//i.test(t)) return;
    if (BAD.some((re) => re.test(t))) return;
    let s = score;
    if (t.length >= 5 && t.length <= 60) s += 10;       // 적당한 길이
    if (/[|·\-–—:]/.test(t)) s -= 4;                    // 구분자 많은 SEO 제목 감점
    if (/메뉴|댓글|추천|관련|인기|최신/.test(t)) s -= 30;
    const prev = titles.get(t);
    if (!prev || prev < s) titles.set(t, s);
  };
  const siteName = (doc.querySelector('meta[property="og:site_name"]') || {}).content || "";
  const stripSite = (t) => {
    if (!t) return t;
    let out = String(t).trim();
    if (siteName) {
      out = out.replace(new RegExp("\\s*[|·\\-–—:]\\s*" + siteName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", "i"), "");
      out = out.replace(new RegExp("^" + siteName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*[|·\\-–—:]\\s*", "i"), "");
    }
    return out;
  };
  // JSON-LD (VideoObject면 가점, name/headline 재귀 탐색)
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((el) => {
    try {
      const walk = (v) => {
        if (!v || typeof v !== "object") return;
        const bonus = /VideoObject/i.test(v["@type"] || "") ? 15 : 0;
        if (typeof v.name === "string") addTitle(stripSite(v.name), 105 + bonus);
        if (typeof v.headline === "string") addTitle(stripSite(v.headline), 105 + bonus);
        Object.values(v).forEach(walk);
      };
      walk(JSON.parse(el.textContent));
    } catch {}
  });
  doc.querySelectorAll("script").forEach((el) => {
    const m = el.textContent.match(/"(?:headline|title|name)"\s*:\s*"([^"]{3,100})"/);
    if (m) addTitle(m[1], 90);
  });
  const meta = (sel, score) =>
    doc.querySelectorAll(sel).forEach((el) => addTitle(stripSite(el.content), score));
  meta('meta[property="og:title"]', 95);
  meta('meta[name="twitter:title"]', 92);
  meta('meta[name="title"]', 85);
  doc.querySelectorAll('[itemprop="name"]').forEach((el) =>
    addTitle(el.getAttribute("content") || el.textContent, 88));
  const videoEl = doc.querySelector("video");
  if (videoEl) {
    addTitle(videoEl.getAttribute("aria-label"), 90);
    addTitle(videoEl.getAttribute("title"), 88);
  }
  doc.querySelectorAll("h1").forEach((el) => addTitle(el.textContent, 85));
  doc.querySelectorAll("h2").forEach((el) => addTitle(el.textContent, 60));
  // 탭 제목: 구분자로 나눠 사이트명 조각은 감점
  const tabParts = doc.title.split(/\s*[|·\-–—:]\s*/).filter(Boolean);
  tabParts.forEach((part, idx) => addTitle(part, 55 + idx * 2));
  if (tabParts.length > 1) addTitle(tabParts[0], 70);
  // DOM 텍스트 스캔 (보이는 것만, 제목다운 클래스/위치 가점)
  const videoRect = videoEl ? videoEl.getBoundingClientRect() : null;
  [...doc.querySelectorAll("div,p,span,a")].slice(0, 4000).forEach((el) => {
    if (!el.offsetWidth && !el.offsetHeight) return; // 숨김 요소 제외
    const txt = [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join(" ")
      .trim();
    if (txt.length < 4) return;
    let s = 45;
    const key = ((el.className || "") + " " + (el.id || "")).toLowerCase();
    if (/title|subject|headline|heading/.test(key)) s += 30;
    if (el.closest("nav,footer,aside,header")) s -= 40;
    if (videoEl && (videoEl.compareDocumentPosition(el) & 4)) s += 15; // 영상 뒤쪽
    if (videoRect && /title|subject|headline|heading/.test(key)) {
      const dist = Math.abs(el.getBoundingClientRect().top - videoRect.bottom);
      if (dist < 200) s += 12; else if (dist < 600) s += 5;
    }
    addTitle(txt, s);
  });
  const title = ([...titles.entries()].sort((a, b) => b[1] - a[1])[0] || ["video"])[0];

  // ================= UI (HIG) =================
  // 사이트 CSS 간섭과 CSP(style-src)가 인라인 <style>을 막는 경우를 피하려고
  // 섀도우 DOM + CSSOM(style 속성 직접 설정)으로만 스타일링한다.
  const C = dark
    ? { text: "#f5f5f7", sub: moreContrast ? "#e5e5ea" : "#c7c7cc", bg: `rgba(28,28,30,${bgAlpha})`, border: `rgba(255,255,255,${moreContrast ? ".35" : ".14"})`,
        row: "rgba(120,120,128,.20)", accent: "#0a84ff", accentBg: "rgba(10,132,255,.22)",
        danger: "#ff453a", dangerBg: "rgba(255,69,58,.16)", track: "rgba(120,120,128,.35)" }
    : { text: "#1c1c1e", sub: moreContrast ? "#3a3a3c" : "#48484a", bg: `rgba(250,250,252,${bgAlpha})`, border: `rgba(60,60,67,${moreContrast ? ".38" : ".18"})`,
        row: "rgba(120,120,128,.10)", accent: "#007aff", accentBg: "rgba(0,122,255,.14)",
        danger: "#ff3b30", dangerBg: "rgba(255,59,48,.12)", track: "rgba(120,120,128,.25)" };
  const el = (tag, css, text) => {
    const e = doc.createElement(tag);
    if (css) e.style.cssText = css;
    if (text != null) e.textContent = text;
    return e;
  };
  const panel = doc.createElement("div");
  panel.id = "_v";
  panel.lang = "ko"; // 섀도우 DOM 안 한국어 UI가 페이지 언어로 읽히지 않게
  panel.style.cssText =
    "position:fixed!important;top:12px;top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);" +
    "width:min(560px,calc(100% - 24px));max-height:calc(100vh - 24px);" +
    "max-height:calc(100dvh - max(24px,env(safe-area-inset-top) + 12px));overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable;" + // safe-area만큼 top이 내려가도 패널 아래쪽이 화면 밖으로 밀리지 않게
    "margin:0;padding:0;z-index:2147483647;box-sizing:border-box;contain:layout style paint";
  panel.style.width = panelW;
  panel.style.left = panelLeft;
  panel.style.colorScheme = dark ? "dark" : "light"; // 패널 테마와 스크롤바 등 시스템 렌더링 색을 맞춤 (사이트 테마와 달라도 패널 안은 일관)
  const root = panel.attachShadow({ mode: "open" });
  const card = el("div",
    "box-sizing:border-box;direction:ltr;text-align:left;overflow-wrap:anywhere;word-break:break-word;max-width:100%;-webkit-text-size-adjust:100%;text-size-adjust:100%;" + // iOS 가로 모드 텍스트 자동 확대가 패널 레이아웃을 깨지 않게
    "font:15px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;" +
    `color:${C.text};background:linear-gradient(135deg,rgba(255,255,255,${dark ? ".14" : ".45"}),rgba(255,255,255,0) 42%),${C.bg};` +
    `-webkit-backdrop-filter:${panelBlur};backdrop-filter:${panelBlur};` +
    `border:.5px solid ${C.border};border-radius:30px;padding:20px;position:relative;overflow:hidden;` +
    `box-shadow:0 18px 50px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,${dark ? ".28" : ".65"}),inset 0 -1px 0 rgba(255,255,255,${dark ? ".08" : ".25"}),inset 1px 0 0 rgba(255,255,255,${dark ? ".10" : ".35"})`);
  // 인라인 스타일로는 못 거는 상태 규칙만 섀도우 스타일로: 탭 하이라이트·더블탭 줌 지연·길게 눌러 텍스트 선택/썸네일 드래그 간섭 제거, 키보드 포커스 링 보장, 비활성 버튼은 클릭 커서 제거, 인쇄 시 패널 숨김
  card.className = "glass";
  root.append(el("style", null,
    `@media print{:host{display:none!important}}button{-webkit-tap-highlight-color:transparent;touch-action:manipulation;user-select:none}button img{pointer-events:none}button:focus-visible{outline:2px solid ${C.accent};outline-offset:2px}button:disabled{cursor:default!important}` +
    `.glass::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:linear-gradient(115deg,rgba(255,255,255,${dark ? ".22" : ".55"}) 0%,rgba(255,255,255,0) 28%,rgba(255,255,255,0) 72%,rgba(255,255,255,${dark ? ".10" : ".30"}) 100%)}` +
    `.glass::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:inset 0 0 0 .5px rgba(255,255,255,${dark ? ".35" : ".7"}),inset 0 12px 24px -12px rgba(255,255,255,${dark ? ".35" : ".8"}),inset 0 -12px 24px -16px rgba(255,255,255,${dark ? ".18" : ".45"})}`), card);

  const head = el("div", "position:relative;box-sizing:border-box;padding-right:44px;min-height:32px;touch-action:none;cursor:grab");
  head.addEventListener("pointerdown", (e) => { // 제목 영역 드래그로 패널 이동
    if (e.target === closeBtn) return;
    const r = panel.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    panel.style.transform = "none";
    panel.style.left = r.left + "px";
    panel.style.top = r.top + "px";
    head.setPointerCapture(e.pointerId);
    const move = (ev) => {
      panel.style.left = Math.min(Math.max(0, ev.clientX - dx), innerWidth - r.width) + "px";
      panel.style.top = Math.min(Math.max(0, ev.clientY - dy), innerHeight - 60) + "px";
    };
    const up = () => { head.removeEventListener("pointermove", move); head.removeEventListener("pointerup", up); };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
  });
  const grabber = el("div", `width:36px;height:5px;border-radius:3px;background:${C.sub};opacity:.45;margin:0 auto 12px;transform:translateX(22px);box-sizing:border-box`); // 드래그 손잡이 (head 오른쪽 패딩 44px만큼 보정해 중앙 정렬)
  head.append(grabber);
  const titleBox = el("div", "flex:1;min-width:0;box-sizing:border-box");
  const ttl = el("div",
    "font-size:17px;font-weight:600;letter-spacing:-.2px;white-space:normal;overflow-wrap:anywhere;word-break:keep-all;box-sizing:border-box",
    title);
  const sub = el("div", `font-size:13px;color:${C.sub};margin-top:2px;box-sizing:border-box`,
    list.length ? `후보 ${list.length}개 · ${VER}` : `동영상을 찾지 못했어요 · ${VER}`);
   titleBox.append(ttl, sub);
  const closeBtn = el("button",
    `width:44px;height:44px;margin:-6px -6px 0 0;border:0;cursor:pointer;background:radial-gradient(circle,rgba(120,120,128,.16) 0 16px,transparent 16px);color:${C.sub};font-size:15px;position:absolute;right:0;top:0;box-sizing:border-box;padding:0`, // 터치 44px(HIG), 보이는 원은 32px 유지
    "✕\uFE0E"); // 텍스트 표시 강제: 기기별 이모지 렌더링 방지 (↓와 같은 처리)
  closeBtn.setAttribute("aria-label", "닫기");
  const collapseBtn = el("button",
    `position:absolute;right:44px;top:0;width:44px;height:44px;border:0;cursor:pointer;background:transparent;color:${C.sub};font-size:15px;box-sizing:border-box;padding:0`,
    "▾");
  collapseBtn.setAttribute("aria-label", "축소 패널로 변경");
  collapseBtn.onclick = () => collapse();
  head.append(titleBox, collapseBtn, closeBtn);
  card.append(head);

  const listEl = el("div",
    "margin:14px 0 4px;display:flex;flex-direction:column;gap:6px !important;max-height:38vh;max-height:38dvh;overflow-y:auto;scrollbar-gutter:stable;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;box-sizing:border-box"); // 목록 높이도 패널처럼 dvh 기준 (vh 폴백 먼저 선언)
  listEl.setAttribute("role", "group"); // 다중 선택 체크박스 묶음 (radiogroup 아님)
  listEl.setAttribute("aria-label", "다운로드 후보");
  card.append(listEl);


  // 받은 기록 (이 사이트 브라우저 저장소)
  const histKey = (u) => { try { const x = new URL(u); return x.host + x.pathname; } catch { return u; } };
  const doneHist = (() => { try { const v = JSON.parse(localStorage.getItem("_dl_done") || "[]"); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); } })();
  const selected = new Set(list.length === 1 ? [0] : []); // 다중 선택일 땐 미리 선택하지 않음
  const rowCss = (on) =>
    "position:relative;display:grid;grid-template-columns:128px minmax(0,1fr);align-items:center;column-gap:10px;text-align:left;min-height:84px;flex:none;padding:6px 10px;border-radius:12px;font-size:15px;line-height:1.35;" +
    `border:0;cursor:pointer;width:100%;box-sizing:border-box;font:inherit;color:${C.text};` +
    `background:${on ? C.accentBg : C.row};box-shadow:${on ? `inset 0 0 0 1.5px ${C.accent},` : ""}inset 0 1px 0 rgba(255,255,255,${dark ? ".14" : ".5"})` +
    (forcedColors && on ? ";outline:2px solid Highlight;outline-offset:-2px" : ""); // 고대비에선 box-shadow가 사라져 선택 테두리를 outline으로 유지 (✓도 병행)
  const thumbSrcs = [...new Set([
    videoEl && videoEl.poster,
    (doc.querySelector('meta[property="og:image"]') || {}).content,
    (doc.querySelector('meta[name="twitter:image"]') || {}).content,
    ...[...doc.querySelectorAll("img")].slice(0, 5).map((im) => im.currentSrc || im.src),
  ].filter(Boolean))];
  const thumbSrc = thumbSrcs[0] || "";
  const refreshSelection = () => {
    rows.forEach((r, i) => {
      const on = selected.has(i);
      r.setAttribute("aria-checked", on ? "true" : "false");
      r.style.cssText = rowCss(on);
      r.firstChild.style.visibility = on ? "visible" : "hidden";
    });
    if (typeof selRow !== "undefined") {
      const all = selected.size >= list.length;
      selRow.textContent = all ? "전체 해제" : "전체 선택";
      selRow.style.background = all ? C.accent : C.accentBg; // 활성화/비활성화 구분
      selRow.style.color = all ? "#fff" : C.accent;
    }
    primaryBtn.textContent = selected.size > 1 ? `다운로드 (${selected.size}개 동시)` :
      !selected.size && selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` : "다운로드";
    primaryBtn.disabled = !selected.size && !selectedImgs.size;
    primaryBtn.style.opacity = selected.size || selectedImgs.size ? "1" : ".45";
  };
  const selRow = el("button",
    `flex:1;min-height:32px;padding:0 12px;border-radius:16px;border:0;cursor:pointer;font:inherit;font-size:13px;font-weight:600;background:${C.accentBg};color:${C.accent};box-sizing:border-box`,
    "전체 선택");
  selRow.onclick = () => {
    if (selected.size >= list.length) selected.clear();
    else list.forEach((_, i) => selected.add(i));
    refreshSelection();
  };
  const selBtnRow = el("div", "display:flex;gap:8px;margin-top:10px;box-sizing:border-box");
  selBtnRow.append(selRow);
  if (list.length > 1) card.insertBefore(selBtnRow, listEl);
  const probeCand = async (c) => { // 실제로 받을 수 있는 영상인지 확인
    try {
      const r = await fetch(c.u, { method: "HEAD" });
      if (r.ok) {
        const ct = (r.headers.get("content-type") || "").toLowerCase();
        if (!ct || /video|mpegurl|octet-stream|mp4|webm/.test(ct)) return true;
        return false; // HTML 등 진짜 동영상이 아님
      }
      if (r.status === 403 || r.status === 404) return false;
    } catch {}
    try {
      const r = await fetch(c.u, { headers: { Range: "bytes=0-1023" } });
      if (!r.ok && r.status !== 206) return false;
      if (c.type === "HLS") return (await r.text()).includes("#EXTM3U");
      return true;
    } catch { return false; }
  };
  const rows = list.map((c, idx) => {
    const b = el("div", rowCss(list.length === 1 && idx === 0));
    b.setAttribute("role", "checkbox");
    b.setAttribute("aria-checked", list.length === 1 && idx === 0 ? "true" : "false");
    let host = "";
    try { host = new URL(c.u).host; } catch {}
    if (host) b.title = host; // 말줄임된 host 전체를 툴팁으로 확인 (전체 URL·서명 쿼리는 노출하지 않음)
    const check = el("span",
      `position:absolute;left:4px;top:2px;z-index:1;width:20px;text-align:center;color:${C.accent};font-weight:700;visibility:${list.length === 1 && idx === 0 ? "visible" : "hidden"};box-sizing:border-box;text-shadow:0 1px 3px rgba(0,0,0,.5)`,
      "●"); // 텍스트 표시 강제: 기기별 이모지 렌더링 방지
    check.setAttribute("aria-hidden", "true"); // 선택 상태는 aria-checked가 전달, ✓는 장식
    const meta = el("span", "flex:1;min-width:0;box-sizing:border-box"); // 이미지 항목과 같은 표시
    const resM = c.u.match(/(\d{3,4})x(\d{3,4})/) || c.u.match(/(2160|1440|1080|720|480|360|240)p?\b/i);
    const resHint = resM && resM[2] ? `${resM[1]}×${resM[2]}`
      : (idx === 0 && videoEl && videoEl.videoWidth ? `${videoEl.videoWidth}×${videoEl.videoHeight}` : ""); // 해상도는 n×n 형식
    const ext = c.type === "FILE" ? (c.u.match(/\.(mp4|webm|mov|m4v)/i)?.[1] || "mp4") :
      c.type === "DASH" ? "mp4" : "ts";
    const fileName = ((location.hostname.replace(/^www\./, "") || "video") + "_" + title) + "." + ext;
    const wrap = "display:block;max-width:100%;overflow-wrap:break-word;word-break:break-word;box-sizing:border-box";
    meta.append(
      el("b", wrap + ";font-size:15px;font-weight:600", fileName),
      (() => { const r = el("small", wrap + `;font-size:13px;color:${C.sub}`, `해상도 ${resHint || "확인 중"}`); meta._res = r; return r; })(),
      el("small", wrap + `;font-size:13px;color:${C.sub}`,
        doneHist.has(histKey(c.u)) ? "다운로드 받음" : "다운로드 안 받음")
    );
    if (thumbSrc) {
      const thumb = el("img",
        "width:128px;height:72px;object-fit:cover;border-radius:8px;flex:none;box-sizing:border-box;background:rgba(120,120,128,.25)");
      thumb.alt = "";
      thumb.decoding = "async";
      let thumbTry = 0;
      thumb.onerror = () => { // 다음 썸네일 후보 시도, 다 실패하면 자리 표시
        thumbTry++;
        if (thumbTry < thumbSrcs.length) { thumb.src = thumbSrcs[thumbTry]; return; }
        const ph = el("span",
          `width:128px;height:72px;border-radius:8px;flex:none;display:flex;align-items:center;justify-content:center;background:rgba(120,120,128,.45);color:${C.text};font-size:16px;box-sizing:border-box`,
          "▶\uFE0E");
        thumb.replaceWith(ph);
      };
      thumb.src = thumbSrc;
      if (c.type === "FILE") { // 후보별 실제 장면을 썸네일로
        const v = doc.createElement("video");
        v.muted = true; v.playsInline = true; v.preload = "metadata"; v.crossOrigin = "anonymous";
        v.onloadeddata = () => { try { v.currentTime = Math.min(1, (v.duration || 2) / 2); } catch {} };
        let seekTry = 0;
        v.onseeked = () => {
          try {
            const cv = doc.createElement("canvas");
            cv.width = 112; cv.height = 64;
            const ctx = cv.getContext("2d");
            ctx.drawImage(v, 0, 0, 112, 64);
            const px = ctx.getImageData(0, 0, 112, 64).data;
            let sum = 0;
            for (let i = 0; i < px.length; i += 40) sum += px[i] + px[i + 1] + px[i + 2];
            const avg = sum / (px.length / 40) / 3;
            if (avg < 12 && seekTry < 3 && v.duration) { // 검은 화면이면 다른 장면 시도
              seekTry++;
              v.currentTime = v.duration * (.25 + seekTry * .2);
              return;
            }
            if (avg >= 12) thumb.src = cv.toDataURL("image/jpeg", .7);
          } catch {}
          v.removeAttribute("src"); v.load();
        };
        v.src = c.u;
      }
      if (c.type === "FILE" && !resHint) { // 두 번째부터도 실제 해상도 확인
        const mv = doc.createElement("video");
        mv.muted = true; mv.preload = "metadata";
        mv.onloadedmetadata = () => { if (mv.videoHeight) meta._res.textContent = `해상도 ${mv.videoWidth}×${mv.videoHeight}`; mv.removeAttribute("src"); mv.load(); };
        mv.src = c.u;
      }
      b.append(check, thumb, meta);
    } else {
      const ph = el("span",
        `width:128px;height:72px;border-radius:8px;flex:none;display:flex;align-items:center;justify-content:center;background:rgba(120,120,128,.25);color:${C.sub};box-sizing:border-box`,
        "▶\uFE0E");
      b.append(check, ph, meta);
    }
    b.onclick = () => {
      if (selected.has(idx)) selected.delete(idx); else selected.add(idx);
      refreshSelection();
    };
    listEl.append(b);
    return b;
  });
  Promise.all(list.map((c) => probeCand(c))).then((oks) => { // 가능한 후보만 표시하고 맨 위로
    const order = rows.map((r, i) => i).sort((a, b) => (oks[b] ? 1 : 0) - (oks[a] ? 1 : 0));
    order.forEach((i) => listEl.append(rows[i]));
    rows.forEach((r, i) => {
      if (oks[i]) { r.style.display = "grid"; return; } // ""면 grid 배치가 사라져 글자가 아래로 감
      r.style.display = "none";
      if (selected.has(i) && !panel._r) { selected.delete(i); refreshSelection(); }
    });
  });
  rows.forEach((r) => { r.style.display = "none"; }); // 확인 전에는 숨김

  const progEl = el("div", "margin-top:14px;box-sizing:border-box");
  progEl.hidden = true;
  const barTrack = el("div", `height:6px;border-radius:3px;background:${C.track};overflow:hidden;box-sizing:border-box`);
  barTrack.setAttribute("role", "progressbar"); // 스크린리더에도 진행률 노출 (시각 변화 없음)
  barTrack.setAttribute("aria-label", "다운로드 진행률");
  barTrack.setAttribute("aria-valuemin", "0");
  barTrack.setAttribute("aria-valuemax", "100");
  barTrack.setAttribute("aria-valuenow", "0");
  const barEl = el("i", `display:block;height:100%;width:0;background:${C.accent};border-radius:3px;box-sizing:border-box` +
    (forcedColors ? ";forced-color-adjust:none;background:Highlight" : "")); // 고대비에선 진행 바 채움이 배경과 같은 색으로 강제되지 않게
  barTrack.append(barEl);
  const statusEl = el("div",
    `font-size:13px;color:${C.sub};margin-top:8px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;box-sizing:border-box`);
  progEl.append(barTrack, statusEl);
  card.append(progEl);
  // 상태 전이만 알리는 라이브 영역 (진행 문구는 150ms마다 바뀌어 aria-live에 두면 소음)
  const liveEl = el("div", "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;box-sizing:border-box");
  liveEl.setAttribute("aria-live", "polite");
  card.append(liveEl);

  const actions = el("div", "display:flex;flex-direction:column;margin-top:20px;box-sizing:border-box");
  const primaryBtn = el("button",
    `flex:1;width:100%;min-width:0;min-height:48px;border-radius:16px;border:0;cursor:pointer;background:linear-gradient(180deg,rgba(255,255,255,.28),rgba(255,255,255,0) 55%),${C.accent};box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 6px 18px rgba(0,122,255,.35);color:#fff;font:inherit;font-size:16px;font-weight:600;box-sizing:border-box;padding:0`,
    "다운로드");
  const cancelBtn = el("button",
    `flex:1;min-height:48px;padding:0;border-radius:16px;box-shadow:inset 0 1px 0 rgba(255,255,255,.35);border:0;cursor:pointer;background:${C.dangerBg};color:${C.danger};font:inherit;font-weight:600;box-sizing:border-box`,
    "취소");
  cancelBtn.hidden = true;
  const pauseBtn = el("button",
    `flex:1;min-height:48px;padding:0;border-radius:16px;box-shadow:inset 0 1px 0 rgba(255,255,255,.35);border:0;cursor:pointer;background:${C.row};color:${C.text};font:inherit;font-weight:600;box-sizing:border-box`,
    "일시정지");
  pauseBtn.hidden = true;
  pauseBtn.setAttribute("aria-pressed", "false"); // 토글 상태는 라벨만이 아니라 상태로도 전달
  const subRow = el("div", "display:none;gap:8px;margin-top:8px;box-sizing:border-box");
  subRow.append(pauseBtn, cancelBtn);
  // 이미지 추출: 페이지 이미지·포스터·현재 화면을 골라 저장
  const imgBtn = el("button",
    `margin-top:8px;min-height:40px;width:100%;border-radius:14px;border:0;cursor:pointer;font:inherit;font-weight:600;background:${C.row};color:${C.text};box-sizing:border-box`,
    "이미지 추출");
  let imgShown = false;
  const selectedImgs = new Set();
  let imgCount = 0; // 이미지 파일명 중복 방지
  const saveImg = async (u) => {
    try {
      const r = await fetch(u);
      if (!r.ok) throw 0;
      const buf = await r.arrayBuffer();
      const ext = (u.match(/\.(jpe?g|png|webp|gif|avif)(?:[?#]|$)/i) || [, "jpg"])[1].toLowerCase();
      saveBlob([buf], "." + (ext === "jpeg" ? "jpg" : ext), `_${++imgCount}`);
      try { doneHist.add(histKey(u)); localStorage.setItem("_dl_done", JSON.stringify([...doneHist].slice(-500))); } catch {}
    } catch { window.open(u, "_blank"); } // CORS로 막히면 새 탭에서 직접 저장
  };
  imgBtn.onclick = () => {
    if (imgShown) return;
    imgShown = true;
    imgBtn.style.display = "none"; // 추출 후 버튼 숨김
    const urls = new Set();
    const addUrl = (u) => {
      if (!u || u.startsWith("data:")) return;
      if (/banner|ad[sx]?[._/-]|promo|logo|icon|sprite|tracking|pixel/i.test(u)) return;
      try { urls.add(new URL(u, location.href).href); } catch {}
    };
    const srcsetBest = (ss) => { // srcset에서 가장 큰 후보
      if (!ss) return "";
      const parts = ss.split(",").map((x) => x.trim().split(/\s+/)).filter((x) => x[0]);
      parts.sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0));
      return parts.length ? parts[0][0] : "";
    };
    doc.querySelectorAll("img").forEach((im) => {
      // 배너·광고·로고·아이콘 제외, 받을 만한 이미지만
      const srcLow = (im.currentSrc || im.src || "").toLowerCase();
      if (/banner|ad[sx]?[._/-]|promo|logo|icon|sprite|tracking|pixel/.test(srcLow)) return;
      if (im.naturalWidth && (im.naturalWidth < 200 || im.naturalHeight < 100)) return;
      if (im.naturalWidth && im.naturalHeight) {
        const ratio = im.naturalWidth / im.naturalHeight;
        if (ratio > 4 || ratio < .2) return; // 배너 비율 제외
      }
      addUrl(im.currentSrc || im.src);
      addUrl(srcsetBest(im.srcset));
      for (const a of ["data-src", "data-original", "data-lazy-src", "data-url"]) addUrl(im.getAttribute(a));
    });
    doc.querySelectorAll("picture source, video source").forEach((so) => addUrl(srcsetBest(so.srcset)));
    doc.querySelectorAll("a[href]").forEach((a) => {
      if (/\.(jpe?g|png|webp|gif|avif)(?:[?#]|$)/i.test(a.href)) addUrl(a.href);
    });
    doc.querySelectorAll("div,section,article,figure,span").forEach((e) => { // CSS 배경 이미지
      const bg = getComputedStyle(e).backgroundImage;
      const m = bg && bg.match(/url\(["']?([^"')]+)["']?\)/);
      if (m) addUrl(m[1]);
    });
    const og = doc.querySelector('meta[property="og:image"]');
    if (og) addUrl(og.content);
    if (videoEl) addUrl(videoEl.poster);
    const imgUrls = [...urls].slice(0, 100);
    const imgRows = [];
    const imgAllBtn = el("button", `flex:1;min-height:32px;padding:0 12px;border-radius:16px;border:0;cursor:pointer;font:inherit;font-size:13px;font-weight:600;background:${C.accentBg};color:${C.accent};box-sizing:border-box`, "이미지 전체 선택");
    imgAllBtn.onclick = () => {
      const all = imgUrls.every((u) => selectedImgs.has(u));
      imgUrls.forEach((u) => { if (all) selectedImgs.delete(u); else selectedImgs.add(u); });
      imgRows.forEach(({ b, check, u }) => {
        const on = selectedImgs.has(u);
        b.style.cssText = rowCss(on);
        check.style.visibility = on ? "visible" : "hidden";
      });
      imgAllBtn.textContent = all ? "이미지 전체 선택" : "이미지 전체 해제";
      imgAllBtn.style.background = all ? C.accentBg : C.accent;
      imgAllBtn.style.color = all ? C.accent : "#fff";
      if (!list.length) {
        primaryBtn.disabled = !selectedImgs.size;
        primaryBtn.style.opacity = selectedImgs.size ? "1" : ".45";
        primaryBtn.textContent = selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` : "이미지를 선택하세요";
        primaryBtn.onclick = () => {
          selectedImgs.forEach((x) => saveImg(x));
          setStatus(`완료 · 이미지 ${selectedImgs.size}개 저장`, 1, true);
        };
      }
    };
    if (imgUrls.length > 1) { imgAllBtn.style.flex = "1"; selBtnRow.append(imgAllBtn); imgAllBtn.animate([{opacity:0,transform:"translateX(12px)"},{opacity:1,transform:"none"}],{duration:240,easing:"ease-out"}); if (!selBtnRow.parentNode) card.insertBefore(selBtnRow, listEl); } // 전체 선택 옆에 추가
    imgUrls.forEach((u, i) => {
      const b = el("div", rowCss(false));
      const check = el("span",
        `position:absolute;left:4px;top:2px;z-index:1;width:20px;text-align:center;color:${C.accent};font-weight:700;visibility:hidden;box-sizing:border-box;text-shadow:0 1px 3px rgba(0,0,0,.5)`,
        "●");
      const thumb = el("img",
        "width:128px;height:72px;object-fit:cover;border-radius:8px;flex:none;box-sizing:border-box;background:rgba(120,120,128,.25)");
      thumb.alt = "";
      thumb.loading = "lazy";
      thumb.onerror = () => b.remove(); // 진짜 이미지가 아니면 목록에서 제외
      thumb.src = u;
      const meta = el("span", "flex:1;min-width:0;box-sizing:border-box");
      const wrap = "display:block;max-width:100%;overflow-wrap:break-word;word-break:break-word;box-sizing:border-box";
      const iExt = (u.match(/\.(jpe?g|png|gif|webp|avif)/i)?.[1] || "jpg").replace("jpeg", "jpg");
      const resEl = el("small", wrap + `;font-size:13px;color:${C.sub}`, "해상도 확인 중");
      meta.append(
        el("b", wrap + ";font-size:15px;font-weight:600",
          ((location.hostname.replace(/^www\./, "") || "video") + "_" + title) + "_" + (i + 1) + "." + iExt),
        resEl,
        el("small", wrap + `;font-size:13px;color:${C.sub}`, doneHist.has(histKey(u)) ? "다운로드 받음" : "다운로드 안 받음")
      );
      thumb.addEventListener("load", () => {
        if (thumb.naturalWidth) resEl.textContent = `해상도 ${thumb.naturalWidth}×${thumb.naturalHeight}`;
      });
      b.append(check, thumb, meta);
      b.onclick = () => {
        if (selectedImgs.has(u)) selectedImgs.delete(u); else selectedImgs.add(u);
        const on = selectedImgs.has(u);
        b.style.cssText = rowCss(on);
        check.style.visibility = on ? "visible" : "hidden";
        refreshSelection();
        if (!list.length) { // 동영상 없이 이미지만 받는 경우
          primaryBtn.disabled = !selectedImgs.size;
          primaryBtn.style.opacity = selectedImgs.size ? "1" : ".45";
          primaryBtn.textContent = selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` : "이미지를 선택하세요";
          primaryBtn.onclick = () => {
            selectedImgs.forEach((x) => saveImg(x));
            setStatus(`완료 · 이미지 ${selectedImgs.size}개 저장`, 1, true);
          };
        }
      };
      imgRows.push({ b, check, u });
      listEl.append(b);
    });
    if (!urls.size && !videoEl) setStatus("이미지를 찾지 못했어요", null, true);
  };
  actions.append(primaryBtn, subRow);
  card.append(imgBtn, actions);

  if (!list.length) {
    // 후보 주소가 없는 영상(blob/MSE, 실시간 스트림 등)은 재생 화면을 녹화해 저장
    const canRecord = videoEl && videoEl.captureStream && typeof MediaRecorder !== "undefined";
    listEl.append(el("div", `font-size:15px;color:${C.sub};padding:12px 2px;box-sizing:border-box`,
      canRecord ? "직접 받을 주소를 찾지 못했어요. 재생하면서 녹화할 수 있어요 (실시간으로 걸립니다)."
        : "재생을 시작한 뒤 다시 눌러보세요."));
    if (canRecord) {
      primaryBtn.textContent = "재생 녹화 시작";
      let rec = null;
      primaryBtn.onclick = () => {
        if (rec && rec.state === "recording") { rec.stop(); return; }
        try {
          const chunks = [];
          rec = new MediaRecorder(videoEl.captureStream());
          rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
          rec.onstop = () => {
            primaryBtn.textContent = "재생 녹화 시작";
            const total = chunks.reduce((a, c) => a + c.size, 0);
            if (total) { saveBlob(chunks, ".webm"); setStatus(`완료 · ${(total / 1048576).toFixed(1)}MB`, 1, true); }
            else setStatus("실패 · 녹화된 내용이 없어요 (DRM 영상일 수 있어요)", null, true);
          };
          videoEl.play().catch(() => {});
          rec.start(1000);
          primaryBtn.textContent = "녹화 중지하고 저장";
          setStatus("녹화 중… 끝나면 중지를 누르세요", null, true);
        } catch {
          setStatus("실패 · 이 영상은 녹화할 수 없어요 (DRM 영상일 수 있어요)", null, true);
        }
      };
    } else {
      primaryBtn.disabled = true;
      primaryBtn.style.opacity = ".45";
    }
  }

  // 다운로드 중엔 잠시 뒤 작은 알약으로 접혀 영상을 가리지 않는다. 누르면 다시 펼침.
  const mini = el("button",
    `display:none;width:100%;border:0;cursor:pointer;background:transparent;color:${C.text};font:inherit;text-align:left;font-variant-numeric:tabular-nums;box-sizing:border-box;padding:0`);
  // 축소 패널은 줄글 대신 큰 퍼센트 + 작은 상세 + 진행 바
  const miniRow = el("span", "display:flex;align-items:baseline;gap:10px;box-sizing:border-box");
  const miniPct = el("span", "font-size:22px;font-weight:700;letter-spacing:-.4px;flex:none;box-sizing:border-box", "↓ 받는 중…");
  const miniDetail = el("span", `font-size:12px;color:${C.sub};flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box`);
  const miniHint = el("span", `font-size:11px;color:${C.sub};flex:none;box-sizing:border-box`, "패널 열기");
  miniRow.append(miniPct, miniDetail, miniHint);
  const miniTrack = el("span", `display:block;height:4px;border-radius:2px;background:${C.track};overflow:hidden;margin-top:8px;box-sizing:border-box`);
  const miniBar = el("i", `display:block;height:100%;width:0;background:${C.accent};border-radius:2px;box-sizing:border-box`);
  miniTrack.append(miniBar);
  const miniThumbs = el("span", "display:flex;gap:6px;margin-top:8px;overflow:hidden;box-sizing:border-box");
  mini.append(miniRow, miniTrack, miniThumbs);
  card.append(mini);
  let miniFocused = false;
  // 가만히 있을 때는 접지 않는다. 접힘은 스크롤할 때만 일어나고, 높이 변화는 애니메이션으로 잇는다.
  // 접힘/펼침: 높이만 줄이면 내용이 순간 교체돼 스냅처럼 보인다.
  // 그래서 옛 내용과 미니 알약을 겹쳐 크로스페이드하면서 높이를 ease-in-out으로 잇는다.
  let morphing = false;
  const morphTo = (to, fadeOut, fadeIn, done, dir = 1) => { // dir 1=축소, -1=확대 (이동 방향 반대)
    const from = panel.offsetHeight;
    if (from === to || matchMedia("(prefers-reduced-motion: reduce)").matches || !panel.animate) { done(); return; }
    morphing = true;
    panel.style.height = from + "px";
    panel.style.overflow = "hidden";
    card.style.height = "100%"; // 유리 배경이 패널 높이를 채워야 축소가 눈에 보임
    fadeOut.forEach((e) => e.animate([{ opacity: 1, transform: "translateY(0)" }, { opacity: 0, transform: `translateY(${-6 * dir}px)` }], { duration: 200, easing: "ease-out", fill: "forwards" }));
    fadeIn.forEach((e) => e.animate([{ opacity: 0, transform: `translateY(${6 * dir}px)` }, { opacity: 1, transform: "translateY(0)" }], { duration: 260, delay: 90, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards" }));
    const a = panel.animate([{ height: from + "px" }, { height: to + "px" }],
      { duration: 280, easing: "cubic-bezier(.22,1,.36,1)" }); // iOS 스프링에 가까운 감속 곡선
    const finish = () => {
      panel.style.height = ""; panel.style.overflow = ""; card.style.height = "";
      [...fadeOut, ...fadeIn].forEach((e) => e.getAnimations && e.getAnimations().forEach((x) => x.cancel())); // fill:forwards 잔류 제거
      morphing = false;
      done();
    };
    a.onfinish = finish;
    a.oncancel = finish;
  };
  const expand = () => {
    if (morphing || mini.style.display !== "block") return;
    if (root.activeElement === mini) miniFocused = true;
    const old = [head, selBtnRow, listEl, progEl, imgBtn, actions];
    const from = panel.offsetHeight;
    old.forEach((e) => { e.style.display = e === listEl || e === actions ? "flex" : ""; });
    progEl.hidden = false; progEl.style.opacity = "1";
    card.style.padding = "20px";
    panel.style.opacity = "1";
    mini.style.position = "absolute"; mini.style.left = "20px"; mini.style.right = "20px"; mini.style.top = "14px";
    card.style.position = "relative";
    const to = Math.min(card.offsetHeight, innerHeight - 24);
    const done = () => {
      mini.style.display = "none";
      mini.style.position = ""; mini.style.left = ""; mini.style.right = ""; mini.style.top = "";
      card.style.position = ""; card.style.transform = ""; card.style.transformOrigin = "";
      panel.style.height = ""; panel.style.overflow = "";
      morphing = false;
    };
    if (from === to || matchMedia("(prefers-reduced-motion: reduce)").matches || !card.animate) { done(); return; }
    morphing = true;
    panel.style.height = to + "px";
    panel.style.overflow = "hidden";
    card.style.transformOrigin = "top center";
    mini.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: "ease-out", fill: "forwards" });
    old.filter((e) => e !== progEl).forEach((e) =>
      e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280, delay: 80, easing: "ease-out", fill: "backwards" }));
    const a = card.animate(
      [{ transform: `scaleY(${from / to})` }, { transform: "scaleY(1)" }],
      { duration: 280, easing: "cubic-bezier(.22,1,.36,1)" }); // 축소와 같은 스프링 곡선, transform이라 프레임이 안 밀림
    const finish = () => {
      [...old, mini].forEach((e) => e.getAnimations && e.getAnimations().forEach((x) => x.cancel()));
      done();
    };
    a.onfinish = finish;
    a.oncancel = finish;
  };
  const collapse = () => {
    if (morphing || mini.style.display === "block") return; // 다운로드 중이 아니어도 축소 가능
    const old = [head, selBtnRow, listEl, progEl, imgBtn, actions];
    mini.style.display = "block";
    mini.style.position = "absolute"; mini.style.left = "20px"; mini.style.right = "20px"; mini.style.top = "14px";
    card.style.position = "relative";
    if (root.activeElement && root.activeElement !== mini) mini.focus();
    panel.style.opacity = ".92";
    const to = mini.offsetHeight + 28; // 미니 높이 + 카드 위아래 패딩(14+14), 확대 패널과 여백 통일
    morphTo(to, old.filter((e) => e !== progEl), [mini], () => {
      old.forEach((e) => (e.style.display = "none"));
      card.style.padding = "14px 20px";
      mini.style.position = ""; mini.style.left = ""; mini.style.right = ""; mini.style.top = "";
      card.style.position = "";
    });
  };
  let miniTap = 0, miniTapTimer = null;
  mini.onclick = (e) => {
    if (!e.detail) { expand(); miniFocused = false; pauseBtn.focus(); return; } // 키보드는 바로 펼침
    const now = Date.now();
    if (now - miniTap < 350) { // 두 번 눌렀을 때만 확대
      clearTimeout(miniTapTimer); miniTap = 0;
      expand(); miniFocused = false;
      return;
    }
    miniTap = now;
    const { clientX: x, clientY: y } = e;
    miniTapTimer = setTimeout(() => { // 한 번 누르면 아래 페이지로 클릭 통과
      miniTap = 0;
      panel.style.pointerEvents = "none";
      const under = doc.elementFromPoint(x, y);
      panel.style.pointerEvents = "";
      if (under && under !== panel) under.click();
    }, 350);
  };
  doc.documentElement.append(panel);
  const onScroll = (e) => {
    if (!panel.isConnected) { // 패널이 사라졌으면 리스너도 정리 (실행할 때마다 쌓이지 않게)
      removeEventListener("scroll", onScroll, { capture: true });
      return;
    }
    // 모든 화면에서 스크롤하면 축소 패널로 변경
    // 스크롤로는 닫지 않는다. ✕를 누를 때까지 축소만 된다.
    if (!panel._r && imgShown) miniPct.textContent = "이미지";
    collapse();
  };
  addEventListener("scroll", onScroll, { passive: true, capture: true });
  const onKey = (e) => {
    if (!panel.isConnected) { // 패널이 사라졌으면 리스너도 정리
      removeEventListener("keydown", onKey, true);
      return;
    }
    // 다운로드 중·전체화면 중에는 Esc를 가로채지 않는다
    if (e.key === "Escape" && !panel._r && !doc.fullscreenElement) panel.remove();
  };
  addEventListener("keydown", onKey, true);

  // 미디어 바: 무음 오디오가 만드는 미디어 세션 표시를 진행 상태로 바꾼다 (알림 권한 불필요).
  let mediaOn = false, lastMedia = 0, barAnim = null, lastFrac = null;
  const mediaBar = (txt, frac, force) => {
    if (!mediaOn || !("mediaSession" in navigator)) return;
    const now = Date.now();
    if (!force && now - lastMedia < 1000) return; // 미디어 바 갱신은 1초에 한 번까지
    lastMedia = now;
    try {
      const pct = frac != null ? Math.round(Math.min(100, Math.max(0, frac * 100))) : null;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: pct != null && pct < 100 ? `다운로드 중 ${pct}%` : txt,
        artist: title,
        album: txt,
        artwork: thumbSrc ? [{ src: thumbSrc }] : [],
      });
      navigator.mediaSession.playbackState = "playing";
      if (pct != null) navigator.mediaSession.setPositionState({ duration: 100, position: pct, playbackRate: 1 });
    } catch {}
  };
  const announce = (txt) => { // 같은 문구 반복 시에도 라이브 영역이 다시 알리게 끝 공백을 번갈아 붙임
    liveEl.textContent = liveEl.textContent === txt ? txt + "\u00a0" : txt;
  };
  const setStatus = (txt, frac, say) => {
    if (frac != null) lastFrac = frac;
    progEl.hidden = false;
    statusEl.textContent = txt;
    if (say) announce(txt);
    mediaBar(txt, frac, say); // 진행·완료·실패를 미디어 바에도 표시
    miniPct.textContent = frac != null ? `↓ ${Math.round(frac * 100)}%` : "↓ " + txt.split(" · ")[0];
    const retrying = /재시도/.test(txt);
    const barColor = retrying ? "#ff9f0a" // 재시도 주황, 완료 초록, 실패 빨강, 취소 회색
      : /^완료/.test(txt) ? "#30d158"
      : /^실패/.test(txt) ? C.danger
      : /^취소/.test(txt) ? C.sub : C.accent;
    barEl.style.background = barColor;
    miniBar.style.background = barColor;
    miniDetail.textContent = retrying ? txt : txt.split(" · ").filter((part) => /MB\/s|남은/.test(part)).join(" · "); // 재시도 중엔 안내 문구, 평소엔 속도·남은 시간만
    if (frac != null) miniBar.style.width = Math.min(100, Math.max(0, frac * 100)) + "%";
    mini.setAttribute("aria-label", "다운로드 패널 펼치기 · " + txt);
    if (frac != null) {
      const pct = Math.min(100, Math.max(0, frac * 100));
      barEl.style.width = pct + "%";
      barTrack.setAttribute("aria-valuenow", String(Math.round(pct)));
    } else {
      barTrack.removeAttribute("aria-valuenow"); // 전체 크기를 모르는 FILE 등은 0%로 고정하지 않고 불확정 진행으로 알림
    }
    // 비율을 모르면 바가 좌우로 오가는 불확정 애니메이션 (움직임 줄이기면 생략)
    if (frac == null && !say && panel._r && !barAnim && barEl.animate &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      barEl.style.width = "40%";
      barAnim = barEl.animate(
        [{ transform: "translateX(-100%)" }, { transform: "translateX(250%)" }],
        { duration: 1200, iterations: Infinity, easing: "ease-in-out" });
    } else if ((frac != null || !panel._r) && barAnim) {
      barAnim.cancel(); barAnim = null; barEl.style.transform = "";
    }
  };
  let controller = null;
  closeBtn.onclick = () => {
    if (controller) controller.abort();
    panel.remove();
  };
  cancelBtn.onclick = () => controller && controller.abort();
  pauseBtn.onclick = () => {
    panel._paused = !panel._paused;
    pauseBtn.textContent = panel._paused ? "재개" : "일시정지";
    pauseBtn.setAttribute("aria-pressed", panel._paused ? "true" : "false");
    if (panel._paused) setStatus("일시정지됨", null, true);
    else announce("재개");
  };

  // ================= 다운로드 (원본 로직) =================
  async function fetchRetry(url, ctrl, handler, attempt = 0, range) {
    const timeout = AbortSignal.timeout ? AbortSignal.timeout(20000) : null; // 구형 브라우저는 타임아웃 없이 진행
    try {
      const res = await fetch(url, {
        signal: timeout && AbortSignal.any ? AbortSignal.any([ctrl.signal, timeout]) : ctrl.signal,
        // 재시도마다 요청 형태를 바꿔 CORS/Referer 차단을 우회 시도
        credentials: attempt === 1 ? "omit" : undefined,
        referrerPolicy: attempt === 1 ? "no-referrer" : undefined,
        headers: range && attempt < 2 ? { Range: "bytes=" + range.join("-") } : undefined,
      });
      if (!res.ok) { try { res.body?.cancel(); } catch {} fail(res.status); }
      return await handler(res);
    } catch (err) {
      if (ctrl.signal.aborted) fail("stop");
      // 연결이 끊겨도 웬만하면 중지하지 않는다: 타임아웃·네트워크 오류·429·5xx는
      // 간격을 늘려가며 최대 8번까지 재시도 (403·404 같은 확정 오류는 바로 실패)
      const retryable = timeout?.aborted || err.name === "TypeError" ||
        /^(408|429|5\d\d)$/.test(err.message || "");
      if (retryable && attempt < 8) {
        if (!panel._paused) setStatus(`연결 재시도 중 (${attempt + 1}/8)`, lastFrac);
        await sleep(Math.min(1000 * 2 ** attempt, 15000));
        if (ctrl.signal.aborted) fail("stop");
        return fetchRetry(url, ctrl, handler, attempt + 1, range);
      }
      fail(timeout?.aborted ? "time" : err.name === "TypeError" ? "CORS" : err.message);
    }
  }
  const fetchBuf = (url, ctrl, range, onBytes) =>
    fetchRetry(url, ctrl, async (res) => {
      const buf = await res.arrayBuffer();
      const out = range && res.status === 200 ? buf.slice(range[0], range[1] + 1) : buf;
      onBytes && onBytes(out.byteLength);
      return out;
    }, 0, range);
  const attr = (line, name) => {
    const m = RegExp(name + '="([^"]+)"|' + name + "=([^,]+)").exec(line);
    return m ? m[1] || m[2] : null;
  };
  const parseRange = (v, prevEnd) => {
    const [len, off] = v.split("@").map(Number);
    const start = off || prevEnd || 0;
    return [start, start + len - 1];
  };

  async function parsePlaylist(url, ctrl, depth = 0) {
    const text = await fetchRetry(url, ctrl, (res) => res.text());
    if (!text.includes("EXTM3U")) fail("bad");
    const lines = text.split(/\s*\n\s*/).filter(Boolean);
    const is = (line, tag) => line.startsWith("#EXT-X-" + tag);
    if (text.includes("#EXT-X-STREAM-INF")) {
      if (depth > 3) fail("bad");
      let audioUrl = null, subUrl = null;
      for (const line of lines) {
        if (is(line, "MEDIA:") && attr(line, "TYPE") === "AUDIO" && attr(line, "URI"))
          audioUrl = abs(attr(line, "URI"), url);
        if (is(line, "MEDIA:") && attr(line, "TYPE") === "SUBTITLES" && attr(line, "URI") && !subUrl)
          subUrl = abs(attr(line, "URI"), url);
      }
      let best = null, bestBw = -1;
      lines.forEach((line, idx) => {
        if (!is(line, "STREAM-INF")) return;
        const bw = +attr(line, "BANDWIDTH") || 0;
        const next = lines[idx + 1];
        if (next && !next.startsWith("#") && bw > bestBw) {
          bestBw = bw;
          best = abs(next, url);
        }
      });
      if (!best) fail("no");
      const v = await parsePlaylist(best, ctrl, depth + 1);
      if (audioUrl && !v.audio) {
        try { v.audio = (await parsePlaylist(audioUrl, ctrl, depth + 1)).segs; } catch {}
      }
      if (subUrl && !v.subs) {
        try { v.subs = (await parsePlaylist(subUrl, ctrl, depth + 1)).segs; } catch {}
      }
      return v;
    }
    let keyUrl = null, keyIv = null, mapUrl = null, mapRange = null, seq = 0;
    let segRange = null, prevEnd = 0;
    const segs = [];
    for (const line of lines) {
      if (!line.startsWith("#")) {
        segs.push({ u: abs(line, url), k: keyUrl, v: keyIv, n: seq + segs.length, m: mapUrl, mr: mapRange, r: segRange });
        if (segRange) prevEnd = segRange[1] + 1;
        segRange = null;
      } else if (is(line, "MEDIA-SEQUENCE:")) seq = +line.split(":")[1] || 0;
      else if (line.startsWith("#EXT-X-BYTERANGE:")) segRange = parseRange(line.split(":")[1], prevEnd);
      else if (is(line, "MAP:")) {
        mapUrl = abs(attr(line, "URI"), url);
        const br = attr(line, "BYTERANGE");
        mapRange = br ? parseRange(br, 0) : null;
      } else if (is(line, "KEY:")) {
        const method = attr(line, "METHOD");
        if (method === "NONE") { keyUrl = keyIv = null; }
        else if (method === "AES-128") { keyUrl = abs(attr(line, "URI"), url); keyIv = attr(line, "IV"); }
        else fail("enc"); // SAMPLE-AES 등 미지원 암호화 — 원문 대신 사람 말로 표시
      }
    }
    if (!segs.length) fail("no");
    return { segs, audio: null, subs: null };
  }


  // ================= DASH (mpd) =================
  async function parseDash(url, ctrl) {
    const text = await fetchRetry(url, ctrl, (res) => res.text());
    if (!text.includes("<MPD")) fail("bad");
    if (text.includes("ContentProtection")) fail("DRM");
    const xml = new DOMParser().parseFromString(text, "text/xml");
    const baseOf = (node, parentBase) => {
      const b = [...node.children].find((c) => c.tagName === "BaseURL");
      return b ? abs(b.textContent.trim(), parentBase) : parentBase;
    };
    const mpdBase = baseOf(xml.documentElement, url);
    const dur = (() => {
      const m = (xml.documentElement.getAttribute("mediaPresentationDuration") || "")
        .match(/PT(?:(\d+)H)?(?:(\d+)M)?([\d.]+)S/);
      return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + +m[3] : 0;
    })();
    const buildSegs = (adapt, adaptBase) => {
      const reps = [...adapt.children].filter((c) => c.tagName === "Representation");
      if (!reps.length) return null;
      const rep = reps.sort((a, b) =>
        (+b.getAttribute("bandwidth") || 0) - (+a.getAttribute("bandwidth") || 0))[0];
      const repBase = baseOf(rep, adaptBase);
      const tmpl = [...rep.children, ...adapt.children].find((c) => c.tagName === "SegmentTemplate");
      const list = [...rep.children, ...adapt.children].find((c) => c.tagName === "SegmentList");
      const fill = (pattern, num, time) => pattern
        .replace(/\$RepresentationID\$/g, rep.getAttribute("id") || "")
        .replace(/\$Bandwidth\$/g, rep.getAttribute("bandwidth") || "")
        .replace(/\$Number(?:%0(\d+)d)?\$/g, (_, w) => String(num).padStart(+w || 0, "0"))
        .replace(/\$Time\$/g, String(time))
        .replace(/\$\$/g, "$");
      const segs = [];
      if (tmpl) {
        const init = tmpl.getAttribute("initialization");
        const media = tmpl.getAttribute("media");
        if (!media) return null;
        const timescale = +tmpl.getAttribute("timescale") || 1;
        const startNumber = +tmpl.getAttribute("startNumber") || 1;
        const timeline = [...tmpl.children].find((c) => c.tagName === "SegmentTimeline");
        const times = [];
        if (timeline) {
          let t = 0;
          for (const seg of timeline.children) {
            if (seg.getAttribute("t")) t = +seg.getAttribute("t");
            const d = +seg.getAttribute("d");
            const r = +seg.getAttribute("r") || 0;
            for (let i = 0; i <= r && times.length < 20000; i++) { times.push(t); t += d; }
          }
        } else {
          const segDur = (+tmpl.getAttribute("duration") || 0) / timescale;
          if (!segDur || !dur) return null;
          for (let i = 0; i < Math.ceil(dur / segDur); i++) times.push(i * segDur * timescale);
        }
        times.forEach((t, i) => segs.push({
          u: abs(fill(media, startNumber + i, t), repBase),
          m: init ? abs(fill(init, startNumber, 0), repBase) : null,
          mr: null, k: null, v: null, n: i, r: null,
        }));
      } else if (list) {
        const initEl = [...list.children].find((c) => c.tagName === "Initialization");
        const init = initEl ? abs(initEl.getAttribute("sourceURL"), repBase) : null;
        [...list.children].filter((c) => c.tagName === "SegmentURL")
          .forEach((seg, i) => segs.push({
            u: abs(seg.getAttribute("media"), repBase),
            m: init, mr: null, k: null, v: null, n: i, r: null,
          }));
      } else {
        // 세그먼트 없는 단일 파일 Representation
        segs.push({ u: repBase, m: null, mr: null, k: null, v: null, n: 0, r: null });
      }
      return segs.length ? segs : null;
    };
    let video = null, audio = null;
    for (const period of xml.querySelectorAll("Period")) {
      const periodBase = baseOf(period, mpdBase);
      for (const adapt of period.children) {
        if (adapt.tagName !== "AdaptationSet") continue;
        const mime = adapt.getAttribute("mimeType") || adapt.getAttribute("contentType") || "";
        const segs = buildSegs(adapt, baseOf(adapt, periodBase));
        if (!segs) continue;
        if (/audio/.test(mime) && !audio) audio = segs;
        else if (/video/.test(mime) && !video) video = segs;
        else if (!video) video = segs;
      }
      if (video) break;
    }
    if (!video) fail("no");
    return { segs: video, audio, subs: null };
  }

  let savedBytes = 0;
  const resumeCache = new Map(); // 실패 시 받은 세그먼트를 들고 있다가 같은 후보 재시도 때 이어받기
  const saveBlob = (parts, ext, suffix = "") => {
    const total = parts.reduce((sum, part) => sum + (part.size ?? part.byteLength ?? 0), 0);
    if (!total) fail("empty"); // 빈 파일을 저장하고 "완료"로 표시하지 않게
    savedBytes += total;
    const a = doc.createElement("a");
    a.href = URL.createObjectURL(new File(parts, "video", { lastModified: Date.now() })); // 생성날짜를 다운로드 받은 날짜로
    // 글자 수가 아닌 바이트 기준: 한글 제목은 120자여도 255바이트 파일명 한도를 넘을 수 있다
    let name = ((location.hostname.replace(/^www\./, "") || "video") + "_" + // file:// 등 hostname 없는 페이지는 _제목으로 시작하지 않게
      (title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "").trim() || "video")).slice(0, 120);
    const enc = new TextEncoder();
    while (enc.encode(name + suffix + ext).length > 240) name = name.slice(0, -1);
    a.download = name.replace(/[\uD800-\uDBFF]$/, "").replace(/[\s.]+$/, "") + suffix + ext; // 서로게이트를 먼저 지워야 그 앞의 마침표·공백도 함께 정리됨
    (doc.body || doc.documentElement).append(a); // body 없는 페이지(프레임셋 등)에서도 저장되게
    a.click();
    a.remove();
    parts.length = 0; // 저장용 Blob이 이미 만들어졌으니 세그먼트 버퍼 참조를 바로 놓아 메모리 누적 완화
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };

  async function downloadHls(segs, ctrl, suffix = "", cacheKey = "") {
    const tasks = [], keyCache = {};
    let lastMap = null;
    for (const seg of segs) {
      const mapKey = seg.m + seg.mr;
      if (seg.m && mapKey !== lastMap) { tasks.push({ u: seg.m, r: seg.mr }); lastMap = mapKey; }
      tasks.push(seg);
    }
    const cached = cacheKey && resumeCache.get(cacheKey);
    const parts = cached && cached.length === tasks.length ? cached : new Array(tasks.length);
    let next = 0, done = parts.filter(Boolean).length,
      bytes = parts.reduce((sum, part) => sum + (part ? part.size : 0), 0), shown = 0;
    if (done) setStatus(`이어받기 · ${done}/${tasks.length}부터 계속`, done / tasks.length, true);
    let limit = 3, active = 0, lastErr = 0;
    const samples = [];
    const prog = () => {
      if (panel._paused) return; // 일시정지 표시 고정 (재개하면 다음 진행에서 갱신)
      const now = performance.now();
      if (now - shown < 150 && done < tasks.length) return;
      shown = now;
      samples.push([now, bytes]);
      while (samples.length > 2 && now - samples[0][0] > 3000) samples.shift();
      const [tOld, bOld] = samples[0];
      const speed = now > tOld ? (bytes - bOld) / 1048576 / ((now - tOld) / 1000) : 0;
      const eta = done > 2 && speed > 0
        ? " · 남은 약 " + Math.ceil(((bytes / done) * (tasks.length - done)) / 1048576 / speed / 60) + "분"
        : "";
      const est = done > 2
        ? " / 약 " + ((bytes / done) * tasks.length / 1048576).toFixed(0) + "MB"
        : "";
      setStatus(
        `${done}/${tasks.length} · ${(bytes / 1048576).toFixed(1)}MB${est} · ${speed.toFixed(1)}MB/s · 동시${limit}${eta}`,
        done / tasks.length
      );
    };
    const ramp = setInterval(() => {
      if (performance.now() - lastErr > 8000 && limit < 6) { limit++; prog(); }
    }, 4000);
    try {
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (;;) {
          if (ctrl.signal.aborted) fail("stop");
          if (next >= tasks.length) return;
          if (panel._paused || active >= limit) { await sleep(200); continue; }
          const idx = next++;
          if (parts[idx]) continue; // 이어받기: 이미 받은 세그먼트 건너뜀
          const seg = tasks[idx];
          active++;
          let buf;
          try {
            buf = await fetchBuf(seg.u, ctrl, seg.r, (d) => { bytes += d; prog(); });
          } catch (err) {
            lastErr = performance.now();
            limit = Math.max(2, Math.floor(limit / 2));
            throw err;
          } finally {
            active--;
          }
          if (!buf.byteLength) fail("empty"); // 빈 세그먼트가 섞인 손상 파일을 완료로 저장하지 않게
          if (seg.k) {
            if (!globalThis.crypto?.subtle) fail("insecure"); // http 페이지에선 복호화 API가 없음
            const iv = new Uint8Array(16);
            (seg.v ? seg.v.replace(/^0x/i, "") : seg.n.toString(16))
              .padStart(32, "0").slice(-32).match(/../g)
              .forEach((h, i) => (iv[i] = parseInt(h, 16)));
            try { buf = await crypto.subtle.decrypt(
              { name: "AES-CBC", iv },
              await (keyCache[seg.k] ||= fetchBuf(seg.k, ctrl).then((k) =>
                crypto.subtle.importKey("raw", k, { name: "AES-CBC" }, false, ["decrypt"]))),
              buf
            ); } catch { fail("enc"); }
          }
          parts[idx] = new Blob([buf]);
          done++;
          prog();
        }
      }));
    } catch (err) {
      if (cacheKey) resumeCache.set(cacheKey, parts); // 실패해도 받은 만큼 보관
      ctrl.abort();
      throw err;
    } finally {
      clearInterval(ramp);
    }
    if (ctrl.signal.aborted) { if (cacheKey) resumeCache.set(cacheKey, parts); fail("stop"); }
    if (cacheKey) resumeCache.delete(cacheKey);
    const first = segs[0];
    const ext = /\.vtt/i.test(first.u) ? ".vtt"
      : "." + (first.m || /\.(m4s|mp4)/i.test(first.u) ? "mp4" : "ts");
    saveBlob(parts, ext, suffix);
  }

  async function downloadFile(candItem, ctrl, suffix = "") {
    let bytes = 0, shown = 0;
    const samples = [];
    const buf = await fetchBuf(candItem.u, ctrl, null, (d) => {
      bytes += d;
      const now = performance.now();
      if (now - shown < 150) return;
      shown = now;
      samples.push([now, bytes]);
      while (samples.length > 2 && now - samples[0][0] > 3000) samples.shift();
      const [tOld, bOld] = samples[0];
      const speed = now > tOld ? (bytes - bOld) / 1048576 / ((now - tOld) / 1000) : 0;
      setStatus(`${(bytes / 1048576).toFixed(1)}MB · ${speed.toFixed(1)}MB/s`, null);
    });
    const ext = (candItem.u.match(/\.(mp4|webm|mov|m4v)(?:[?#]|$)/i) || [, "mp4"])[1];
    saveBlob([buf], "." + ext.toLowerCase(), suffix);
  }

  primaryBtn.onclick = async (e) => {
    if (panel._r || !list.length) return;
    const already = [...selected].filter((i) => doneHist.has(histKey(list[i].u)));
    if (already.length) {
      const choice = await new Promise((resolve) => {
        const row = el("div", "display:flex;gap:8px;margin-top:10px;box-sizing:border-box");
        const mk = (label, val) => {
          const btn = el("button", `flex:1;min-height:40px;border:0;border-radius:12px;cursor:pointer;font:inherit;font-size:13px;font-weight:600;background:${C.accentBg};color:${C.accent};box-sizing:border-box`, label);
          btn.onclick = () => { row.remove(); resolve(val); };
          return btn;
        };
        row.append(mk("안 받은 것만", "new"), mk("전체 다운로드", "all"), mk("취소", "cancel"));
        card.insertBefore(row, actions);
      });
      if (choice === "cancel") return;
      if (choice === "new") already.forEach((i) => selected.delete(i));
      if (!selected.size && !selectedImgs.size) return;
    }
    selectedImgs.forEach((u) => saveImg(u)); // 선택한 이미지도 후보와 같이 저장
    miniThumbs.replaceChildren();
    const thumbUrls = [...(thumbSrc ? [thumbSrc] : []), ...selectedImgs];
    thumbUrls.slice(0, 8).forEach((u) => {
      const im = el("img", "width:48px;height:27px;object-fit:cover;border-radius:6px;flex:none;box-sizing:border-box");
      im.alt = ""; im.onerror = () => im.remove(); im.src = u;
      miniThumbs.append(im);
    });
    const keyboardStart = !e.detail && root.activeElement === primaryBtn; // 키보드로 시작하면 비활성화로 포커스가 사라짐
    panel._r = true;
    if (selected.size > 1) collapse(); // 다중 다운로드도 축소 패널로
    primaryBtn.disabled = true;
    primaryBtn.style.opacity = "1"; // disabled 기본 흐림으로 "받는 중…"이 옅어지지 않게
    primaryBtn.textContent = "받는 중…";
    cancelBtn.hidden = false;
    pauseBtn.hidden = false;
    subRow.style.display = "flex";
    if (keyboardStart) pauseBtn.focus(); // 포커스를 잃지 않게 일시정지로 이동 (마우스·자동 시작은 건드리지 않음)
    closeBtn.style.display = "none";
    panel._paused = false;
    pauseBtn.textContent = "일시정지";
    pauseBtn.setAttribute("aria-pressed", "false");
    rows.forEach((r) => { r.disabled = true; r.style.opacity = ".55"; }); // 비활성 상태가 보이게
    controller = new AbortController();
    savedBytes = 0;
    const wasPlaying = videoEl && !videoEl.paused && !videoEl.ended;
    if (wasPlaying) videoEl.pause(); // 버퍼 고갈로 플레이어가 오류 상태에 빠지는 것 방지
    barEl.getAnimations && barEl.getAnimations().forEach((a) => a.cancel()); // 이전 취소 때 멈춘 바 정리
    barEl.style.transform = "";
    setStatus("준비 중…", 0, true);
    let wakeLock = null;
    navigator.wakeLock?.request("screen").then((w) => { if (panel._r) wakeLock = w; else w.release().catch(() => {}); }).catch(() => {}); // await하면 클릭 제스처가 식어 오디오 재생이 막힐 수 있음
    const onVis = async () => { // 숨겨지면 WakeLock이 자동 해제돼 다시 보일 때 재요청
      if (doc.visibilityState === "visible" && panel._r)
        navigator.wakeLock?.request("screen").then((w) => { if (panel._r) wakeLock = w; else w.release().catch(() => {}); }).catch(() => {}); // await하면 클릭 제스처가 식어 오디오 재생이 막힐 수 있음
    };
    doc.addEventListener("visibilitychange", onVis);

    // 무음 오디오 재생으로 페이지가 얼지 않게 유지 (백그라운드 꼼수)
    let keepAlive = null, keepAliveUrl = null, prevMetadata = null, metadataSet = false;
    try {
      const sr = 8000, secs = 10; // 미디어 바는 5초 넘는 미디어에만 뜸
      const buf = new Int16Array(sr * secs);
      for (let i = 0; i < buf.length; i++)
        buf[i] = Math.sin((2 * Math.PI * 25 * i) / sr) * 3000; // 신호는 크지만 25Hz라 폰 스피커로는 안 들림 (무음이면 미디어 바가 안 뜸)
      const wav = new DataView(new ArrayBuffer(44 + buf.length * 2));
      const wstr = (off, str) => { for (let i = 0; i < str.length; i++) wav.setUint8(off + i, str.charCodeAt(i)); };
      wstr(0, "RIFF"); wav.setUint32(4, 36 + buf.length * 2, true); wstr(8, "WAVEfmt ");
      wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
      wav.setUint32(24, sr, true); wav.setUint32(28, sr * 2, true);
      wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
      wstr(36, "data"); wav.setUint32(40, buf.length * 2, true);
      buf.forEach((v, i) => wav.setInt16(44 + i * 2, v, true));
      keepAliveUrl = URL.createObjectURL(new Blob([wav.buffer], { type: "audio/wav" }));
      keepAlive = new Audio(keepAliveUrl);
      keepAlive.loop = true;
      keepAlive.volume = 1; // 볼륨을 낮추면 무음으로판정돼 미디어 바가 안 뜸
      await Promise.race([keepAlive.play(), sleep(2000)]); // 재생 응답이 없어도 다운로드가 멈추지 않게
      if ("mediaSession" in navigator) {
        prevMetadata = navigator.mediaSession.metadata;
        navigator.mediaSession.metadata = new MediaMetadata({ title: "다운로드 중", artist: title, artwork: thumbSrc ? [{ src: thumbSrc }] : [] });
        metadataSet = true;
        mediaOn = true;
        panel._mediaToken = (panel._mediaToken || 0) + 1; // 이전 다운로드의 지연 정리가 이 표시를 지우지 않게
        try { // 미디어 바 재생/일시정지 버튼을 다운로드 일시정지/재개에 연결
          navigator.mediaSession.setActionHandler("pause", () => { if (!panel._paused) pauseBtn.click(); keepAlive.play().catch(() => {}); });
          navigator.mediaSession.setActionHandler("play", () => { if (panel._paused) pauseBtn.click(); keepAlive.play().catch(() => {}); });
        } catch {}
      }
    } catch { keepAlive = null; }
    const guard = (e) => { e.preventDefault(); e.returnValue = ""; };
    addEventListener("beforeunload", guard);
    panel._cleanup = () => {
      doc.removeEventListener("visibilitychange", onVis);
      removeEventListener("beforeunload", guard);
      wakeLock?.release().catch(() => {});
      mediaOn = false;
      const token = (panel._mediaToken = (panel._mediaToken || 0) + 1);
      const stopMedia = () => {
        if (panel._mediaToken !== token) return; // 새 다운로드가 시작됐으면 건드리지 않음
        if (keepAlive) { keepAlive.pause(); keepAlive.src = ""; }
        if (keepAliveUrl) URL.revokeObjectURL(keepAliveUrl);
        if (metadataSet && "mediaSession" in navigator) {
          navigator.mediaSession.metadata = prevMetadata; // 사이트 원래 값 복원
          try { navigator.mediaSession.setActionHandler("pause", null); navigator.mediaSession.setActionHandler("play", null); } catch {}
        }
      };
      if (metadataSet) setTimeout(stopMedia, 10000); // 완료·실패 문구가 미디어 바에 잠시 남게
      else stopMedia();
    };
    try {
      const items = [...selected].sort((a, b) => a - b).map((i) => list[i]);
      const results = [];
      for (let n = 0; n < items.length; n++) { // 1개씩 순서대로 (하나 실패해도 나머지는 계속)
        const item = items[n];
        const tag = items.length > 1 ? "_" + (n + 1) : "";
        try {
          if (item.type === "HLS" || item.type === "DASH") {
            const { segs, audio, subs } = item.type === "HLS"
              ? await parsePlaylist(item.u, controller)
              : await parseDash(item.u, controller);
            await downloadHls(segs, controller, tag, item.u + tag);
            if (audio) await downloadHls(audio, controller, tag + "_a", item.u + tag + "_a");
            if (subs) await downloadHls(subs, controller, tag + "_sub", item.u + tag + "_sub");
          } else {
            await downloadFile(item, controller, tag);
          }
          results.push({ status: "fulfilled" });
        } catch (err) {
          results.push({ status: "rejected", reason: err });
          if (err && err.message === "stop") break;
        }
      }
      const failedIdx = results.map((r, n) => r.status === "rejected" ? n : -1).filter((n) => n >= 0);
      items.forEach((item, n) => { // 다운로드 불가능한 파일은 표시하지 않음
        const row = rows[list.indexOf(item)];
        if (row) row.style.display = failedIdx.includes(n) ? "none" : "grid";
      });
      if (items.length && failedIdx.length === items.length) throw results[failedIdx[0]].reason;
      try {
        // 다시 받은 항목은 최신으로 옮겨 500개 제한에서 먼저 지워지지 않게
        [...selected].forEach((i) => { const k = histKey(list[i].u); doneHist.delete(k); doneHist.add(k); });
        localStorage.setItem("_dl_done", JSON.stringify([...doneHist].slice(-500)));
      } catch {}
      setStatus("완료 · " + (savedBytes / 1048576).toFixed(1) + "MB", 1, true);
      collapse(); // 완료 후엔 다운로드 전처럼 축소 패널로
    } catch (err) {
      expand();
      const ERRMSG = {
        "404": "서버에서 파일을 못 찾았어요 (404). 영상을 재생한 뒤 다시 눌러보세요",
        "403": "서버가 접근을 거부했어요 (403). 재생 중인지 확인해 주세요",
        "429": "서버가 요청을 제한하고 있어요 (429). 잠시 뒤 다시 시도해 주세요",
        "500": "서버 오류예요 (500)", "502": "서버 오류예요 (502)",
        "503": "서버가 바빠요 (503). 잠시 뒤 다시 시도해 주세요",
        "504": "서버 응답이 늦어요 (504)",
        CORS: "브라우저가 교차 출처 다운로드를 막았어요",
        time: "연결이 너무 느려서 끊겼어요",
        empty: "빈 파일이 왔어요",
        html: "영상 대신 오류 페이지가 왔어요",
        bad: "플레이리스트 형식이 아니에요",
        no: "받을 수 있는 영상을 못 찾았어요",
        DRM: "DRM이 걸린 영상이라 받을 수 없어요",
        enc: "지원하지 않는 암호화 방식이라 받을 수 없어요",
        insecure: "보안 연결(https)이 아니어서 암호화된 영상을 풀 수 없어요",
      };
      const msg = (err && err.message) || "";
      const safeMsg = msg.replace(/https?:\/\/\S+/gi, "[주소]").slice(0, 120); // 원문에 서명 URL·긴 내용이 있어도 패널에 그대로 노출하지 않음
      setStatus(msg === "stop" ? "취소했어요"
        : "실패: " + (ERRMSG[msg]
          || (/^\d{3}$/.test(msg) ? `서버가 요청을 처리하지 못했어요 (${msg})`
            : `알 수 없는 오류예요${safeMsg ? ` (${safeMsg})` : ""}`)), null, true); // 원문은 주소 제거·길이 제한 후 괄호로만 남김
    } finally {
      panel._cleanup?.();
      if (wasPlaying && videoEl) videoEl.play().catch(() => {});
      panel._r = false;
      if (barAnim) { barAnim.pause(); barAnim = null; } // 취소·실패 시 진행 바를 진행 중이던 위치에 그대로 멈춤
      controller = null;
      primaryBtn.disabled = !selected.size;
      primaryBtn.style.opacity = selected.size ? "1" : ".45";
      primaryBtn.textContent = selected.size > 1 ? `다운로드 (${selected.size}개 동시)` : "다운로드";
      // 숨겨지는 버튼에 포커스가 있으면 닫기 버튼으로 옮겨 포커스를 잃지 않게 (숨긴 뒤엔 activeElement가 초기화됨)
      const focusLost = miniFocused || root.activeElement === pauseBtn || root.activeElement === cancelBtn;
      miniFocused = false;
      cancelBtn.hidden = true;
      pauseBtn.hidden = true;
      subRow.style.display = "none";
      closeBtn.style.display = "";
      if (focusLost) closeBtn.focus();
      rows.forEach((r) => { r.disabled = false; r.style.opacity = ""; });
    }
  };
  if (list.length === 1 && !doneHist.has(histKey(list[0].u))) {
    probeCand(list[0]).then((ok) => { if (ok) primaryBtn.click(); }); // 받을 수 있을 때만 자동 시작
  }
})();
