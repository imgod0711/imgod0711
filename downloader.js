// downloader.js — 외부 JS 로더 북마크릿이 불러오는 본체 (v7)
// UI는 Apple HIG 원칙 적용: 유리 재질 패널, 위계 있는 타이포, 44pt 터치 타깃,
// 주요 행동 하나만 강조, 정직한 진행률, 라이트/다크 자동 대응.
(async () => {
  const doc = document;
  const VER = "v8";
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
    const m = u.match(/\.(m3u8|mp4|webm|mov|m4v)(?:[?#]|$)/i);
    if (!m) return;
    const type = m[1].toLowerCase() === "m3u8" ? "HLS" : "FILE";
    let s = score + (type === "HLS" ? 20 : 0);
    const low = u.toLowerCase();
    if (/master|playlist|index|main|stream/.test(low)) s += 8;
    if (/ad[sx]?[._/-]|preview|trailer|sample|thumb|teaser|promo/.test(low)) s -= 35;
    if (/1080|720|2160|4k/.test(low)) s += 4;
    if (/(360|240|144)p?\b/.test(low)) s -= 6;
    try { if (new URL(u).host === location.host) s += 3; } catch {}
    const prev = cand.get(u);
    if (!prev || prev.score < s) cand.set(u, { u, type, score: s });
  };
  const scanText = (txt, score) => {
    if (!txt) return;
    const clean = txt
      .replace(/&amp;/g, "&")
      .replace(/\\\//g, "/")
      .replace(/\\u0026/gi, "&")
      .replace(/\\u003d/gi, "=");
    (clean.match(/[^\s"'<>\\]+?\.(?:m3u8|mp4|webm|mov|m4v)(?:\?[^\s"'<>\\]*)?/gi) || [])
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
    root.querySelectorAll("*").forEach((el) => {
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
  if (!cand.size) { await sleep(1200); collect(); } // 늦게 붙는 플레이어 대기
  const list = [...cand.values()].sort((a, b) => b.score - a.score).slice(0, 9);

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
    if (BAD.some((re) => re.test(t))) return;
    let s = score;
    if (t.length >= 5 && t.length <= 60) s += 10;       // 적당한 길이
    if (/[|·\-–—:]/.test(t)) s -= 4;                    // 구분자 많은 SEO 제목 감점
    if (/메뉴|댓글|추천|관련|인기|최신/.test(t)) s -= 30;
    const prev = titles.get(t);
    if (!prev || prev < s) titles.set(t, s);
  };
  // JSON-LD (name/headline 재귀 탐색)
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((el) => {
    try {
      const walk = (v) => {
        if (!v || typeof v !== "object") return;
        if (typeof v.name === "string") addTitle(v.name, 105);
        if (typeof v.headline === "string") addTitle(v.headline, 105);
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
    doc.querySelectorAll(sel).forEach((el) => addTitle(el.content, score));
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
    addTitle(txt, s);
  });
  const title = ([...titles.entries()].sort((a, b) => b[1] - a[1])[0] || ["video"])[0];

  // ================= UI (HIG) =================
  const panel = doc.createElement("div");
  panel.id = "_v";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "동영상 다운로드");
  panel.innerHTML = `
<style>
#_v,#_v *{box-sizing:border-box}
#_v{position:fixed!important;top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);
 width:min(560px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow-y:auto;overscroll-behavior:contain;
 margin:0;z-index:2147483647;
 font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;color:#1c1c1e;
 background:rgba(250,250,252,.82);-webkit-backdrop-filter:blur(20px) saturate(1.6);backdrop-filter:blur(20px) saturate(1.6);
 border:.5px solid rgba(60,60,67,.18);border-radius:20px;box-shadow:0 12px 40px rgba(0,0,0,.28);padding:16px}
#_v .head{display:flex;gap:12px;align-items:flex-start}
#_v .titles{flex:1;min-width:0}
#_v .ttl{font-size:17px;font-weight:600;letter-spacing:-.2px;white-space:normal;overflow-wrap:anywhere;word-break:keep-all}
#_v .sub{font-size:13px;color:#6e6e73;margin-top:2px}
#_v button{font:inherit;border:0;cursor:pointer;-webkit-tap-highlight-color:transparent}
#_v .close{width:32px;height:32px;border-radius:50%;background:rgba(120,120,128,.16);color:#6e6e73;font-size:15px;flex:none}
#_v .list{margin:14px 0 4px;display:flex;flex-direction:column;gap:6px;max-height:38vh;overflow:auto}
#_v .row{display:flex;align-items:center;gap:10px;text-align:left;min-height:44px;padding:8px 12px;border-radius:12px;
 background:rgba(120,120,128,.10);color:inherit;width:100%}
#_v .row[aria-checked="true"]{background:rgba(0,122,255,.14);box-shadow:inset 0 0 0 1.5px #007aff}
#_v .check{width:20px;flex:none;text-align:center;color:#007aff;font-weight:700;visibility:hidden}
#_v .row[aria-checked="true"] .check{visibility:visible}
#_v .meta{flex:1;min-width:0}
#_v .meta b{display:block;font-size:15px;font-weight:600}
#_v .meta small{display:block;font-size:12px;color:#6e6e73;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#_v .prog{margin-top:14px}
#_v .bar{height:6px;border-radius:3px;background:rgba(120,120,128,.25);overflow:hidden}
#_v .bar i{display:block;height:100%;width:0;background:#007aff;border-radius:3px;transition:width .25s ease}
#_v .status{font-size:13px;color:#6e6e73;margin-top:8px;font-variant-numeric:tabular-nums}
#_v .actions{display:flex;gap:10px;margin-top:16px}
#_v .primary{flex:1;min-width:0;min-height:48px;border-radius:14px;background:#007aff;color:#fff;font-size:16px;font-weight:600}
#_v .primary:disabled{opacity:.45}
#_v .cancel{min-height:48px;padding:0 20px;border-radius:14px;background:rgba(255,59,48,.12);color:#ff3b30;font-weight:600}
#_v .empty{font-size:15px;color:#6e6e73;padding:12px 2px}
@media (prefers-color-scheme:dark){
 #_v{color:#f5f5f7;background:rgba(28,28,30,.82);border-color:rgba(255,255,255,.14)}
 #_v .sub,#_v .meta small,#_v .status,#_v .empty{color:#98989f}
 #_v .row{background:rgba(120,120,128,.20)}
 #_v .row[aria-checked="true"]{background:rgba(10,132,255,.22);box-shadow:inset 0 0 0 1.5px #0a84ff}
 #_v .check{color:#0a84ff}#_v .bar i{background:#0a84ff}
 #_v .primary{background:#0a84ff}#_v .cancel{color:#ff453a;background:rgba(255,69,58,.16)}
}
@media (prefers-reduced-motion:reduce){#_v .bar i{transition:none}}
</style>
<div class="head">
  <div class="titles"><div class="ttl"></div><div class="sub"></div></div>
  <button class="close" aria-label="닫기">✕</button>
</div>
<div class="list" role="radiogroup" aria-label="다운로드 후보"></div>
<div class="prog" hidden>
  <div class="bar"><i></i></div>
  <div class="status" aria-live="polite"></div>
</div>
<div class="actions">
  <button class="primary">다운로드</button>
  <button class="cancel" hidden>취소</button>
</div>`;
  doc.documentElement.append(panel);
  const $ = (sel) => panel.querySelector(sel);
  $(".ttl").textContent = title;
  $(".sub").textContent = list.length
    ? `후보 ${list.length}개 · ${VER}`
    : `동영상을 찾지 못했어요 · ${VER}`;
  const listEl = $(".list");
  let selected = 0;
  const rows = list.map((c, idx) => {
    const b = doc.createElement("button");
    b.className = "row";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", idx === 0 ? "true" : "false");
    let host = "";
    try { host = new URL(c.u).host; } catch {}
    b.innerHTML = `<span class="check">✓</span><span class="meta"><b></b><small></small></span>`;
    b.querySelector("b").textContent = `후보 ${idx + 1} · ${c.type}`;
    b.querySelector("small").textContent = host;
    b.onclick = () => {
      selected = idx;
      rows.forEach((r, i) => r.setAttribute("aria-checked", i === idx ? "true" : "false"));
    };
    listEl.append(b);
    return b;
  });
  if (!list.length) {
    listEl.innerHTML = `<div class="empty">재생을 시작한 뒤 다시 눌러보세요.</div>`;
    $(".primary").disabled = true;
  }
  const progEl = $(".prog"), barEl = $(".bar i"), statusEl = $(".status");
  const primaryBtn = $(".primary"), cancelBtn = $(".cancel");
  const setStatus = (txt, frac) => {
    progEl.hidden = false;
    statusEl.textContent = txt;
    if (frac != null) barEl.style.width = Math.min(100, Math.max(0, frac * 100)) + "%";
  };
  let controller = null;
  $(".close").onclick = () => {
    if (controller) controller.abort();
    panel.remove();
  };
  cancelBtn.onclick = () => controller && controller.abort();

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
        signal: AbortSignal.any([ctrl.signal, inner.signal]),
        headers: range ? { Range: "bytes=" + range.join("-") } : undefined,
      });
      arm();
      if (!res.ok) {
        clearTimeout(stall);
        if ([429, 500, 502, 503, 504].includes(res.status) && attempt < 3) {
          await sleep(500 * (attempt + 1) + Math.random() * 500);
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
  const fetchBuf = (url, ctrl, range, onBytes) =>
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
    const text = await fetchRetry(url, ctrl, (res) => res.text());
    if (!text.includes("EXTM3U")) fail("bad");
    const lines = text.split(/\s*\n\s*/).filter(Boolean);
    const is = (line, tag) => line.startsWith("#EXT-X-" + tag);
    if (text.includes("#EXT-X-STREAM-INF")) {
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
      return parsePlaylist(best, ctrl);
    }
    let keyUrl = null, keyIv = null, mapUrl = null, mapRange = null, seq = 0;
    const segs = [];
    for (const line of lines) {
      if (!line.startsWith("#")) {
        segs.push({ u: abs(line, url), k: keyUrl, v: keyIv, n: seq + segs.length, m: mapUrl, mr: mapRange });
      } else if (is(line, "MEDIA-SEQUENCE:")) seq = +line.split(":")[1] || 0;
      else if (is(line, "MAP:")) {
        mapUrl = abs(attr(line, "URI"), url);
        const br = attr(line, "BYTERANGE");
        mapRange = br ? parseRange(br, 0) : null;
      } else if (is(line, "KEY:")) {
        const method = attr(line, "METHOD");
        if (method === "NONE") { keyUrl = keyIv = null; }
        else if (method === "AES-128") { keyUrl = abs(attr(line, "URI"), url); keyIv = attr(line, "IV"); }
        else fail(method);
      }
    }
    if (!segs.length) fail("no");
    return segs;
  }

  const saveBlob = (parts, ext, suffix = "") => {
    const a = doc.createElement("a");
    a.href = URL.createObjectURL(new Blob(parts));
    a.download = (title.replace(/[\\/:*?"<>|]/g, "").trim() || "video") + suffix + ext;
    doc.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };

  async function downloadHls(segs, ctrl) {
    const tasks = [], parts = [], keyCache = {};
    let lastMap = null;
    for (const seg of segs) {
      const mapKey = seg.m + seg.mr;
      if (seg.m && mapKey !== lastMap) { tasks.push({ u: seg.m, r: seg.mr }); lastMap = mapKey; }
      tasks.push(seg);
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
      setStatus(
        `${done}/${tasks.length} · ${(bytes / 1048576).toFixed(1)}MB · ${speed.toFixed(1)}MB/s · 동시${limit}${eta}`,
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
          if (active >= limit) { await sleep(150); continue; }
          const idx = next++;
          const seg = tasks[idx];
          active++;
          try {
            for (let attempt = 0; ; attempt++) {
              try {
                let buf = await fetchBuf(seg.u, ctrl, seg.r, (d) => { bytes += d; prog(); });
                if (seg.k) {
                  const iv = new Uint8Array(16);
                  (seg.v ? seg.v.replace(/^0x/i, "") : seg.n.toString(16))
                    .padStart(32, "0").slice(-32).match(/../g)
                    .forEach((h, i) => (iv[i] = parseInt(h, 16)));
                  buf = await crypto.subtle.decrypt(
                    { name: "AES-CBC", iv },
                    await (keyCache[seg.k] ||= fetchBuf(seg.k, ctrl).then((k) =>
                      crypto.subtle.importKey("raw", k, { name: "AES-CBC" }, false, ["decrypt"]))),
                    buf
                  );
                }
                parts[idx] = buf;
                break;
              } catch (err) {
                if (ctrl.signal.aborted || attempt >= 4) throw err;
                lastErr = performance.now();
                limit = Math.max(3, Math.floor(limit / 2));
                await sleep(1000 * (attempt + 1));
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
    const ext = "." + (first.m || /\.(m4s|mp4)/i.test(first.u) ? "mp4" : "ts");
    saveBlob(parts, ext);
  }

  async function downloadFile(candItem, ctrl) {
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
    saveBlob([buf], "." + ext.toLowerCase());
  }

  primaryBtn.onclick = async () => {
    if (panel._r || !list.length) return;
    panel._r = true;
    primaryBtn.disabled = true;
    primaryBtn.textContent = "받는 중…";
    cancelBtn.hidden = false;
    rows.forEach((r) => (r.disabled = true));
    controller = new AbortController();
    setStatus("준비 중…", 0);
    try {
      const item = list[selected];
      if (item.type === "HLS") {
        const segs = await parsePlaylist(item.u, controller);
        await downloadHls(segs, controller);
      } else {
        await downloadFile(item, controller);
      }
      setStatus("완료", 1);
    } catch (err) {
      setStatus(err.message === "stop" ? "취소했어요" : "실패: " + err.message, null);
    } finally {
      panel._r = false;
      controller = null;
      primaryBtn.disabled = false;
      primaryBtn.textContent = "다운로드";
      cancelBtn.hidden = true;
      rows.forEach((r) => (r.disabled = false));
    }
  };
})();
