// downloader.js — 외부 JS 로더 북마크릿이 불러오는 본체 (v7)
// UI는 Apple HIG 원칙 적용: 유리 재질 패널, 위계 있는 타이포, 44pt 터치 타깃,
// 주요 행동 하나만 강조, 정직한 진행률, 라이트/다크 자동 대응.
(async () => {
  const doc = document;
  const VER = "0.3.7";
  const old = doc.getElementById("_v");
  if (old) {
    if (old._r) return;
    old.remove();
  }
  const abs = (u, base) => new URL(u, base || location.href).href;
  const fail = (m) => { throw Error(m); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    const isAd = /ad[sx]?[._/-]|preview|trailer|sample|thumb|teaser|promo/.test(low);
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
    // 패널 먼저 띄우고 탐색 표시, 재생 시작/늦은 플레이어 자동 감지 (최대 8초)
    const searching = doc.createElement("div");
    searching.id = "_v";
    searching.style.cssText =
      "position:fixed!important;top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);" +
      "z-index:2147483647;background:rgba(28,28,30,.88);color:#f5f5f7;border-radius:16px;" +
      "padding:14px 18px;font:15px system-ui,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.28)";
    searching.textContent = "동영상 탐색 중… 재생을 시작해 보세요";
    doc.documentElement.append(searching);
    const deadline = Date.now() + 8000;
    while (!cand.size && Date.now() < deadline) {
      await sleep(500);
      collect();
    }
    searching.remove();
  }
  const allCands = [...cand.values()].sort((a, b) => b.score - a.score);
  const nonAd = allCands.filter((c) => !c.ad);
  const list = (nonAd.length ? nonAd : allCands).slice(0, 9); // 광고 후보 숨김 (전부 광고면 유지)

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
  const C = dark
    ? { text: "#f5f5f7", sub: "#98989f", bg: "rgba(28,28,30,.88)", border: "rgba(255,255,255,.14)",
        row: "rgba(120,120,128,.20)", accent: "#0a84ff", accentBg: "rgba(10,132,255,.22)",
        danger: "#ff453a", dangerBg: "rgba(255,69,58,.16)", track: "rgba(120,120,128,.35)" }
    : { text: "#1c1c1e", sub: "#6e6e73", bg: "rgba(250,250,252,.88)", border: "rgba(60,60,67,.18)",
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
  panel.style.cssText =
    "position:fixed!important;top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);" +
    "width:min(560px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow-y:auto;overscroll-behavior:contain;" +
    "margin:0;padding:0;z-index:2147483647;box-sizing:border-box;contain:layout style paint";
  const root = panel.attachShadow({ mode: "open" });
  const card = el("div",
    "box-sizing:border-box;font:15px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;" +
    `color:${C.text};background:${C.bg};-webkit-backdrop-filter:blur(20px) saturate(1.6);backdrop-filter:blur(20px) saturate(1.6);` +
    `border:.5px solid ${C.border};border-radius:20px;box-shadow:0 12px 40px rgba(0,0,0,.28);padding:16px`);
  root.append(card);

  const head = el("div", "display:flex;gap:12px;align-items:flex-start;box-sizing:border-box");
  const titleBox = el("div", "flex:1;min-width:0;box-sizing:border-box");
  const ttl = el("div",
    "font-size:17px;font-weight:600;letter-spacing:-.2px;white-space:normal;overflow-wrap:anywhere;word-break:keep-all;box-sizing:border-box",
    title);
  const sub = el("div", `font-size:13px;color:${C.sub};margin-top:2px;box-sizing:border-box`,
    list.length ? `후보 ${list.length}개 · ${VER}` : `동영상을 찾지 못했어요 · ${VER}`);
   titleBox.append(ttl, sub);
  const closeBtn = el("button",
    `width:32px;height:32px;border-radius:50%;border:0;cursor:pointer;background:rgba(120,120,128,.16);color:${C.sub};font-size:15px;flex:none;margin-left:auto;box-sizing:border-box;padding:0`,
    "✕");
  closeBtn.setAttribute("aria-label", "닫기");
  head.append(titleBox, closeBtn);
  card.append(head);

  const listEl = el("div",
    "margin:14px 0 4px;display:flex;flex-direction:column;gap:10px;max-height:38vh;overflow:auto;box-sizing:border-box");
  listEl.setAttribute("role", "radiogroup");
  listEl.setAttribute("aria-label", "다운로드 후보");
  card.append(listEl);


  // 받은 기록 (이 사이트 브라우저 저장소)
  const histKey = (u) => { try { const x = new URL(u); return x.host + x.pathname; } catch { return u; } };
  const loadHist = () => { try { return new Set(JSON.parse(localStorage.getItem("_dl_done") || "[]")); } catch { return new Set(); } };
  const doneHist = loadHist();
  const selected = new Set(list.length ? [0] : []);
  const rowCss = (on) =>
    "display:flex;align-items:center;gap:10px;text-align:left;min-height:44px;padding:8px 12px;border-radius:12px;" +
    `border:0;cursor:pointer;width:100%;box-sizing:border-box;font:inherit;color:${C.text};` +
    `background:${on ? C.accentBg : C.row};box-shadow:${on ? `inset 0 0 0 1.5px ${C.accent}` : "none"}`;
  const rows = list.map((c, idx) => {
    const b = el("button", rowCss(idx === 0));
    b.setAttribute("role", "checkbox");
    b.setAttribute("aria-checked", idx === 0 ? "true" : "false");
    let host = "";
    try { host = new URL(c.u).host; } catch {}
    const check = el("span",
      `width:20px;flex:none;text-align:center;color:${C.accent};font-weight:700;visibility:${idx === 0 ? "visible" : "hidden"};box-sizing:border-box`,
      "✓");
    const meta = el("span", "flex:1;min-width:0;box-sizing:border-box");
    const resM = c.u.match(/(\d{3,4})x(\d{3,4})/) || c.u.match(/(2160|1440|1080|720|480|360|240)p?\b/i);
    const resHint = resM
      ? (resM[2] ? `${resM[1]}×${resM[2]}` : `${resM[1]}p`)
      : (idx === 0 && videoEl && videoEl.videoHeight ? `${videoEl.videoHeight}p` : "");
    meta.append(
      el("b", "display:block;font-size:15px;font-weight:600;box-sizing:border-box",
        `후보 ${idx + 1} · ${c.type}${resHint ? " · " + resHint : ""}${doneHist.has(histKey(c.u)) ? " · 받음" : ""}`),
      el("small",
        `display:block;font-size:12px;color:${C.sub};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box`,
        host)
    );
    const thumbSrc =
      (videoEl && videoEl.poster) ||
      (doc.querySelector('meta[property="og:image"]') || {}).content || "";
    if (thumbSrc) {
      const thumb = el("img",
        "width:64px;height:36px;object-fit:cover;border-radius:8px;flex:none;box-sizing:border-box;background:rgba(120,120,128,.25)");
      thumb.src = thumbSrc;
      thumb.alt = "";
      thumb.onerror = () => thumb.remove();
      b.append(check, thumb, meta);
    } else {
      b.append(check, meta);
    }
    b.onclick = () => {
      if (selected.has(idx)) selected.delete(idx); else selected.add(idx);
      const on = selected.has(idx);
      b.setAttribute("aria-checked", on ? "true" : "false");
      b.style.cssText = rowCss(on);
      b.firstChild.style.visibility = on ? "visible" : "hidden";
      primaryBtn.textContent = selected.size > 1 ? `다운로드 (${selected.size}개 동시)` : "다운로드";
      primaryBtn.disabled = !selected.size;
      primaryBtn.style.opacity = selected.size ? "1" : ".45";
    };
    listEl.append(b);
    return b;
  });

  const progEl = el("div", "margin-top:14px;box-sizing:border-box");
  progEl.hidden = true;
  const barTrack = el("div", `height:6px;border-radius:3px;background:${C.track};overflow:hidden;box-sizing:border-box`);
  const barEl = el("i", `display:block;height:100%;width:0;background:${C.accent};border-radius:3px;box-sizing:border-box`);
  barTrack.append(barEl);
  const statusEl = el("div",
    `font-size:13px;color:${C.sub};margin-top:8px;font-variant-numeric:tabular-nums;box-sizing:border-box`);
  statusEl.setAttribute("aria-live", "polite");
  progEl.append(barTrack, statusEl);
  card.append(progEl);

  const actions = el("div", "display:flex;gap:14px;margin-top:16px;box-sizing:border-box");
  const primaryBtn = el("button",
    `flex:1;width:100%;min-width:0;min-height:48px;border-radius:14px;border:0;cursor:pointer;background:${C.accent};color:#fff;font:inherit;font-size:16px;font-weight:600;box-sizing:border-box;padding:0`,
    "다운로드");
  const cancelBtn = el("button",
    `min-height:48px;padding:0 20px;border-radius:14px;border:0;cursor:pointer;background:${C.dangerBg};color:${C.danger};font:inherit;font-weight:600;box-sizing:border-box`,
    "취소");
  cancelBtn.hidden = true;
  const pauseBtn = el("button",
    `min-height:48px;padding:0 20px;border-radius:14px;border:0;cursor:pointer;background:${C.row};color:${C.text};font:inherit;font-weight:600;box-sizing:border-box`,
    "일시정지");
  pauseBtn.hidden = true;
  actions.append(primaryBtn, pauseBtn, cancelBtn);
  card.append(actions);

  if (!list.length) {
    listEl.append(el("div", `font-size:15px;color:${C.sub};padding:12px 2px;box-sizing:border-box`,
      "재생을 시작한 뒤 다시 눌러보세요."));
    primaryBtn.disabled = true;
    primaryBtn.style.opacity = ".45";
  }

  // 다운로드 중엔 잠시 뒤 작은 알약으로 접혀 영상을 가리지 않는다. 누르면 다시 펼침.
  const mini = el("button",
    `display:none;width:100%;min-height:40px;border:0;border-radius:12px;cursor:pointer;background:transparent;color:${C.text};font:inherit;font-size:13px;font-variant-numeric:tabular-nums;box-sizing:border-box;padding:0`,
    "받는 중…");
  card.append(mini);
  let idleTimer = null;
  const expand = () => {
    mini.style.display = "none";
    [head, listEl, progEl, actions].forEach((e) => (e.style.display = ""));
    card.style.padding = "16px";
    panel.style.width = "min(560px,calc(100vw - 24px))";
    panel.style.opacity = "1";
  };
  const collapse = () => {
    if (!panel._r) return;
    [head, listEl, progEl, actions].forEach((e) => (e.style.display = "none"));
    mini.style.display = "block";
    card.style.padding = "4px 12px";
    panel.style.width = "min(560px,calc(100vw - 24px))";
    panel.style.maxWidth = "calc(100vw - 24px)";
    panel.style.opacity = ".92";
  };
  const armIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(collapse, 3000);
  };
  mini.onclick = () => { expand(); armIdle(); };
  panel.addEventListener("pointerdown", () => { if (panel._r) armIdle(); });
  doc.documentElement.append(panel);
  addEventListener("scroll", (e) => {
    if (!panel.isConnected) return;
    if (e.composedPath && e.composedPath().includes(panel)) return; // 패널 내부 스크롤 제외
    if (panel._r) collapse();
    else panel.remove();
  }, { passive: true, capture: true });

  const setStatus = (txt, frac) => {
    progEl.hidden = false;
    statusEl.textContent = txt;
    mini.textContent = "⬇ " + txt;
    if (frac != null) barEl.style.width = Math.min(100, Math.max(0, frac * 100)) + "%";
  };
  let controller = null;
  closeBtn.onclick = () => {
    if (controller) controller.abort();
    panel.remove();
  };
  cancelBtn.onclick = () => controller && controller.abort();
  pauseBtn.onclick = () => {
    panel._paused = !panel._paused;
    activeWorkers.forEach((w) => w.postMessage({ type: "pause", value: panel._paused }));
    pauseBtn.textContent = panel._paused ? "재개" : "일시정지";
    if (panel._paused) setStatus("일시정지됨", null);
  };

  // ================= 다운로드 =================
  // 12초간 데이터가 안 오면 끊고 재시도 (전체 시간 제한 아님)
  async function fetchRetry(url, ctrl, handler, attempt = 0, range) {
    const inner = new AbortController();
    let stall;
    const arm = () => {
      clearTimeout(stall);
      stall = setTimeout(() => inner.abort(), 12000);
    };
    arm();
    try {
      const res = await fetch(url, {
        credentials: "include",
        priority: "high",
        signal: AbortSignal.any([ctrl.signal, inner.signal]),
        headers: range ? { Range: "bytes=" + range.join("-") } : undefined,
      });
      arm();
      if (!res.ok) {
        clearTimeout(stall);
        if ([403, 404, 429, 500, 502, 503, 504].includes(res.status) && attempt < 3) {
          const ra = +res.headers.get("retry-after");
          await sleep(ra > 0 ? Math.min(ra, 30) * 1000 : 500 * (attempt + 1) + Math.random() * 500);
          return fetchRetry(url, ctrl, handler, attempt + 1, range);
        }
        fail(res.status);
      }
      const out = await handler(res, arm);
      clearTimeout(stall);
      return out;
    } catch (err) {
      clearTimeout(stall);
      if (ctrl.signal.aborted) fail("stop");
      if ((inner.signal.aborted || err.name === "TypeError") && attempt < 3) {
        await sleep(700 * (attempt + 1));
        return fetchRetry(url, ctrl, handler, attempt + 1, range);
      }
      fail(inner.signal.aborted ? "time" : err.name === "TypeError" ? "CORS" : err.message);
    }
  }
  const fetchBufOnce = (url, ctrl, range, onBytes) =>
    fetchRetry(url, ctrl, async (res, arm) => {
      if (!res.body) {
        const buf = await res.arrayBuffer();
        onBytes && onBytes(buf.byteLength);
        return range && res.status === 200 ? buf.slice(range[0], range[1] + 1) : buf;
      }
      const reader = res.body.getReader();
      const chunks = [];
      let len = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          arm();
          chunks.push(value);
          len += value.byteLength;
          onBytes && onBytes(value.byteLength);
        }
      } catch (err) {
        onBytes && onBytes(-len);
        throw err;
      }
      const out = new Uint8Array(len);
      let off = 0;
      for (const ch of chunks) { out.set(ch, off); off += ch.byteLength; }
      return range && res.status === 200 ? out.buffer.slice(range[0], range[1] + 1) : out.buffer;
    }, 0, range);
  const fetchBuf = async (url, ctrl, range, onBytes) => {
    try {
      return await fetchBufOnce(url, ctrl, range, onBytes);
    } catch (err) {
      if (err.message !== "404" && err.message !== "403") throw err;
      const variants = [];
      try {
        const u = new URL(url);
        if (u.search) { const v = new URL(url); v.search = ""; variants.push(v.href); }
        const decoded = decodeURIComponent(url);
        if (decoded !== url) variants.push(decoded);
      } catch {}
      for (const v of variants) {
        try { return await fetchBufOnce(v, ctrl, range, onBytes); } catch {}
      }
      throw err;
    }
  };
  const attr = (line, name) => {
    const m = RegExp(name + '="([^"]+)"|' + name + "=([^,]+)").exec(line);
    return m ? m[1] || m[2] : null;
  };
  const parseRange = (v, prevEnd) => {
    const [len, off] = v.split("@").map(Number);
    const start = off || prevEnd || 0;
    return [start, start + len - 1];
  };

  async function parsePlaylist(url, ctrl) {
    // 플레이리스트 URL의 토큰 쿼리를 세그먼트에도 전파 (없으면 404 나는 서버 대응)
    const plQuery = (() => { try { return new URL(url).search; } catch { return ""; } })();
    const absQ = (u) => {
      const out = abs(u, url);
      return plQuery && !out.includes("?") ? out + plQuery : out;
    };
    const text = await fetchRetry(url, ctrl, (res) => res.text());
    if (!text.includes("EXTM3U")) fail("bad");
    const lines = text.split(/\s*\n\s*/).filter(Boolean);
    const is = (line, tag) => line.startsWith("#EXT-X-" + tag);
    if (text.includes("#EXT-X-STREAM-INF")) {
      let audioUrl = null, subUrl = null;
      for (const line of lines) {
        if (is(line, "MEDIA:") && attr(line, "TYPE") === "AUDIO" && attr(line, "URI"))
          audioUrl = absQ(attr(line, "URI"));
        if (is(line, "MEDIA:") && attr(line, "TYPE") === "SUBTITLES" && attr(line, "URI") && !subUrl)
          subUrl = absQ(attr(line, "URI"));
      }
      let best = null, bestBw = -1;
      lines.forEach((line, idx) => {
        if (!is(line, "STREAM-INF")) return;
        const bw = +attr(line, "BANDWIDTH") || 0;
        const next = lines[idx + 1];
        if (next && !next.startsWith("#") && bw > bestBw) {
          bestBw = bw;
          best = absQ(next);
        }
      });
      if (!best) fail("no");
      const v = await parsePlaylist(best, ctrl);
      if (audioUrl && !v.audio) {
        try { v.audio = (await parsePlaylist(audioUrl, ctrl)).segs; } catch {}
      }
      if (subUrl && !v.subs) {
        try { v.subs = (await parsePlaylist(subUrl, ctrl)).segs; } catch {}
      }
      return v;
    }
    let keyUrl = null, keyIv = null, mapUrl = null, mapRange = null, seq = 0;
    let segRange = null, prevEnd = 0;
    const segs = [];
    for (const line of lines) {
      if (!line.startsWith("#")) {
        segs.push({ u: absQ(line), k: keyUrl, v: keyIv, n: seq + segs.length, m: mapUrl, mr: mapRange, r: segRange });
        if (segRange) prevEnd = segRange[1] + 1;
        segRange = null;
      } else if (is(line, "MEDIA-SEQUENCE:")) seq = +line.split(":")[1] || 0;
      else if (line.startsWith("#EXT-X-BYTERANGE:")) segRange = parseRange(line.split(":")[1], prevEnd);
      else if (is(line, "MAP:")) {
        mapUrl = absQ(attr(line, "URI"));
        const br = attr(line, "BYTERANGE");
        mapRange = br ? parseRange(br, 0) : null;
      } else if (is(line, "KEY:")) {
        const method = attr(line, "METHOD");
        if (method === "NONE") { keyUrl = keyIv = null; }
        else if (method === "AES-128") { keyUrl = absQ(attr(line, "URI")); keyIv = attr(line, "IV"); }
        else fail(method);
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
            for (let i = 0; i <= r; i++) { times.push(t); t += d; }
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
  const saveBlob = (parts, ext, suffix = "") => {
    savedBytes += parts.reduce((sum, part) => sum + (part.size ?? part.byteLength ?? 0), 0);
    const a = doc.createElement("a");
    a.href = URL.createObjectURL(new Blob(parts));
    a.download = location.hostname.replace(/^www\./, "") + "_" +
      (title.replace(/[\\/:*?"<>|]/g, "").trim() || "video") + suffix + ext;
    doc.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };

  // ================= 워커 다운로드 (백그라운드 탭에서도 계속) =================
  const activeWorkers = new Set();
  function segWorkerMain() {
    let paused = false, aborted = false;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    onmessage = async (e) => {
      const msg = e.data;
      if (msg.type === "pause") { paused = msg.value; return; }
      if (msg.type === "abort") { aborted = true; return; }
      if (msg.type !== "start") return;
      const tasks = msg.tasks;
      const keyCache = {};
      let next = 0, done = 0, bytes = 0, limit = 6, active = 0, lastErr = 0;
      const fetchBuf = async (url, range, onBytes, attempt = 0) => {
        const inner = new AbortController();
        let stall;
        const arm = () => { clearTimeout(stall); stall = setTimeout(() => inner.abort(), 12000); };
        arm();
        try {
          const res = await fetch(url, {
            signal: inner.signal,
            headers: range ? { Range: "bytes=" + range.join("-") } : undefined,
          });
          arm();
          if (!res.ok) {
            clearTimeout(stall);
            if ([403, 404, 429, 500, 502, 503, 504].includes(res.status) && attempt < 3) {
              const ra = +res.headers.get("retry-after");
              await sleep(ra > 0 ? Math.min(ra, 30) * 1000 : 500 * (attempt + 1));
              return fetchBuf(url, range, onBytes, attempt + 1);
            }
            throw Error(res.status);
          }
          const reader = res.body.getReader();
          const chunks = [];
          let len = 0;
          try {
            for (;;) {
              const { done: fin, value } = await reader.read();
              if (fin) break;
              arm();
              chunks.push(value);
              len += value.byteLength;
              onBytes && onBytes(value.byteLength);
            }
          } catch (err) {
            onBytes && onBytes(-len);
            throw err;
          }
          clearTimeout(stall);
          const out = new Uint8Array(len);
          let off = 0;
          for (const ch of chunks) { out.set(ch, off); off += ch.byteLength; }
          return range && res.status === 200 ? out.buffer.slice(range[0], range[1] + 1) : out.buffer;
        } catch (err) {
          clearTimeout(stall);
          if (aborted) throw Error("stop");
          if ((inner.signal.aborted || err.name === "TypeError") && attempt < 3) {
            await sleep(700 * (attempt + 1));
            return fetchBuf(url, range, onBytes, attempt + 1);
          }
          throw err;
        }
      };
      const ramp = setInterval(() => {
        if (performance.now() - lastErr > 4000 && limit < 16) limit += 2;
      }, 2000);
      try {
        await Promise.all(Array.from({ length: 16 }, async () => {
          for (;;) {
            if (aborted) throw Error("stop");
            if (next >= tasks.length) return;
            if (paused || active >= limit) { await sleep(200); continue; }
            const idx = next++;
            const seg = tasks[idx];
            active++;
            try {
              for (let attempt = 0; ; attempt++) {
                try {
                  let buf = await fetchBuf(seg.u, seg.r, (d) => {
                    bytes += d;
                    postMessage({ type: "prog", done, total: tasks.length, bytes, limit });
                  });
                  if (!buf.byteLength) throw Error("empty");
                  const head4 = new TextDecoder().decode(buf.slice(0, 4)).toLowerCase();
                  if (head4.startsWith("<!do") || head4.startsWith("<htm")) throw Error("html");
                  if (seg.k) {
                    const iv = new Uint8Array(16);
                    (seg.v ? seg.v.replace(/^0x/i, "") : seg.n.toString(16))
                      .padStart(32, "0").slice(-32).match(/../g)
                      .forEach((h, i) => (iv[i] = parseInt(h, 16)));
                    buf = await crypto.subtle.decrypt(
                      { name: "AES-CBC", iv },
                      await (keyCache[seg.k] ||= fetchBuf(seg.k).then((k) =>
                        crypto.subtle.importKey("raw", k, { name: "AES-CBC" }, false, ["decrypt"]))
                        .catch((err) => { delete keyCache[seg.k]; throw err; })),
                      buf
                    );
                  }
                  postMessage({ type: "part", idx, buf }, [buf]);
                  break;
                } catch (err) {
                  if ((err.message === "404" || err.message === "403") && seg.u.includes("?"))
                    seg.u = seg.u.split("?")[0];
                  if (aborted || attempt >= 8) throw err;
                  lastErr = performance.now();
                  limit = Math.max(3, Math.floor(limit / 2));
                  await sleep(Math.min(15000, 1000 * 2 ** attempt) + Math.random() * 500);
                }
              }
            } finally {
              active--;
            }
            done++;
            postMessage({ type: "prog", done, total: tasks.length, bytes, limit });
          }
        }));
        postMessage({ type: "done" });
      } catch (err) {
        postMessage({ type: "error", message: err.message });
      } finally {
        clearInterval(ramp);
      }
    };
  }
  async function downloadViaWorker(tasks, ctrl) {
    const src = "(" + segWorkerMain.toString() + ")()";
    let worker;
    try {
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    } catch { fail("worker"); }
    activeWorkers.add(worker);
    const parts = [];
    let shown = 0;
    const samples = [];
    try {
      await new Promise((resolve, reject) => {
        const onAbort = () => { worker.postMessage({ type: "abort" }); reject(Error("stop")); };
        ctrl.signal.addEventListener("abort", onAbort, { once: true });
        worker.onerror = (e) => reject(Error("worker"));
        worker.onmessage = (e) => {
          const msg = e.data;
          if (msg.type === "part") parts[msg.idx] = msg.buf;
          else if (msg.type === "prog") {
            const now = performance.now();
            if (now - shown < 150 && msg.done < msg.total) return;
            shown = now;
            samples.push([now, msg.bytes]);
            while (samples.length > 2 && now - samples[0][0] > 3000) samples.shift();
            const [tOld, bOld] = samples[0];
            const speed = now > tOld ? (msg.bytes - bOld) / 1048576 / ((now - tOld) / 1000) : 0;
            const eta = msg.done > 2 && speed > 0
              ? " · 남은 약 " + Math.ceil(((msg.bytes / msg.done) * (msg.total - msg.done)) / 1048576 / speed / 60) + "분"
              : "";
            const est = msg.done > 2
              ? " / 약 " + ((msg.bytes / msg.done) * msg.total / 1048576).toFixed(0) + "MB"
              : "";
            setStatus(
              `${msg.done}/${msg.total} · ${(msg.bytes / 1048576).toFixed(1)}MB${est} · ${speed.toFixed(1)}MB/s · 동시${msg.limit}${eta}`,
              msg.done / msg.total
            );
          } else if (msg.type === "done") resolve();
          else if (msg.type === "error") reject(Error(msg.message));
        };
        worker.postMessage({ type: "start", tasks });
        if (panel._paused) worker.postMessage({ type: "pause", value: true });
      });
    } finally {
      activeWorkers.delete(worker);
      worker.terminate();
    }
    return parts;
  }

  async function downloadHls(segs, ctrl, suffix = "") {
    const tasks = [], parts = [], keyCache = {};
    let lastMap = null;
    for (const seg of segs) {
      const mapKey = seg.m + seg.mr;
      if (seg.m && mapKey !== lastMap) { tasks.push({ u: seg.m, r: seg.mr }); lastMap = mapKey; }
      tasks.push(seg);
    }
    // 워커가 되면 백그라운드 탭에서도 계속 받는다. 막히면 메인 스레드로 폴백.
    try {
      const wparts = await downloadViaWorker(tasks, ctrl);
      const firstW = segs[0];
      const extW = /\.vtt/i.test(firstW.u) ? ".vtt"
        : "." + (firstW.m || /\.(m4s|mp4)/i.test(firstW.u) ? "mp4" : "ts");
      saveBlob(wparts, extW, suffix);
      return;
    } catch (err) {
      if (ctrl.signal.aborted || err.message === "stop") fail("stop");
      if (!["worker", "403", "404", "CORS"].includes(err.message)) throw err;
      // 워커 생성 실패/Referer·쿠키 차이로 거부되면 메인 스레드 경로로 폴백
    }
    let next = 0, done = 0, bytes = 0, shown = 0;
    let limit = 6, active = 0, lastErr = 0;
    const samples = [];
    const prog = () => {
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
      if (performance.now() - lastErr > 4000 && limit < 16) { limit += 2; prog(); }
    }, 2000);
    try {
      await Promise.all(Array.from({ length: 16 }, async () => {
        for (;;) {
          if (ctrl.signal.aborted) fail("stop");
          if (next >= tasks.length) return;
          if (panel._paused || active >= limit) { await sleep(200); continue; }
          const idx = next++;
          const seg = tasks[idx];
          active++;
          try {
            for (let attempt = 0; ; attempt++) {
              try {
                let buf = await fetchBuf(seg.u, ctrl, seg.r, (d) => { bytes += d; prog(); });
                if (!buf.byteLength) fail("empty");
                const head4 = new TextDecoder().decode(buf.slice(0, 4)).toLowerCase();
                if (head4.startsWith("<!do") || head4.startsWith("<htm")) fail("html");
                if (seg.k) {
                  const iv = new Uint8Array(16);
                  (seg.v ? seg.v.replace(/^0x/i, "") : seg.n.toString(16))
                    .padStart(32, "0").slice(-32).match(/../g)
                    .forEach((h, i) => (iv[i] = parseInt(h, 16)));
                  buf = await crypto.subtle.decrypt(
                    { name: "AES-CBC", iv },
                    await (keyCache[seg.k] ||= fetchBuf(seg.k, ctrl).then((k) =>
                      crypto.subtle.importKey("raw", k, { name: "AES-CBC" }, false, ["decrypt"]))
                      .catch((e) => { delete keyCache[seg.k]; throw e; })),
                    buf
                  );
                }
                parts[idx] = new Blob([buf]);
                break;
              } catch (err) {
                if (ctrl.signal.aborted || attempt >= 8) throw err;
                lastErr = performance.now();
                limit = Math.max(3, Math.floor(limit / 2));
                await sleep(Math.min(15000, 1000 * 2 ** attempt) + Math.random() * 500);
              }
            }
          } finally {
            active--;
          }
          done++;
          prog();
        }
      }));
    } catch (err) {
      ctrl.abort();
      throw err;
    } finally {
      clearInterval(ramp);
    }
    if (ctrl.signal.aborted) fail("stop");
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

  primaryBtn.onclick = async () => {
    if (panel._r || !list.length) return;
    panel._r = true;
    primaryBtn.disabled = true;
    primaryBtn.textContent = "받는 중…";
    cancelBtn.hidden = false;
    pauseBtn.hidden = false;
    closeBtn.style.display = "none";
    panel._paused = false;
    pauseBtn.textContent = "일시정지";
    actions.style.flexDirection = "column";
    rows.forEach((r) => (r.disabled = true));
    controller = new AbortController();
    savedBytes = 0;
    const wasPlaying = videoEl && !videoEl.paused && !videoEl.ended;
    const savedTime = videoEl ? videoEl.currentTime : 0;
    setStatus("준비 중…", 0);
    armIdle();
    let wakeLock = null;
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}

    // 무음 오디오 재생으로 페이지가 얼지 않게 유지 (백그라운드 꼼수)
    let keepAlive = null;
    try {
      const sr = 8000, secs = 2;
      const buf = new Int16Array(sr * secs);
      for (let i = 0; i < buf.length; i++)
        buf[i] = Math.sin((2 * Math.PI * 30 * i) / sr) * 30; // 거의 안 들리는 저음
      const wav = new DataView(new ArrayBuffer(44 + buf.length * 2));
      const wstr = (off, str) => { for (let i = 0; i < str.length; i++) wav.setUint8(off + i, str.charCodeAt(i)); };
      wstr(0, "RIFF"); wav.setUint32(4, 36 + buf.length * 2, true); wstr(8, "WAVEfmt ");
      wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
      wav.setUint32(24, sr, true); wav.setUint32(28, sr * 2, true);
      wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
      wstr(36, "data"); wav.setUint32(40, buf.length * 2, true);
      buf.forEach((v, i) => wav.setInt16(44 + i * 2, v, true));
      keepAlive = new Audio(URL.createObjectURL(new Blob([wav.buffer], { type: "audio/wav" })));
      keepAlive.loop = true;
      keepAlive.volume = 0.01;
      await keepAlive.play();
      if ("mediaSession" in navigator)
        navigator.mediaSession.metadata = new MediaMetadata({ title: "다운로드 중", artist: title });
    } catch { keepAlive = null; }
    const guard = (e) => { e.preventDefault(); e.returnValue = ""; };
    addEventListener("beforeunload", guard);
    panel._cleanup = () => {
      removeEventListener("beforeunload", guard);
      wakeLock?.release().catch(() => {});
      if (keepAlive) { keepAlive.pause(); keepAlive.src = ""; }
    };
    try {
      const items = [...selected].sort((a, b) => a - b).map((i) => list[i]);
      await Promise.all(items.map(async (item, n) => {
        const tag = items.length > 1 ? "_" + (n + 1) : "";
        if (item.type === "HLS" || item.type === "DASH") {
          const { segs, audio, subs } = item.type === "HLS"
            ? await parsePlaylist(item.u, controller)
            : await parseDash(item.u, controller);
          await downloadHls(segs, controller, tag);
          if (audio) await downloadHls(audio, controller, tag + "_a");
          if (subs) await downloadHls(subs, controller, tag + "_sub");
        } else {
          await downloadFile(item, controller, tag);
        }
      }));
      expand();
      try {
        [...selected].forEach((i) => doneHist.add(histKey(list[i].u)));
        localStorage.setItem("_dl_done", JSON.stringify([...doneHist].slice(-500)));
      } catch {}
      setStatus("완료 · " + (savedBytes / 1048576).toFixed(1) + "MB", 1);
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
      };
      setStatus(err.message === "stop" ? "취소했어요"
        : "실패: " + (ERRMSG[err.message] || err.message), null);
    } finally {
      panel._cleanup?.();
      // 다운로드 중 대역폭 경합으로 멈춘 플레이어 복구
      if (wasPlaying && videoEl && videoEl.paused) {
        videoEl.play().catch(() => {
          try {
            videoEl.load();
            videoEl.currentTime = savedTime;
            videoEl.play().catch(() => {});
          } catch {}
        });
      }
      panel._r = false;
      controller = null;
      primaryBtn.disabled = false;
      primaryBtn.textContent = "다운로드";
      cancelBtn.hidden = true;
      pauseBtn.hidden = true;
      closeBtn.style.display = "";
      actions.style.flexDirection = "";
      rows.forEach((r) => (r.disabled = false));
    }
  };
  if (list.length === 1 && !doneHist.has(histKey(list[0].u))) primaryBtn.click(); // 후보 1개면 바로 시작 (받은 건 제외)
})();
