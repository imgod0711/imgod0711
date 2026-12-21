// downloader.js — 외부 JS 로더 북마크릿이 불러오는 본체
// UI는 Apple HIG 원칙 적용: 유리 재질 패널, 위계 있는 타이포, 44pt 터치 타깃,
// 주요 행동 하나만 강조, 정직한 진행률, 라이트/다크 자동 대응.
(async () => {
  const doc = document;
  const VER = "2.2.10-dev";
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
      const bg = getComputedStyle(node).backgroundColor;
      const m = bg.match(/[\d.]+/g);
      if (!m || m.length < 3) continue;
      let [r, g, b, a = 1] = m.map(Number);
      // color(srgb 1 1 1)은 0~1 값이라 그대로 읽으면 흰 배경도 어둡다고 본다. oklch 등
      // 다른 색 공간은 숫자 의미가 달라 읽지 않고 다음 후보·시스템 설정으로 넘긴다
      if (bg.startsWith("color(")) {
        if (!/^color\((?:srgb|display-p3) /.test(bg)) continue;
        r *= 255; g *= 255; b *= 255;
      } else if (!bg.startsWith("rgb")) continue;
      if (a < .5) continue; // 반투명 배경은 뒤 색이 비쳐 테마를 정할 근거가 못 된다
      return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
    }
    return matchMedia("(prefers-color-scheme: dark)").matches;
  })();

  // ================= 비디오 후보 찾기 =================
  const cand = new Map(); // url -> {u,type,score}
  const addCand = (raw, score) => {
    if (!raw) return;
    // 스크립트·CSS에서 긁은 주소 끝의 닫는 괄호·쉼표는 주소가 아니다 (서명 쿼리 뒤에 붙으면 404).
    // 여는 괄호와 짝이 맞는 경우는 주소 일부일 수 있어 남긴다
    let s0 = String(raw).trim().replace(/[,;]+$/, "");
    const pairs = { ")": "(", "]": "[", "}": "{" };
    while (pairs[s0.slice(-1)] &&
      s0.split(s0.slice(-1)).length > s0.split(pairs[s0.slice(-1)]).length)
      s0 = s0.slice(0, -1).replace(/[,;]+$/, "");
    let u;
    try { u = abs(s0); } catch { return; }
    const m = u.match(/\.(m3u8|mpd|mp4|webm|mov|m4v)(?:[?#&;]|$)/i); // ?file=video.mp4&token=…처럼 쿼리 안 확장자 뒤에 &가 와도 후보로
    if (!m) return;
    const type = m[1].toLowerCase() === "m3u8" ? "HLS" : m[1].toLowerCase() === "mpd" ? "DASH" : "FILE";
    let s = score + (type === "FILE" ? 0 : 20);
    const low = u.toLowerCase();
    if (/master|playlist|index|main|stream/.test(low)) s += 8;
    const isAd = /(?:^|[^a-z0-9])ad[sx]?[._/-]|preview|trailer|sample|thumb|teaser|promo|banner|logo|icon|sprite|doubleclick|googlesyndication|adservice/.test(low);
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
      .replace(/\\u003d/gi, "=")
      .replace(/\\u002f/gi, "/") // JSON에서 \/ 대신 \u002f·\u003a·\u003f로 이스케이프된 URL도 탐지 (서명 쿼리까지)
      .replace(/\\u003a/gi, ":")
      .replace(/\\u003f/gi, "?");
    // 확장자가 쿼리 안에 있으면(?file=video.mp4&token=…) 뒤의 &서명까지 포함해야 404가 안 난다
    (clean.match(/[^\s"'<>\\]+?\.(?:m3u8|mpd|mp4|webm|mov|m4v)(?:[?#&][^\s"'<>\\]*)?/gi) || [])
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
  const list = nonAd.length ? nonAd : allCands; // 전부 표시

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
    `border:.5px solid ${C.border};border-radius:30px;padding:14px 12px;position:relative;overflow:hidden;` +
    `box-shadow:0 18px 50px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,${dark ? ".28" : ".65"}),inset 0 -1px 0 rgba(255,255,255,${dark ? ".08" : ".25"}),inset 1px 0 0 rgba(255,255,255,${dark ? ".10" : ".35"})`);
  // 인라인 스타일로는 못 거는 상태 규칙만 섀도우 스타일로: 탭 하이라이트·더블탭 줌 지연·길게 눌러 텍스트 선택/썸네일 드래그 간섭 제거, 키보드 포커스 링 보장, 비활성 버튼은 클릭 커서 제거, 인쇄 시 패널 숨김
  card.className = "glass";
  root.append(el("style", null,
    `@media print{:host{display:none!important}}button{-webkit-tap-highlight-color:transparent;touch-action:manipulation;user-select:none}button img{pointer-events:none}button:focus-visible,[role="checkbox"]:focus-visible{outline:2px solid ${C.accent};outline-offset:2px}button:disabled{cursor:default!important}` +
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
    // pointercancel(터치 중단·브라우저 제스처 가로채기)도 up과 같이 정리하지 않으면
    // move 리스너가 남아 누르지 않은 포인터 움직임에도 패널이 따라다닌다
    const up = () => { head.removeEventListener("pointermove", move); head.removeEventListener("pointerup", up); head.removeEventListener("pointercancel", up); };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
    head.addEventListener("pointercancel", up);
  });
  const grabber = el("div", `width:36px;height:5px;border-radius:3px;background:${C.sub};opacity:.45;margin:0 auto 12px;transform:translateX(22px);box-sizing:border-box`); // 드래그 손잡이 (head 오른쪽 패딩 44px만큼 보정해 중앙 정렬)
  head.append(grabber);
  const titleBox = el("div", "flex:1;min-width:0;box-sizing:border-box");
  const ttl = el("div",
    "font-size:17px;font-weight:600;letter-spacing:-.2px;white-space:normal;overflow-wrap:anywhere;word-break:keep-all;box-sizing:border-box",
    title);
  const sub = el("div", `font-size:13px;color:${C.sub};margin-top:2px;box-sizing:border-box`,
    list.length ? VER : `동영상을 찾지 못했어요 · ${VER}`);
   titleBox.append(ttl, sub);
  const closeBtn = el("button",
    `width:44px;height:44px;margin:-6px -6px 0 0;border:0;cursor:pointer;background:radial-gradient(circle,rgba(120,120,128,.16) 0 16px,transparent 16px);color:${C.sub};font-size:15px;position:absolute;right:0;top:0;box-sizing:border-box;padding:0`, // 터치 44px(HIG), 보이는 원은 32px 유지
    "✕\uFE0E"); // 텍스트 표시 강제: 기기별 이모지 렌더링 방지 (↓와 같은 처리)
  closeBtn.setAttribute("aria-label", "닫기");
  head.append(titleBox, closeBtn);
  card.append(head);

  const listEl = el("div",
    "margin:10px 0 4px;display:flex;flex-direction:column;gap:4px !important;max-height:38vh;max-height:38dvh;overflow-y:auto;scrollbar-gutter:stable;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;box-sizing:border-box"); // 목록 높이도 패널처럼 dvh 기준 (vh 폴백 먼저 선언)
  listEl.setAttribute("role", "group"); // 다중 선택 체크박스 묶음 (radiogroup 아님)
  listEl.setAttribute("aria-label", "다운로드 목록");
  card.append(listEl);


  // 받은 기록 (이 사이트 브라우저 저장소)
  const histKey = (u) => { try { const x = new URL(u); return x.host + x.pathname; } catch { return u; } };
  // FILE 확장자는 경로 끝을 먼저 본다. 주소 전체에서 찾으면 .webm 파일도 서명 쿼리의 file=video.mp4 때문에 .mp4로 저장된다.
  // 경로에 확장자가 없을 때만 쿼리·해시의 확장자를 쓴다 (/download?file=video.webm 형태)
  const fileExt = (u) => {
    const [path, ...rest] = u.split(/[?#]/);
    return ((path.match(/\.(mp4|webm|mov|m4v)$/i) ||
      rest.join("?").match(/\.(mp4|webm|mov|m4v)(?:[&#;]|$)/i) || [, "mp4"])[1]).toLowerCase();
  };
  const doneHist = (() => { try { const v = JSON.parse(localStorage.getItem("_dl_done") || "[]"); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); } })();
  const selected = new Set(list.length === 1 ? [0] : []); // 다중 선택일 땐 미리 선택하지 않음
  const probeOk = list.map(() => true); // 확인 전엔 전부 가능으로 보고, 확인 실패한 후보는 전체 선택에서 뺀다
  const rowCss = (on) =>
    "position:relative;display:grid;grid-template-columns:112px minmax(0,1fr);align-items:center;column-gap:6px;text-align:left;min-height:60px;flex:none;padding:4px;border-radius:12px;font-size:13px;line-height:1.35;" +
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
      const eligible = list.map((_, i) => i).filter((i) => probeOk[i]);
      const all = eligible.length > 0 && eligible.every((i) => selected.has(i));
      selRow.textContent = all ? "전체 해제" : "전체 선택";
      selRow.style.background = all ? C.accent : C.accentBg; // 활성화/비활성화 구분
      selRow.style.color = all ? "#fff" : C.accent;
    }
    if (!addImgBtn.hidden) syncAddImgBtn();
    if (!panel._r) { // 다운로드 중 이미지 선택이 버튼 문구를 덮지 않게
      primaryBtn.textContent = selected.size > 1 ? `다운로드 (${selected.size}개 동시)` :
        !selected.size && selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` : "다운로드";
      primaryBtn.disabled = !selected.size && !selectedImgs.size;
      primaryBtn.style.opacity = selected.size || selectedImgs.size ? "1" : ".45";
    }
  };
  const selRow = el("button",
    `flex:1;min-height:28px;padding:0 10px;border-radius:14px;border:0;cursor:pointer;font:inherit;font-size:13px;font-weight:600;background:${C.accentBg};color:${C.accent};box-sizing:border-box`,
    "전체 선택");
  selRow.onclick = () => {
    // 다운로드 중에도 전체 선택 가능 (+로 추가)
    const eligible = list.map((_, i) => i).filter((i) => probeOk[i]); // 숨겨진 확인 실패 후보까지 받으려 하지 않게
    if (eligible.length && eligible.every((i) => selected.has(i))) selected.clear();
    else eligible.forEach((i) => selected.add(i));
    refreshSelection();
  };
  const selBtnRow = el("div", "display:flex;gap:8px;margin-top:10px;box-sizing:border-box");
  selBtnRow.append(selRow);
  if (list.length > 1) card.insertBefore(selBtnRow, listEl);
  const probeCand = async (c) => { // 실제로 받을 수 있는 영상인지 확인
    // 응답 없는 후보 하나가 있으면 확인이 끝나지 않아 모든 행이 숨겨진 채로 남는다.
    // 10초 안에 안 끝나면 그 후보만 제외하고 나머지는 표시한다 (단일 후보는 확인 없이 바로 시작하므로 영향 없음)
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try { return await (async () => {
    try {
      const r = await fetch(c.u, { method: "HEAD", signal: ctrl.signal });
      if (r.ok) {
        const ct = (r.headers.get("content-type") || "").toLowerCase();
        if (!ct || /video|mpegurl|dash|octet-stream|mp4|webm/.test(ct)) return true; // application/dash+xml은 DASH 표준 형식이라 허용 (본문 <MPD 검증은 받을 때 parseDash가 함)
        if (c.type === "FILE") return false; // FILE은 본문 표식이 없어 형식만으로 판단 (이미지 등을 영상으로 오인 방지)
        // HLS/DASH는 형식이 text/plain 등으로 잘못 붙은 서버가 있어, 아래 본문 표식(#EXTM3U·<MPD) 확인으로 넘긴다
      }
      if (r.status === 403 || r.status === 404) return false;
    } catch {}
    try {
      const r = await fetch(c.u, { headers: { Range: "bytes=0-16383" }, signal: ctrl.signal });
      if (!r.ok && r.status !== 206) { try { r.body?.cancel(); } catch {} return false; }
      // 앞부분만 읽고 취소: Range를 무시하는 서버가 파일 전체를 보내도 확인만으로 다 받지 않게
      let head = "";
      if (r.body?.getReader) {
        const reader = r.body.getReader(), dec = new TextDecoder();
        while (head.length < 16384) {
          const { done, value } = await reader.read();
          if (done) break;
          // 청크 하나가 수 MB일 수 있어 필요한 만큼만 디코딩한다 (Range 무시 서버·동시 확인에서 메모리 급증 방지)
          head += dec.decode(value.subarray(0, Math.max(0, 16384 - head.length)), { stream: true });
        }
        try { await reader.cancel(); } catch {}
      } else if (c.type === "FILE") {
        // reader 없는 구형 브라우저에서 r.text()는 확인만으로 영상 파일 전체를 받는다. 형식만 보고 판단한다
        const ct = (r.headers.get("content-type") || "").toLowerCase();
        try { r.body?.cancel(); } catch {}
        return !ct.includes("text/html");
      } else head = await r.text();
      if (c.type === "HLS") return head.includes("#EXTM3U");
      if (c.type === "DASH") return head.includes("<MPD"); // 오류 페이지가 mpd 후보로 표시되지 않게
      const low = head.trimStart().toLowerCase();
      // mp4·webm·mov는 HTML·XML·JSON으로 시작할 수 없다. API가 JSON/XML 오류를 200으로
      // 돌려주는 서버에선 그 오류 본문이 영상 후보로 표시됐다
      return !/^(<!doctype|<html|<\?xml|[{[])/.test(low);
    } catch { return false; }
    })(); } finally { clearTimeout(timer); }
  };
  const textCache = new Map(); // 선택하는 순간 목록 파일을 미리 읽어 "준비 중" 구간을 줄인다
  const prefetchText = (c) => {
    if (!c || (c.type !== "HLS" && c.type !== "DASH") || textCache.has(c.u)) return;
    textCache.set(c.u, fetch(c.u).then((r) => r.ok ? r.text() : null).catch(() => null));
  };
  let thumbQueue = Promise.resolve(); // 장면 캡처를 한 번에 하나씩만: 전부 동시에 영상을 불러오면 느린 회선에서 다운로드와 경쟁한다
  const queueThumb = (fn) => { thumbQueue = thumbQueue.then(() => panel._r ? null : fn()).catch(() => {}); };
  if (list.length === 1) prefetchText(list[0]);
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
    const ext = c.type === "FILE" ? fileExt(c.u) :
      c.type === "DASH" ? "mp4" : "ts";
    const fileName = title + "." + ext; // 항목 표시에서 도메인 제외 (저장 파일명은 도메인_제목 유지)
    const wrap = "display:block;max-width:100%;overflow-wrap:break-word;word-break:break-word;box-sizing:border-box";
    meta.append(
      el("b", wrap + ";font-size:13px;font-weight:600", fileName),
      (() => { const r = el("small", wrap + `;font-size:11px;color:${C.sub}`, `해상도 ${resHint || "확인 중"}`); meta._res = r; return r; })(),
      el("small", wrap + `;font-size:11px;color:${C.sub}`,
        doneHist.has(histKey(c.u)) ? "다운로드 받음" : "다운로드 안 받음")
    );
    if (thumbSrc) {
      const thumb = el("img",
        "width:112px;height:54px;object-fit:cover;border-radius:8px;flex:none;box-sizing:border-box;background:rgba(120,120,128,.25)");
      thumb.alt = "";
      thumb.decoding = "async";
      let thumbTry = 0;
      thumb.onerror = () => { // 다음 썸네일 후보 시도, 다 실패하면 자리 표시
        thumbTry++;
        if (thumbTry < thumbSrcs.length) { thumb.src = thumbSrcs[thumbTry]; return; }
        const ph = el("span",
          `width:112px;height:54px;border-radius:8px;flex:none;display:flex;align-items:center;justify-content:center;background:rgba(120,120,128,.45);color:${C.text};font-size:16px;box-sizing:border-box`,
          "▶\uFE0E");
        thumb.replaceWith(ph);
      };
      thumb.src = thumbSrc;
      if (c.type === "FILE" && list.length > 1) queueThumb(() => new Promise((resolve) => { // 후보별 실제 장면 (단일은 다운로드와 경쟁 방지, 느리면 이미지 썸네일만으로 충분)
        const v = doc.createElement("video");
        v.muted = true; v.playsInline = true; v.preload = "metadata"; v.crossOrigin = "anonymous";
        const done = () => { v.removeAttribute("src"); v.load(); resolve(); };
        const timer = setTimeout(done, 8000); // 느린 서버에서 큐가 영원히 막히지 않게
        v.onloadedmetadata = () => { if (v.videoHeight && !resHint) meta._res.textContent = `해상도 ${v.videoWidth}×${v.videoHeight}`; };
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
          clearTimeout(timer); done();
        };
        v.onerror = () => { clearTimeout(timer); done(); };
        v.src = c.u;
      }));
      b.append(check, thumb, meta);
    } else {
      const ph = el("span",
        `width:112px;height:54px;border-radius:8px;flex:none;display:flex;align-items:center;justify-content:center;background:rgba(120,120,128,.25);color:${C.sub};box-sizing:border-box`,
        "▶\uFE0E");
      b.append(check, ph, meta);
    }
    b.onclick = () => { // 다운로드 중에도 골라서 +로 추가 가능
      if (selected.has(idx)) selected.delete(idx); else { selected.add(idx); prefetchText(c); }
      refreshSelection();
    };
    b.tabIndex = 0; // div 행도 키보드(Enter/Space)로 선택 가능하게
    b.onkeydown = (e) => {
      if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); b.click(); }
    };
    listEl.append(b);
    return b;
  });
  (async () => { // 확인은 한 번에 6개씩: 전부 동시에 보내면 느린 서버에서 목록 표시가 늦어지고 멀쩡한 후보가 걸러진다
    const oks = new Array(list.length).fill(true);
    let nextProbe = 0;
    await Promise.all(Array.from({ length: Math.min(6, list.length) }, async () => {
      while (nextProbe < list.length) {
        const i = nextProbe++;
        if (list.length > 1) oks[i] = await probeCand(list[i]);
      }
    }));
    return oks;
  })().then((oks) => { // 가능한 후보만 표시 (단일은 바로 시작)
    oks.forEach((ok, i) => { probeOk[i] = ok; });
    const order = rows.map((r, i) => i).sort((a, b) => (oks[b] ? 1 : 0) - (oks[a] ? 1 : 0));
    order.forEach((i) => listEl.append(rows[i]));
    rows.forEach((r, i) => {
      if (oks[i]) { r.style.display = "grid"; return; } // ""면 grid 배치가 사라져 글자가 아래로 감
      r.style.display = "none";
      if (selected.has(i) && !panel._r) selected.delete(i);
    });
    if (!panel._r) refreshSelection(); // 확인 뒤 전체 선택 문구·색을 실제 가능한 후보 기준으로 맞춤
  });
  rows.forEach((r) => { r.style.display = "none"; }); // 확인 전에는 숨김

  const progEl = el("div", "margin-top:10px;box-sizing:border-box");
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

  const actions = el("div", "display:flex;flex-direction:column;margin-top:12px;box-sizing:border-box");
  const primaryBtn = el("button",
    `flex:1;width:100%;min-width:0;min-height:40px;border-radius:16px;border:0;cursor:pointer;background:linear-gradient(180deg,rgba(255,255,255,.28),rgba(255,255,255,0) 55%),${C.accent};box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 6px 18px rgba(0,122,255,.35);color:#fff;font:inherit;font-size:15px;font-weight:600;box-sizing:border-box;padding:0`,
    "다운로드");
  const queuedImgs = new Set(); // 다운로드 중 +로 추가한 이미지 (영상 끝나면 저장)
  const vidQueue = []; // 다운로드 중 +로 추가한 영상 대기열
  const vidQueued = new Set();
  const addImgBtn = el("button",
    `flex:none;width:52px;min-height:40px;border-radius:16px;border:0;cursor:pointer;background:${C.accentBg};color:${C.accent};font:inherit;font-size:15px;font-weight:700;box-sizing:border-box;padding:0`,
    "+");
  addImgBtn.hidden = true;
  addImgBtn.setAttribute("aria-label", "선택한 영상·이미지 다운로드에 추가");
  const syncAddImgBtn = () => {
    const pending = [...selectedImgs].filter((u) => !queuedImgs.has(u)).length
      + [...selected].filter((i) => !vidQueued.has(i)).length;
    addImgBtn.textContent = pending ? `+${pending}` : (queuedImgs.size || vidQueued.size) ? "✓" : "+";
    addImgBtn.disabled = !pending;
    addImgBtn.style.opacity = pending ? "1" : ".55";
  };
  addImgBtn.onclick = () => {
    selectedImgs.forEach((u) => queuedImgs.add(u));
    [...selected].sort((a, b) => a - b).forEach((i) => { if (!vidQueued.has(i)) { vidQueued.add(i); vidQueue.push(i); } });
    syncAddImgBtn();
  };
  const cancelBtn = el("button",
    `flex:1;min-height:40px;padding:0;border-radius:16px;box-shadow:inset 0 1px 0 rgba(255,255,255,.35);border:0;cursor:pointer;background:${C.dangerBg};color:${C.danger};font:inherit;font-weight:600;box-sizing:border-box`,
    "취소");
  cancelBtn.hidden = true;
  const pauseBtn = el("button",
    `flex:1;min-height:40px;padding:0;border-radius:16px;box-shadow:inset 0 1px 0 rgba(255,255,255,.35);border:0;cursor:pointer;background:${C.row};color:${C.text};font:inherit;font-weight:600;box-sizing:border-box`,
    "일시정지");
  pauseBtn.hidden = true;
  pauseBtn.setAttribute("aria-pressed", "false"); // 토글 상태는 라벨만이 아니라 상태로도 전달
  const subRow = el("div", "display:none;gap:8px;margin-top:8px;box-sizing:border-box");
  subRow.append(pauseBtn, cancelBtn);
  // 이미지 추출: 페이지 이미지·포스터·현재 화면을 골라 저장
  const imgBtn = el("button",
    `margin-top:8px;min-height:34px;width:100%;border-radius:12px;border:0;cursor:pointer;font:inherit;font-weight:600;background:${C.row};color:${C.text};box-sizing:border-box`,
    "이미지 추출");
  let imgShown = false;
  const selectedImgs = new Set();
  let imgCount = 0; // 이미지 파일명 중복 방지
  const saveImg = async (u) => { // 1=저장, 0=새 탭으로 열음(직접 저장 필요), -1=실패(팝업 차단 등)
    try {
      const r = await fetch(u);
      if (!r.ok) throw 0;
      const buf = await r.arrayBuffer();
      if (!buf.byteLength) throw 0; // 빈 응답은 파일명 번호만 소모하지 않게
      // 확장자는 URL보다 실제 응답 형식을 우선 (주소만 .jpg이고 내용은 png인 경우 방지)
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      const head = new TextDecoder().decode(buf.slice(0, 64)).trimStart().toLowerCase();
      // JSON 오류 본문도 jpg로 저장하지 않는다 (SVG의 <?xml·<svg는 정상 이미지라 제외하지 않음)
      if (ct.includes("text/html") || ct.includes("application/json") || head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("{") || head.startsWith("[")) throw 0; // 로그인·오류 페이지를 jpg로 저장하고 완료로 표시하지 않게 (새 탭으로 넘김)
      const extRaw = (ct.match(/image\/(svg\+xml|jpe?g|png|webp|gif|avif|bmp|tiff|heic|heif)/) ||
        u.match(/\.(svg|jpe?g|png|webp|gif|avif|bmp|tiff|heic|heif)(?:[?#&;]|$)/i) || [, "jpg"])[1].toLowerCase(); // bmp·tiff·heic를 jpg로 저장하면 열리지 않는 파일이 된다
      const ext = extRaw === "jpeg" ? "jpg" : extRaw.startsWith("svg") ? "svg" : extRaw; // SVG를 jpg로 저장해 열리지 않는 파일로 만들지 않게
      saveBlob([buf], "." + ext, `_${++imgCount}`);
      try { doneHist.add(histKey(u)); localStorage.setItem("_dl_done", JSON.stringify([...doneHist].slice(-500))); } catch {}
      return 1;
    } catch { // CORS로 막히면 새 탭에서 직접 저장, 팝업 차단이면 실패로 보고
      const w = window.open(u, "_blank");
      if (w) { try { w.opener = null; } catch {} } // noopener를 쓰면 성공해도 null이 와 팝업 차단을 구분 못 하므로 연 뒤 끊음 (새 탭이 이 페이지를 조작하지 못하게)
      return w ? 0 : -1;
    }
  };
  const saveImgs = async (urls) => { // 1개씩 간격 없이 바로바로
    const res = { saved: 0, opened: 0, failed: 0 };
    for (const u of urls) {
      const r = await saveImg(u);
      if (r > 0) res.saved++; else if (r === 0) res.opened++; else res.failed++;
    }
    return res;
  };
  imgBtn.onclick = () => {
    if (imgShown) return; // 다운로드 중에도 이미지 추출 가능 (저장은 영상 끝나고)
    if (panel._r) { addImgBtn.hidden = false; syncAddImgBtn(); }
    imgShown = true;
    imgBtn.style.display = "none"; // 추출 후 버튼 숨김
    const urls = new Set();
    const addUrl = (u) => {
      if (!u || u.startsWith("data:")) return;
      if (/banner|(?:^|[^a-z0-9])ad[sx]?[._/-]|promo|logo|icon|sprite|tracking|pixel/i.test(u)) return;
      try { urls.add(new URL(u, location.href).href); } catch {}
    };
    const srcsetBest = (ss) => { // srcset에서 가장 큰 후보
      if (!ss) return "";
      // 쉼표로 자르면 URL 안 쉼표(Cloudinary 변환 옵션 등)에서 주소가 끊긴다. 공백 토큰으로 나눠
      // 설명자(400w·1.5x)만 따로 읽는다 (parseInt면 1.5x와 1.25x가 동률이 됨)
      const parts = [];
      for (const t of ss.trim().split(/\s+/)) {
        if (t === ",") continue;
        const d = t.match(/^(\d+(?:\.\d+)?)[wx](?:,(.*))?$/);
        if (d && parts.length) {
          parts[parts.length - 1][1] = parseFloat(d[1]);
          if (d[2]) parts.push([d[2].replace(/,$/, ""), 0]); // "400w,다음주소"처럼 붙은 경우
        } else parts.push([t.replace(/,$/, ""), 0]);
      }
      parts.sort((a, b) => b[1] - a[1]);
      return parts.length ? parts[0][0] : "";
    };
    doc.querySelectorAll("img").forEach((im) => {
      // 배너·광고·로고·아이콘 제외, 받을 만한 이미지만
      const srcLow = (im.currentSrc || im.src || "").toLowerCase();
      if (/banner|(?:^|[^a-z0-9])ad[sx]?[._/-]|promo|logo|icon|sprite|tracking|pixel/.test(srcLow)) return;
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
      // 저장·표시 확장자(bmp·tiff·heic·heif 포함)와 수집 기준을 맞춤. svg 링크는 아이콘 노이즈라 기존대로 수집하지 않음
      if (/\.(jpe?g|png|webp|gif|avif|bmp|tiff|heic|heif)(?:[?#&;]|$)/i.test(a.href)) addUrl(a.href); // ?file=pic.jpg&token= 형태도 이미지 링크로
    });
    doc.querySelectorAll("div,section,article,figure,span").forEach((e) => { // CSS 배경 이미지
      const bg = getComputedStyle(e).backgroundImage;
      // 배경이 여러 겹(url(...), url(...))이면 첫 겹만 수집됐다. 전부 수집한다
      // (data:·광고·로고 제외는 addUrl이 그대로 적용)
      if (bg) for (const m of bg.matchAll(/url\(["']?([^"')]+)["']?\)/g)) addUrl(m[1]);
    });
    const og = doc.querySelector('meta[property="og:image"]');
    if (og) addUrl(og.content);
    if (videoEl) addUrl(videoEl.poster);
    const imgUrls = [...urls]; // 전부 표시
    const imgRows = [];
    const imgAllBtn = el("button", `flex:1;min-height:28px;padding:0 10px;border-radius:14px;border:0;cursor:pointer;font:inherit;font-size:13px;font-weight:600;background:${C.accentBg};color:${C.accent};box-sizing:border-box`, "이미지 전체 선택");
    const syncImgAllBtn = () => { // 깨진 이미지가 빠진 뒤에도 문구·색이 실제 선택과 맞게
      const all = imgUrls.length > 0 && imgUrls.every((u) => selectedImgs.has(u));
      imgAllBtn.textContent = all ? "이미지 전체 해제" : "이미지 전체 선택";
      imgAllBtn.style.background = all ? C.accent : C.accentBg;
      imgAllBtn.style.color = all ? "#fff" : C.accent;
    };
    imgAllBtn.onclick = () => {
      if (!imgUrls.length) return; // 전부 깨져 비면 every가 true라 문구만 뒤집힘
      const all = imgUrls.every((u) => selectedImgs.has(u));
      imgUrls.forEach((u) => { if (all) selectedImgs.delete(u); else selectedImgs.add(u); });
      imgRows.forEach(({ b, check, u }) => {
        const on = selectedImgs.has(u);
        b.style.cssText = rowCss(on);
        b.setAttribute("aria-checked", on ? "true" : "false");
        check.style.visibility = on ? "visible" : "hidden";
      });
      syncImgAllBtn();
      if (!addImgBtn.hidden) syncAddImgBtn();
      if (!list.length) {
        primaryBtn.disabled = !selectedImgs.size;
        primaryBtn.style.opacity = selectedImgs.size ? "1" : ".45";
        primaryBtn.textContent = selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` : "이미지를 선택하세요";
        primaryBtn.onclick = async () => {
          primaryBtn.disabled = true; // 저장 중 재클릭으로 같은 이미지가 두 번 저장되지 않게
          const r = await saveImgs([...selectedImgs]);
          primaryBtn.disabled = !selectedImgs.size;
          setStatus(r.failed || r.opened
            ? `이미지 ${r.saved}개 저장` + (r.opened ? ` · ${r.opened}개는 새 탭에서 직접 저장` : "") + (r.failed ? ` · ${r.failed}개 실패` : "")
            : `완료 · 이미지 ${r.saved}개 저장`, r.failed ? null : 1, true); // 전부 저장됐을 때만 완료로 표시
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
        "width:112px;height:54px;object-fit:cover;border-radius:8px;flex:none;box-sizing:border-box;background:rgba(120,120,128,.25)");
      thumb.alt = "";
      thumb.loading = "lazy";
      thumb.onerror = () => { // 진짜 이미지가 아니면 목록에서 제외
        b.remove();
        const at = imgUrls.indexOf(u);
        if (at >= 0) imgUrls.splice(at, 1); // 전체 선택이 깨진 이미지를 다시 고르지 않게
        if (selectedImgs.delete(u)) { // 선택된 뒤 깨진 경우 버튼 개수·상태를 실제 선택과 맞춤
          if (!list.length) {
            primaryBtn.disabled = !selectedImgs.size;
            primaryBtn.style.opacity = selectedImgs.size ? "1" : ".45";
            primaryBtn.textContent = selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` : "이미지를 선택하세요";
          } else refreshSelection();
        }
        syncImgAllBtn(); // 남은 이미지가 전부 선택 상태가 됐거나 전부 깨진 경우 문구·색 맞춤
      };
      thumb.src = u;
      const meta = el("span", "flex:1;min-width:0;box-sizing:border-box");
      const wrap = "display:block;max-width:100%;overflow-wrap:break-word;word-break:break-word;box-sizing:border-box";
      // 표시 확장자도 저장과 같은 기준: 경로 끝을 먼저 보고, 없을 때만 쿼리·해시를 본다.
      // 주소 전체에서 첫 확장자를 잡으면 .png 파일도 서명 쿼리의 file=photo.jpg 때문에 .jpg로,
      // 대문자 .JPEG는 .JPEG로 표시돼 실제 저장 파일명과 어긋난다
      const [iPath, ...iRest] = u.split(/[?#]/);
      const iExt = ((iPath.match(/\.(svg|jpe?g|png|gif|webp|avif|bmp|tiff|heic|heif)$/i) ||
        iRest.join("?").match(/\.(svg|jpe?g|png|gif|webp|avif|bmp|tiff|heic|heif)(?:[&#;]|$)/i) || [, "jpg"])[1])
        .toLowerCase().replace("jpeg", "jpg");
      const resEl = el("small", wrap + `;font-size:11px;color:${C.sub}`, "해상도 확인 중");
      meta.append(
        el("b", wrap + ";font-size:13px;font-weight:600",
          title + "_" + (i + 1) + "." + iExt),
        resEl,
        el("small", wrap + `;font-size:11px;color:${C.sub}`, doneHist.has(histKey(u)) ? "다운로드 받음" : "다운로드 안 받음")
      );
      thumb.addEventListener("load", () => {
        if (thumb.naturalWidth) resEl.textContent = `해상도 ${thumb.naturalWidth}×${thumb.naturalHeight}`;
      });
      b.append(check, thumb, meta);
      b.onclick = () => { // 다운로드 중에도 이미지 선택 가능
        if (selectedImgs.has(u)) selectedImgs.delete(u); else selectedImgs.add(u);
        const on = selectedImgs.has(u);
        b.style.cssText = rowCss(on);
        b.setAttribute("aria-checked", on ? "true" : "false");
        check.style.visibility = on ? "visible" : "hidden";
        refreshSelection();
        if (!list.length) { // 동영상 없이 이미지만 받는 경우
          primaryBtn.disabled = !selectedImgs.size;
          primaryBtn.style.opacity = selectedImgs.size ? "1" : ".45";
          primaryBtn.textContent = selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` : "이미지를 선택하세요";
          primaryBtn.onclick = async () => {
            primaryBtn.disabled = true; // 저장 중 재클릭으로 같은 이미지가 두 번 저장되지 않게
            const r = await saveImgs([...selectedImgs]);
            primaryBtn.disabled = !selectedImgs.size;
            setStatus(r.failed || r.opened
              ? `이미지 ${r.saved}개 저장` + (r.opened ? ` · ${r.opened}개는 새 탭에서 직접 저장` : "") + (r.failed ? ` · ${r.failed}개 실패` : "")
              : `완료 · 이미지 ${r.saved}개 저장`, r.failed ? null : 1, true); // 전부 저장됐을 때만 완료로 표시
          };
        }
      };
      b.tabIndex = 0;
      b.setAttribute("role", "checkbox");
      b.setAttribute("aria-checked", "false");
      b.onkeydown = (e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); b.click(); }
      };
      imgRows.push({ b, check, u });
      listEl.append(b);
    });
    if (!urls.size && !videoEl) setStatus("이미지를 찾지 못했어요", null, true);
  };
  const primaryRow = el("div", "display:flex;gap:8px;box-sizing:border-box");
  primaryRow.append(primaryBtn, addImgBtn);
  actions.append(primaryRow, subRow);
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
          const r = new MediaRecorder(videoEl.captureStream());
          rec = r;
          let recErr = false;
          r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
          // 오류 뒤에도 onstop이 와서 부분 파일을 완료로 저장할 수 있다. 오류를 표시해두고
          // onstop에서 실패로 끝내며, 버튼 문구도 시작 상태로 되돌린다
          r.onerror = () => { recErr = true; };
          const onEnded = () => { if (r.state === "recording") r.stop(); }; // 영상이 끝나면 멈춘 화면을 계속 녹화하지 않고 바로 저장
          r.onstop = () => {
            videoEl.removeEventListener("ended", onEnded);
            if (rec === r) rec = null;
            primaryBtn.textContent = "재생 녹화 시작";
            if (recErr) { setStatus("실패 · 녹화 중 오류가 났어요 (DRM 영상일 수 있어요)", null, true); return; }
            const total = chunks.reduce((a, c) => a + c.size, 0);
            // Safari MediaRecorder는 webm이 아니라 mp4로 녹화한다. 실제 컨테이너와
            // 확장자가 어긋나면 플레이어가 못 여는 파일이 되므로 mimeType을 따른다
            if (total) { saveBlob(chunks, /mp4/i.test(r.mimeType || "") ? ".mp4" : ".webm"); setStatus(`완료 · ${(total / 1048576).toFixed(1)}MB`, 1, true); }
            else setStatus("실패 · 녹화된 내용이 없어요 (DRM 영상일 수 있어요)", null, true);
          };
          videoEl.play().catch(() => {});
          r.start(1000);
          videoEl.addEventListener("ended", onEnded);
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
  const miniDetail = el("span", `font-size:12px;color:${C.sub};flex:1;min-width:0;display:grid;grid-template-columns:1fr auto 1fr;column-gap:6px;row-gap:1px;box-sizing:border-box`); // 정보 2열
  const miniHint = el("span", `font-size:11px;color:${C.sub};flex:none;text-align:right;line-height:1.05;white-space:pre-line;box-sizing:border-box`, "두 번 눌러\n패널 열기");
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
    // 접을 때 none으로 덮은 display를 원래대로: selBtnRow까지 flex로 되돌리지 않으면
    // 전체 선택 행의 간격·너비가 깨지고, 추출 후 숨긴 이미지 버튼이 다시 나타난다
    old.forEach((e) => { e.style.display = e === listEl || e === actions || e === selBtnRow ? "flex" : e === imgBtn && imgShown ? "none" : ""; });
    if (statusEl.textContent) progEl.hidden = false; // 상태가 한 번도 없었으면 빈 진행 바를 보이지 않게
    progEl.style.opacity = "1";
    card.style.padding = "20px";
    panel.style.opacity = "1";
    mini.style.position = "absolute"; mini.style.left = "12px"; mini.style.right = "12px"; mini.style.top = "14px";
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
    mini.style.position = "absolute"; mini.style.left = "12px"; mini.style.right = "12px"; mini.style.top = "14px";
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
    // 패널 안(후보 목록 등) 스크롤은 축소로 치지 않는다. 안 그러면 목록을 스크롤하려 할 때마다 접혀 후보를 볼 수 없다
    if (e.composedPath ? e.composedPath().includes(panel) : e.target === panel) return;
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
  let vidLabel = ""; // 영상 몇 개 중 몇 번째인지
  const setStatus = (txt, frac, say) => {
    if (vidLabel && /[KMG]B/.test(txt) && !txt.startsWith("영상 ")) txt = vidLabel + " · " + txt;
    if (/남은/.test(txt)) { // 확대 패널도 축소 패널과 같은 순서: 남은 시간·속도·받은 양·영상 개수
      const rank = (part) => /남은/.test(part) ? 0 : /[KM]B\/s/.test(part) ? 1 : /^영상/.test(part) ? 3 : /[MG]B/.test(part) ? 2 : 4;
      txt = txt.split(" · ").sort((a, b) => rank(a) - rank(b)).join(" · ");
    }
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
    const rank = (part) => /남은/.test(part) ? 0 : /[KM]B\/s/.test(part) ? 1 : /^영상/.test(part) ? 3 : 2;
    const miniParts = retrying ? [txt] : txt.split(" · ").filter((part) => /영상 \d+\/\d+|[MG]B(?!\/s)|[KM]B\/s|남은/.test(part))
      .sort((a, b) => rank(a) - rank(b)); // 윗줄 남은 시간·속도, 아랫줄 받은 양·영상 개수
    const cells = [];
    miniParts.forEach((part, i) => {
      cells.push(el("span", "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box", part));
      if (i % 2 === 0 && miniParts[i + 1] !== undefined) cells.push(el("span", `color:${C.border};box-sizing:border-box`, "|")); // 열 구분
    });
    miniDetail.replaceChildren(...cells);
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
  const retryAfterMs = (v) => { // 429·503이 알려준 대기 시간을 존중하되 확정 상한 15초 안에서만
    if (!v) return 0;
    const secs = Number(v);
    // 거대한 초 값은 1000을 곱하면 Infinity가 돼 대기가 0으로 사라진다. 상한으로 먼저 자른다
    const ms = secs === Infinity ? 15000 : Number.isFinite(secs) ? Math.min(secs, 15) * 1000 : Date.parse(v) - Date.now(); // 초 숫자 또는 HTTP 날짜
    return Number.isFinite(ms) ? Math.max(0, Math.min(ms, 15000)) : 0;
  };
  async function fetchRetry(url, ctrl, handler, attempt = 0, range) {
    // 타임아웃은 응답 헤더까지만: 본문 전송까지 20초로 묶으면 느린 서버의 큰 FILE·세그먼트는
    // 몇 번 재시도해도 끝까지 못 받고 계속 처음부터 다시 시작한다
    const tCtrl = AbortSignal.any ? new AbortController() : null; // 구형 브라우저는 타임아웃 없이 진행
    let timedOut = false, retryAfter = 0;
    const timer = tCtrl ? setTimeout(() => { timedOut = true; tCtrl.abort(); }, 20000) : null;
    try {
      const res = await fetch(url, {
        signal: tCtrl ? AbortSignal.any([ctrl.signal, tCtrl.signal]) : ctrl.signal,
        // 재시도마다 요청 형태를 바꿔 CORS/Referer 차단을 우회 시도
        credentials: attempt === 1 ? "omit" : undefined,
        referrerPolicy: attempt === 1 ? "no-referrer" : undefined,
        headers: range && attempt < 2 ? { Range: "bytes=" + range.join("-") } : undefined,
      });
      clearTimeout(timer); // 헤더가 왔으면 본문은 걸리는 만큼 받는다
      if (!res.ok) { retryAfter = retryAfterMs(res.headers.get("retry-after")); try { res.body?.cancel(); } catch {} fail(res.status); }
      return await handler(res);
    } catch (err) {
      clearTimeout(timer);
      if (ctrl.signal.aborted) fail("stop");
      // 연결이 끊겨도 웬만하면 중지하지 않는다: 타임아웃·네트워크 오류·429·5xx는
      // 간격을 늘려가며 최대 8번까지 재시도 (403·404 같은 확정 오류는 바로 실패)
      // Range를 거부하는 서버(416)는 범위 없이 다시 받으면 되는 경우가 많다. 범위 헤더는
      // attempt 2부터 빠지므로 그때까지만 재시도하고, 연결 문제가 아니니 대기도 안내도 없이 바로 넘긴다
      const rangeRetry = range && attempt < 2 && err.message === "416";
      const retryable = timedOut || err.name === "TypeError" || rangeRetry ||
        /^(408|429|5\d\d)$/.test(err.message || "");
      if (retryable && attempt < 8) {
        if (!panel._paused && !rangeRetry) setStatus(`연결 재시도 중 (${attempt + 1}/8)`, lastFrac);
        // 대기를 잘게 나눠 취소가 최대 15초 늦게 먹지 않게 (간격·8번 재시도는 그대로)
        const waitMs = rangeRetry ? 0 : Math.max(Math.min(1000 * 2 ** attempt, 15000), retryAfter); // 서버가 더 기다리라고 하면 그만큼 (최대 15초)
        for (let waited = 0; waited < waitMs && !ctrl.signal.aborted; waited += 200)
          await sleep(Math.min(200, waitMs - waited));
        if (ctrl.signal.aborted) fail("stop");
        return fetchRetry(url, ctrl, handler, attempt + 1, range);
      }
      fail(timedOut ? "time" : err.name === "TypeError" ? "CORS" : err.message);
    }
  }
  const fetchBuf = (url, ctrl, range, onBytes) =>
    fetchRetry(url, ctrl, async (res) => {
      // 받는 양을 실시간으로 세서 첫 세그먼트가 끝날 때까지 "준비 중"으로 멈춰 보이지 않게 한다.
      // 재시도하면 이미 센 양을 되돌려 이중으로 세지 않는다
      let counted = 0;
      const totalLen = range ? range[1] - range[0] + 1 : +(res.headers.get("content-length") || 0);
      const count = (n) => { if (onBytes && n) { counted += n; onBytes(n, totalLen); } };
      try {
        if (!res.body?.getReader) {
          const buf = await res.arrayBuffer();
          const out = range && res.status === 200 ? buf.slice(range[0], range[1] + 1) : buf;
          count(out.byteLength);
          return out;
        }
        const reader = res.body.getReader();
        const chunks = [];
        let pos = 0, total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          total += value.byteLength;
          if (range && res.status === 200) // 범위 밖 바이트는 세지 않는다
            count(Math.max(0, Math.min(pos + value.byteLength, range[1] + 1) - Math.max(pos, range[0])));
          else count(value.byteLength);
          pos += value.byteLength;
        }
        const buf = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
        return (range && res.status === 200 ? buf.slice(range[0], range[1] + 1) : buf).buffer;
      } catch (err) {
        if (onBytes && counted) onBytes(-counted);
        throw err;
      }
    }, 0, range);
  const attr = (line, name) => {
    // 속성 목록을 따옴표 안까지 존중하며 읽는다. 정규식으로 찾으면 NAME="English,TYPE=SUBTITLES"처럼
    // 따옴표 값 안에 든 ,TYPE= 패턴이 진짜 TYPE을 가로채 엉뚱한 트랙을 고른다.
    // 이름은 통째로 비교해 AVERAGE-BANDWIDTH를 BANDWIDTH로 오인하지 않고, 소문자 이름(bandwidth=)도 받는다.
    // URI=""처럼 빈 따옴표 값은 빈 값으로 읽어야 URI 없음 검사가 동작한다
    let s = line.slice(line.indexOf(":") + 1);
    while (s) {
      s = s.replace(/^[\s,]+/, "");
      const eq = s.indexOf("=");
      if (eq < 0) break;
      if (s.slice(0, eq).includes(",")) { s = s.slice(s.indexOf(",") + 1); continue; } // = 없는 항목이 다음 속성을 삼키지 않게
      const key = s.slice(0, eq).trim().toUpperCase();
      s = s.slice(eq + 1).replace(/^\s+/, "");
      let val;
      if (s.startsWith('"')) {
        const end = s.indexOf('"', 1);
        val = end < 0 ? s.slice(1) : s.slice(1, end);
        s = end < 0 ? "" : s.slice(end + 1);
      } else {
        const end = s.indexOf(",");
        val = end < 0 ? s : s.slice(0, end);
        s = end < 0 ? "" : s.slice(end + 1);
      }
      if (key === name) return val.trim();
    }
    return null;
  };
  const parseRange = (v, prevEnd) => {
    // 길이가 숫자가 아니면 범위 끝이 NaN이 돼 깨진 Range 헤더를 보낸다. 유효한 양의 정수
    // 길이·오프셋일 때만 범위를 쓰고, 아니면 범위 없이 전체를 받게 null을 돌려준다
    const [lenS, offS] = String(v).trim().split("@");
    if (!/^\d+$/.test(lenS) || (offS != null && !/^\d+$/.test(offS))) return null;
    const len = +lenS;
    if (!Number.isSafeInteger(len) || len <= 0) return null;
    const start = offS != null ? +offS : prevEnd || 0; // 명시적 @0을 오프셋 없음으로 오인해 이전 끝에서 이어받지 않게
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(start + len - 1)) return null; // 거대한 오프셋은 Infinity가 돼 깨진 Range 헤더를 보낸다
    return [start, start + len - 1];
  };

  const fetchText = async (url, ctrl) => {
    const cached = textCache.get(url);
    if (cached) {
      textCache.delete(url);
      const text = await Promise.race([cached, new Promise((_, rej) => ctrl.signal.addEventListener("abort", () => rej(new Error("stop")), { once: true }))]);
      if (text) return text;
    }
    return fetchRetry(url, ctrl, (res) => res.text());
  };
  async function parsePlaylist(url, ctrl, depth = 0, parentVars = {}) {
    const text = await fetchText(url, ctrl);
    if (!text.includes("EXTM3U")) fail("bad");
    const lines = text.split(/\s*\n\s*/).filter(Boolean);
    const is = (line, tag) => line.startsWith("#EXT-X-" + tag);
    // EXT-X-DEFINE 변수({$이름})를 URI에 치환하지 않으면 글자 그대로 요청해 404가 난다.
    // 마스터에서 정의한 변수는 변형 플레이리스트가 IMPORT로 가져오고, QUERYPARAM은 주소 쿼리에서 읽는다
    const vars = Object.create(null); // 변수 이름이 toString·constructor·__proto__면 일반 객체에선 상속 속성과 겹쳐 정의가 빠지고 치환값이 함수 문자열이 된다
    for (const line of lines) {
      if (!is(line, "DEFINE:")) continue;
      const name = attr(line, "NAME"), imp = attr(line, "IMPORT"), qp = attr(line, "QUERYPARAM");
      if (name && !(name in vars)) vars[name] = attr(line, "VALUE") || "";
      else if (imp && Object.hasOwn(parentVars, imp) && !(imp in vars)) vars[imp] = parentVars[imp]; // 기본값 {}의 상속 속성(toString 등)을 부모 변수로 오인하지 않게
      else if (qp && !(qp in vars)) {
        try { vars[qp] = new URL(url).searchParams.get(qp) || ""; } catch { vars[qp] = ""; }
      }
    }
    const sub = (v) => v == null ? v :
      v.replace(/\{\$([\w-]+)\}/g, (m, n) => n in vars ? vars[n] : m); // 모르는 변수는 그대로 둠
    if (text.includes("#EXT-X-STREAM-INF")) {
      if (depth > 3) fail("bad");
      const media = [];
      for (const line of lines) {
        if (!is(line, "MEDIA:") || !attr(line, "URI")) continue;
        // TYPE·DEFAULT는 열거형이라 대소문자를 가리지 않는다 (URI·GROUP-ID 같은 값은 그대로 둠)
        media.push({ type: (attr(line, "TYPE") || "").toUpperCase(), group: attr(line, "GROUP-ID"),
          uri: abs(sub(attr(line, "URI")), url), def: (attr(line, "DEFAULT") || "").toUpperCase() === "YES" });
      }
      // 변형이 AUDIO/SUBTITLES 그룹을 지정하면 그 그룹 안에서만 고른다. 그룹을 무시하면
      // 다국어 오디오가 여러 그룹일 때 엉뚱한 언어 트랙을 받을 수 있다. 그룹 지정이 없으면
      // 기존대로 전체에서, 지정했는데 맞는 그룹이 없으면 GROUP-ID를 생략한 비표준 항목만 폴백
      const pickMedia = (type, group) => {
        const all = media.filter((m) => m.type === type);
        let pool = group ? all.filter((m) => m.group === group) : all;
        if (group && !pool.length) pool = all.filter((m) => !m.group);
        const hit = pool.find((m) => m.def) || pool[0]; // DEFAULT=YES 우선, 없으면 첫 번째
        return hit ? hit.uri : null;
      };
      let best = null, bestBw = -1, bestArea = -1, bestAudioGroup = null, bestSubGroup = null;
      lines.forEach((line, idx) => {
        if (!is(line, "STREAM-INF")) return;
        const bwRaw = +attr(line, "BANDWIDTH");
        const bw = Number.isFinite(bwRaw) && bwRaw > 0 ? bwRaw : 0; // 음수 BANDWIDTH면 유일한 변형도 bestBw(-1)를 못 넘어 통째로 빠진다
        const res = (attr(line, "RESOLUTION") || "").match(/(\d+)x(\d+)/i); // 1920X1080처럼 대문자 X인 인코더도
        const areaRaw = res ? +res[1] * +res[2] : 0; // BANDWIDTH 없거나 동률이면 해상도 면적으로 최고 화질 판정
        const area = Number.isFinite(areaRaw) ? areaRaw : 0; // 거대한 해상도는 Infinity 면적이 돼 이후 변형과 비교가 깨진다 (DASH areaOf와 같은 기준)
        // STREAM-INF와 주소 사이에 주석 줄(#로 시작하되 #EXT가 아닌 줄)이 끼면 그 변형이 통째로
        // 빠졌다. 주석만 건너뛰고, 다른 #EXT 태그가 오면 주소 없는 변형으로 보고 멈춘다
        let next = null;
        for (let j = idx + 1; j < lines.length; j++) {
          if (!lines[j].startsWith("#")) { next = lines[j]; break; }
          if (lines[j].startsWith("#EXT")) break;
        }
        if (next && (bw > bestBw || (bw === bestBw && area > bestArea))) {
          bestBw = bw;
          bestArea = area;
          best = abs(sub(next), url);
          bestAudioGroup = attr(line, "AUDIO");
          bestSubGroup = attr(line, "SUBTITLES");
        }
      });
      if (!best) fail("no");
      const audioUrl = pickMedia("AUDIO", bestAudioGroup);
      const subUrl = pickMedia("SUBTITLES", bestSubGroup);
      const v = await parsePlaylist(best, ctrl, depth + 1, vars);
      if (audioUrl && !v.audio) {
        try { v.audio = (await parsePlaylist(audioUrl, ctrl, depth + 1, vars)).segs; } catch {}
      }
      if (subUrl && !v.subs) {
        try { v.subs = (await parsePlaylist(subUrl, ctrl, depth + 1, vars)).segs; } catch {}
      }
      return v;
    }
    let keyUrl = null, keyIv = null, keyBad = false, mapUrl = null, mapRange = null, seq = 0;
    let segRangeRaw = null, prevEnd = 0, prevUri = null;
    const segs = [];
    for (const line of lines) {
      if (!line.startsWith("#")) {
        if (keyBad) fail("enc"); // FairPlay 등 KEYFORMAT이 identity가 아닌 키는 원본 키가 아니라 복호화에 쓸 수 없음
        const uri = abs(sub(line), url);
        // BYTERANGE 오프셋 생략은 같은 파일의 이전 구간 바로 뒤를 뜻한다.
        // 파일이 바뀌었는데 이전 파일 끝에서 이어받으면 엉뚱한 구간을 받는다
        const range = segRangeRaw ? parseRange(segRangeRaw, uri === prevUri ? prevEnd : 0) : null;
        segs.push({ u: uri, k: keyUrl, v: keyIv, n: seq + segs.length, m: mapUrl, mr: mapRange, r: range });
        prevUri = uri;
        prevEnd = range ? range[1] + 1 : 0;
        segRangeRaw = null;
      } else if (is(line, "MEDIA-SEQUENCE:")) {
        const seqRaw = +line.split(":")[1];
        seq = Number.isSafeInteger(seqRaw) && seqRaw >= 0 ? seqRaw : 0; // 음수·소수면 IV 파생이 깨져 복호화가 실패한다
      }
      else if (line.startsWith("#EXT-X-BYTERANGE:")) segRangeRaw = line.split(":")[1]; // 오프셋 계산은 다음 줄 URI를 본 뒤에
      else if (is(line, "MAP:")) {
        // URI 없는 MAP을 abs(null)로 바꾸면 "null"이라는 상대 주소를 받아오려다 전체가 실패한다
        if (!attr(line, "URI")) continue;
        mapUrl = abs(sub(attr(line, "URI")), url);
        const br = attr(line, "BYTERANGE");
        mapRange = br ? parseRange(br, 0) : null;
      } else if (is(line, "KEY:")) {
        const method = (attr(line, "METHOD") || "").toUpperCase(); // 열거형이라 aes-128·none도 인식
        const keyFormat = attr(line, "KEYFORMAT");
        if (method === "NONE") { keyUrl = keyIv = null; keyBad = false; }
        // 같은 구간에 identity 키와 FairPlay 키를 함께 적는 플레이리스트도 있어, 비-identity는
        // 바로 실패하지 않고 표시만 해둔다. 뒤이어 identity 키가 오면 그걸 쓰고, 세그먼트가
        // 먼저 오면 그때 enc로 실패한다 (엉뚱한 키로 복호화해 손상 파일을 저장하지 않게)
        else if (keyFormat && keyFormat !== "identity") { keyUrl = keyIv = null; keyBad = true; }
        else if (method === "AES-128") {
          if (!attr(line, "URI")) fail("enc"); // 키 주소가 없으면 "null"을 키로 받아 복호화가 깨진다
          keyUrl = abs(sub(attr(line, "URI")), url); keyIv = attr(line, "IV"); keyBad = false;
        }
        else fail("enc"); // SAMPLE-AES 등 미지원 암호화 — 원문 대신 사람 말로 표시
      }
    }
    if (!segs.length) fail("no");
    return { segs, audio: null, subs: null };
  }


  // ================= DASH (mpd) =================
  async function parseDash(url, ctrl) {
    const text = await fetchText(url, ctrl);
    if (!text.includes("<MPD")) fail("bad");
    if (text.includes("ContentProtection")) fail("DRM");
    const xml = new DOMParser().parseFromString(text, "text/xml");
    const baseOf = (node, parentBase) => {
      const b = [...node.children].find((c) => c.tagName === "BaseURL");
      return b ? abs(b.textContent.trim(), parentBase) : parentBase;
    };
    const mpdBase = baseOf(xml.documentElement, url);
    const parseDur = (v) => {
      // PT30M·PT1H처럼 초가 없거나 일·주 단위, PT1.5M처럼 소수 단위여도 길이를 읽게
      // (못 읽으면 0이 돼 SegmentTemplate 세그먼트 수를 못 셈). 연·월은 길이가 일정하지 않아 제외
      const num = "(\\d+(?:\\.\\d*)?|\\.\\d+)"; // 1.2.3 같은 값은 숫자가 아니라 NaN 길이가 된다
      const m = (v || "").match(new RegExp(`^P(?:${num}W)?(?:${num}D)?(?:T(?:${num}H)?(?:${num}M)?(?:${num}S)?)?$`));
      const total = m ? (+m[1] || 0) * 604800 + (+m[2] || 0) * 86400 + (+m[3] || 0) * 3600 + (+m[4] || 0) * 60 + (+m[5] || 0) : 0;
      return Number.isFinite(total) ? total : 0; // 거대한 길이는 Infinity가 돼 세그먼트 루프가 끝나지 않는다
    };
    const dur = parseDur(xml.documentElement.getAttribute("mediaPresentationDuration"));
    const buildSegs = (adapt, adaptBase, period) => {
      const reps = [...adapt.children].filter((c) => c.tagName === "Representation");
      if (!reps.length) return null;
      // BANDWIDTH가 없거나 동률이면 해상도 면적으로 판정 (HLS 변형 선택과 같은 기준).
      // width/height는 Representation이 아니라 AdaptationSet에만 있는 MPD도 있어 둘 다 본다
      const areaOf = (r) => { // 음수 너비·높이가 곱해지면 양수 면적이 돼 엉뚱한 Representation이 최고 화질로 뽑힌다
        const w = +r.getAttribute("width") || +adapt.getAttribute("width") || 0;
        const h = +r.getAttribute("height") || +adapt.getAttribute("height") || 0;
        const area = w > 0 && h > 0 ? w * h : 0;
        return Number.isFinite(area) ? area : 0; // 거대한 너비·높이는 Infinity 면적이 돼 비교가 NaN으로 깨진다
      };
      const bwOf = (r) => { // 음수·Infinity bandwidth는 정렬 비교를 NaN으로 만들어 엉뚱한 Representation을 뽑는다
        const bw = +r.getAttribute("bandwidth");
        return Number.isFinite(bw) && bw > 0 ? bw : 0;
      };
      const rep = reps.sort((a, b) => (bwOf(b) - bwOf(a)) || (areaOf(b) - areaOf(a)))[0];
      const repBase = baseOf(rep, adaptBase);
      // SegmentTemplate/List는 Period 자식으로만 있을 수도 있다 (없으면 단일 파일로 오인해 엉뚱한 주소를 받음)
      const tmpls = [rep, adapt, period]
        .map((n) => [...n.children].find((c) => c.tagName === "SegmentTemplate")).filter(Boolean);
      const tAttr = (name) => { // 하위 요소가 일부 속성만 덮어써도 상위 속성이 빠지지 않게 속성별로 상속
        for (const t of tmpls) if (t.hasAttribute(name)) return t.getAttribute(name);
        return null;
      };
      const list = [...rep.children, ...adapt.children, ...period.children]
        .find((c) => c.tagName === "SegmentList");
      // %0Nd 자리 채움은 Number만이 아니라 Time·Bandwidth에도 붙을 수 있고, $$는 이스케이프된 $다.
      // 한 번에 치환해야 "$$Number$"의 안쪽이나 RepresentationID 값 안의 $Number$가
      // 자리표시자로 다시 치환되지 않는다. 자리 채움 폭은 20으로 제한: %0999999999d면
      // padStart가 RangeError로 전체가 실패한다. Bandwidth는 숫자로 정규화해 공백·소수
      // 표기가 주소에 들어가지 않게, Time은 정수 단위로(duration/timescale 부동소수점 오차 방지)
      const fill = (pattern, num, time) => pattern.replace(
        /\$\$|\$RepresentationID\$|\$(Bandwidth|Number|Time)(?:%0(\d+)d)?\$/g,
        (m, name, w) => m === "$$" ? "$"
          : name == null ? rep.getAttribute("id") || ""
          : String(name === "Bandwidth" ? bwOf(rep) || "" : name === "Number" ? num : Math.round(time))
              .padStart(Math.min(+w || 0, 20), "0"));
      const segs = [];
      if (tmpls.length) {
        const init = tAttr("initialization");
        const media = tAttr("media");
        if (!media) return null;
        const timescaleRaw = +tAttr("timescale");
        const timescale = Number.isFinite(timescaleRaw) && timescaleRaw > 0 ? timescaleRaw : 1; // 음수 timescale이면 세그먼트 수가 음수가 돼 전부 빠진다
        const startAttr = tAttr("startNumber");
        const startRaw = startAttr == null ? 1 : +startAttr;
        const startNumber = Number.isSafeInteger(startRaw) && startRaw >= 0 ? startRaw : 1; // 명시적 0은 유지, 문자·음수·소수는 $Number$에 그대로 들어가 404가 난다
        const timeline = tmpls.flatMap((t) => [...t.children])
          .find((c) => c.tagName === "SegmentTimeline");
        const times = [];
        if (timeline) {
          let t = 0;
          for (const seg of timeline.children) {
            const tRaw = seg.getAttribute("t") ? +seg.getAttribute("t") : NaN;
            if (Number.isFinite(tRaw) && tRaw >= 0) t = tRaw; // 문자 t면 이후 $Time$이 전부 NaN 주소가 된다
            const d = +seg.getAttribute("d");
            if (!Number.isFinite(d) || d <= 0) continue; // d가 없거나 0·음수면 같은 세그먼트를 중복으로 받는다
            const rRaw = +seg.getAttribute("r");
            const r = rRaw > 0 ? Math.floor(rRaw) : rRaw === -1 ? -1 : 0; // -2 같은 잘못된 음수면 세그먼트가 통째로 빠진다 (-1은 기존대로 둠)
            for (let i = 0; i <= r && times.length < 20000; i++) {
              if (!Number.isFinite(t)) break; // 거대한 d를 더하면 t가 Infinity가 돼 $Time$ 주소가 깨진다
              times.push(t); t += d;
            }
          }
        } else {
          const segDurRaw = +tAttr("duration");
          const segDur = Number.isFinite(segDurRaw) && segDurRaw > 0 ? segDurRaw / timescale : 0; // 음수·Infinity duration이면 세그먼트가 비거나 루프가 끝나지 않는다
          const totalDur = parseDur(period.getAttribute("duration")) || dur; // MPD 전체 길이가 없으면 Period 길이로 세그먼트 수를 셈
          if (!Number.isFinite(segDurRaw) || segDurRaw <= 0 || !totalDur) return null; // duration 자체가 잘못됐으면 기존대로 제외
          // segDur가 0으로 언더플로하거나 Infinity로 넘치면 세그먼트가 통째로 빠졌다.
          // $Time$은 timescale 단위라 i*duration이 정확하고, 개수는 최소 1개·상한 20000으로 묶는다
          const count = Math.max(1, Math.min(Math.ceil(totalDur / segDur) || 1, 20000));
          for (let i = 0; i < count && Number.isFinite(i * segDurRaw); i++) times.push(i * segDurRaw); // 거대한 duration이면 $Time$이 Infinity가 되지 않게
        }
        times.forEach((t, i) => segs.push({
          u: abs(fill(media, startNumber + i, t), repBase),
          m: init ? abs(fill(init, startNumber, 0), repBase) : null,
          mr: null, k: null, v: null, n: i, r: null,
        }));
      } else if (list) {
        // mediaRange/range를 무시하면 범위 지정된 단일 파일을 세그먼트마다 전체로 중복 다운로드한다.
        // 서버가 Range를 무시해 200으로 전체를 줘도 fetchBuf가 범위를 잘라내므로 중복 적재는 없다
        const byteRange = (v) => {
          const m = (v || "").match(/^(\d+)-(\d+)$/);
          return m && Number.isSafeInteger(+m[1]) && Number.isSafeInteger(+m[2]) && +m[2] >= +m[1] ? [+m[1], +m[2]] : null; // 거대한 범위는 Infinity Range 헤더가 된다
        };
        const initEl = [...list.children].find((c) => c.tagName === "Initialization");
        const initSrc = initEl && initEl.getAttribute("sourceURL");
        const init = initSrc ? abs(initSrc, repBase) : null;
        const initRange = init ? byteRange(initEl.getAttribute("range")) : null;
        [...list.children].filter((c) => c.tagName === "SegmentURL" && c.getAttribute("media"))
          .forEach((seg, i) => segs.push({
            u: abs(seg.getAttribute("media"), repBase),
            m: init, mr: initRange, k: null, v: null, n: i,
            r: byteRange(seg.getAttribute("mediaRange")),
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
        // mimeType이 AdaptationSet이 아니라 Representation에만 있는 MPD도 많아 둘 다 봄 (없으면 오디오가 동영상으로 오인될 수 있음)
        const mime = (adapt.getAttribute("mimeType") || adapt.getAttribute("contentType") ||
          [...adapt.children].find((c) => c.tagName === "Representation")?.getAttribute("mimeType") || "").toLowerCase();
        const segs = buildSegs(adapt, baseOf(adapt, periodBase), period);
        if (!segs) continue;
        if (/audio/.test(mime) && !audio) audio = segs;
        else if (/video/.test(mime) && !video) video = segs;
        // 자막·썸네일 AdaptationSet이 먼저 나오면 동영상 자리를 차지해 진짜 동영상이 무시된다.
        // 종류를 모르는 경우만 기존대로 동영상으로 폴백
        else if (!video && !/text|image|ttml|subrip/.test(mime)) video = segs;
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

  const fmtSize = (n) => n >= 1073741824 ? (n / 1073741824).toFixed(2) + "GB" : (n / 1048576).toFixed(1) + "MB"; // 크면 GB
  let etaSmooth = 0; // 남은 시간 보정: 속도 출렁임에 숫자가 뛰지 않게 천천히 따라간다
  const fmtEta = (sec) => {
    etaSmooth = !etaSmooth ? sec : etaSmooth * .85 + sec * .15;
    const shown = etaSmooth > 60 ? Math.ceil(etaSmooth / 5) * 5 : Math.ceil(etaSmooth); // 1분 넘으면 5초 단위
    return "남은 " + Math.floor(shown / 3600) + ":" + String(Math.floor(shown / 60) % 60).padStart(2, "0") + ":" + String(shown % 60).padStart(2, "0");
  };
  const fmtSpeed = (mbps) => mbps < 1 ? Math.round(mbps * 1024) + "KB/s" : mbps.toFixed(1) + "MB/s"; // 느리면 KB/s가 변화가 잘 보인다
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
      doneBytes = parts.reduce((sum, part) => sum + (part ? part.size : 0), 0),
      bytes = doneBytes, shown = 0;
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
      const estTotal = done >= 1 ? (doneBytes / done) * tasks.length : 0; // 받은 양 기준 퍼센트 (조각 개수면 뚝뚝 뜀)
      const etaSec = estTotal && speed > 0 ? Math.ceil(Math.max(0, estTotal - bytes) / 1048576 / speed) : 0;
      const eta = etaSec
        ? " · " + fmtEta(etaSec)
        : "";
      const est = estTotal ? " / 약 " + fmtSize(estTotal) : "";
      setStatus(
        `${fmtSize(bytes)}${est} · ${fmtSpeed(speed)}${eta}`,
        estTotal ? Math.min(done >= tasks.length ? 1 : .99, bytes / estTotal) : done / tasks.length
      );
    };
    const ramp = setInterval(() => {
      if (performance.now() - lastErr > 8000 && limit < 8) { limit++; prog(); }
    }, 4000);
    try {
      await Promise.all(Array.from({ length: 8 }, async () => { // 동시 상한 8과 맞춤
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
            // IV가 16진수가 아니면 parseInt가 NaN이 돼 Uint8Array에 0으로 들어가 조용히 틀린 IV로 복호화를 시도한다.
            // 그런 IV는 없는 것으로 보고 표준대로 미디어 시퀀스 번호를 IV로 쓴다
            ((seg.v && /^[0-9a-f]+$/i.test(seg.v.replace(/^0x/i, "")) ? seg.v.replace(/^0x/i, "") : seg.n.toString(16)))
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
          doneBytes += parts[idx].size;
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
    // 오디오(aac·mp3·m4a)·자막(webvtt 포함) 세그먼트를 .ts로 저장하면 플레이어가 못 여는 파일이 된다
    const extM = first.u.split(/[?#]/)[0].match(/\.(webvtt|vtt|aac|mp3|m4a)$/i); // 쿼리 값의 .aac 등을 확장자로 오인하지 않게 경로만 봄
    const ext = extM ? "." + (extM[1].toLowerCase() === "webvtt" ? "vtt" : extM[1].toLowerCase())
      : "." + (first.m || /\.(m4s|mp4)$/i.test(first.u.split(/[?#]/)[0]) ? "mp4" : "ts"); // 쿼리 값의 .mp4를 확장자로 오인하면 ts가 mp4로 저장됨
    saveBlob(parts, ext, suffix);
  }

  async function downloadFile(candItem, ctrl, suffix = "") {
    let bytes = 0, shown = 0, total = 0;
    const samples = [];
    const buf = await fetchBuf(candItem.u, ctrl, null, (d, t) => {
      bytes += d; if (t) total = t;
      const now = performance.now();
      if (now - shown < 150) return;
      shown = now;
      samples.push([now, bytes]);
      while (samples.length > 2 && now - samples[0][0] > 3000) samples.shift();
      const [tOld, bOld] = samples[0];
      const speed = now > tOld ? (bytes - bOld) / 1048576 / ((now - tOld) / 1000) : 0;
      const eta = total && speed > 0 ? " · " + fmtEta(Math.ceil(Math.max(0, total - bytes) / 1048576 / speed)) : "";
      setStatus(`${fmtSize(bytes)}${total ? " / " + fmtSize(total) : ""} · ${fmtSpeed(speed)}${eta}`, total ? bytes / total : null);
    });
    const head = new TextDecoder().decode(buf.slice(0, 64)).trimStart().toLowerCase();
    if (/^(<!doctype|<html|<\?xml|[{[])/.test(head)) fail("html"); // HTML·XML·JSON 오류 본문을 영상 파일로 저장하고 완료로 표시하지 않게 (probe와 같은 기준)
    saveBlob([buf], "." + fileExt(candItem.u), suffix);
  }

  primaryBtn.onclick = async (e) => {
    if (panel._r || panel._choosing || !list.length) return; // 선택 행이 떠 있는 동안 다시 누르면 행이 쌓이고 다운로드가 겹침
    const already = [...selected].filter((i) => doneHist.has(histKey(list[i].u)));
    if (already.length) {
      panel._choosing = true;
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
      panel._choosing = false;
      if (choice === "cancel" || panel._r) return;
      if (choice === "new") already.forEach((i) => selected.delete(i));
      if (!selected.size && !selectedImgs.size) return;
    }
    miniThumbs.replaceChildren();
    const thumbUrls = [...(thumbSrc ? [thumbSrc] : []), ...selectedImgs];
    thumbUrls.slice(0, 8).forEach((u) => {
      const im = el("img", "width:48px;height:27px;object-fit:cover;border-radius:6px;flex:none;box-sizing:border-box");
      im.alt = ""; im.onerror = () => im.remove(); im.src = u;
      miniThumbs.append(im);
    });
    const keyboardStart = !e.detail && root.activeElement === primaryBtn; // 키보드로 시작하면 비활성화로 포커스가 사라짐
    queuedImgs.clear(); selectedImgs.forEach((u) => queuedImgs.add(u));
    vidQueue.length = 0; vidQueued.clear();
    [...selected].sort((a, b) => a - b).forEach((i) => { vidQueued.add(i); vidQueue.push(i); });
    addImgBtn.hidden = !(imgShown || list.length > 1); if (!addImgBtn.hidden) syncAddImgBtn();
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
    // 영상·이미지 선택과 추출은 다운로드 중에도 가능 (+로 추가)
    controller = new AbortController();
    savedBytes = 0;
    const wasPlaying = videoEl && !videoEl.paused && !videoEl.ended;
    // 다운로드 중엔 페이지의 모든 영상을 일시정지해 회선을 아낀다 (주소를 떼면 받아둔 버퍼까지 버려져 유지)
    doc.querySelectorAll("video").forEach((v) => { try { v.pause(); v.preload = "none"; } catch {} });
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
      const items = [];
      if (!vidQueue.length && !selectedImgs.size) throw new Error("no"); // 선택이 비면 완료로 끝내지 않음
      const results = [];
      for (let n = 0; vidQueue.length; n++) { // 1개씩 순서대로, 다운로드 중 +로 추가하면 뒤에 이어 받음
        const item = list[vidQueue.shift()];
        items.push(item);
        vidLabel = vidQueued.size > 1 ? `영상 ${n + 1}/${vidQueued.size}` : "";
        etaSmooth = 0; // 새 영상마다 보정 초기화
        const tag = vidQueued.size > 1 ? "_" + (n + 1) : "";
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
      vidLabel = "";
      if (queuedImgs.size && !controller.signal.aborted) { // 영상 끝나면 추가한 이미지 이어서 저장
        setStatus(`이미지 ${queuedImgs.size}개 저장 중…`, null, true);
        await saveImgs([...queuedImgs]);
      }
      const failedIdx = results.map((r, n) => r.status === "rejected" ? n : -1).filter((n) => n >= 0);
      items.forEach((item, n) => { // 다운로드 불가능한 파일은 표시하지 않음
        const row = rows[list.indexOf(item)];
        if (row) row.style.display = failedIdx.includes(n) ? "none" : "grid";
      });
      if (items.length && failedIdx.length === items.length) throw results[failedIdx[0]].reason;
      try {
        // 다시 받은 항목은 최신으로 옮겨 500개 제한에서 먼저 지워지지 않게
        items.forEach((item, n) => { // 부분 실패 시 실패한 항목까지 "받음"으로 기록하지 않음
          if (!results[n] || results[n].status !== "fulfilled") return;
          const k = histKey(item.u); doneHist.delete(k); doneHist.add(k);
        });
        localStorage.setItem("_dl_done", JSON.stringify([...doneHist].slice(-500)));
      } catch {}
      setStatus("완료 · " + fmtSize(savedBytes), 1, true);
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
      setStatus(msg === "stop" && savedBytes ? "완료 · " + fmtSize(savedBytes) : msg === "stop" ? "취소했어요"
        : "실패: " + (ERRMSG[msg]
          || (/^\d{3}$/.test(msg) ? `서버가 요청을 처리하지 못했어요 (${msg})`
            : `알 수 없는 오류예요${safeMsg ? ` (${safeMsg})` : ""}`)), null, true); // 원문은 주소 제거·길이 제한 후 괄호로만 남김
    } finally {
      panel._cleanup?.();
      if (wasPlaying && videoEl) videoEl.play().catch(() => {});
      addImgBtn.hidden = true;
      panel._r = false;
      if (barAnim) { barAnim.pause(); barAnim = null; } // 취소·실패 시 진행 바를 진행 중이던 위치에 그대로 멈춤
      controller = null;
      primaryBtn.disabled = !selected.size && !selectedImgs.size; // 이미지만 선택한 경우도 다시 누를 수 있게
      primaryBtn.style.opacity = selected.size || selectedImgs.size ? "1" : ".45";
      primaryBtn.textContent = selected.size > 1 ? `다운로드 (${selected.size}개 동시)` :
        !selected.size && selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` : "다운로드";
      // 숨겨지는 버튼에 포커스가 있으면 닫기 버튼으로 옮겨 포커스를 잃지 않게 (숨긴 뒤엔 activeElement가 초기화됨)
      const focusLost = miniFocused || root.activeElement === pauseBtn || root.activeElement === cancelBtn;
      miniFocused = false;
      cancelBtn.hidden = true;
      pauseBtn.hidden = true;
      subRow.style.display = "none";
      closeBtn.style.display = "";
      if (focusLost) closeBtn.focus();

      selRow.disabled = false; selRow.style.opacity = "";
    }
  };
  if (list.length === 1 && !doneHist.has(histKey(list[0].u))) {
    primaryBtn.click(); // 다중 선택과 같은 로직으로 바로 시작 (중복 검증 제거)
  }
})();
