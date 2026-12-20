// downloader.js — 외부 JS 로더 북마크릿이 불러오는 본체
// 원래 북마크릿 코드를 그대로 옮긴 것. 북마크릿용 %23 인코딩만 #으로 되돌렸다.
(async () => {
  const t = document;
  const e = "#EXT-X-";
  const n = t.getElementById("_v");
  if (n) {
    if (n._r) return;
    n.remove();
  }

  const o = (t, e) => new URL(t, e || location.href).href;
  const r = (t) => { throw Error(t); };

  // --- m3u8 후보 수집 ---
  const a = new Map();
  const s = (t, e) => {
    if (!t) return;
    let n;
    try { n = o(t); } catch { return; }
    /\.m3u8\b/i.test(n) && (a.get(n) || 0) < e && a.set(n, e);
  };
  try {
    const res = performance.getEntriesByType("resource");
    res.forEach((t, e) => s(t.name, 50 + e / res.length));
  } catch {}
  // 전체 innerHTML 직렬화는 느리므로, 후보가 없을 때만 스캔한다.
  if (!a.size) {
    const scan = (txt) =>
      (txt.replace(/&amp;/g, "&").replace(/\\\//g, "/")
        .match(/[^\s"'<>\\]+?\.m3u8(\?[^\s"'<>\\]*)?/gi) || []
      ).forEach((t) => s(t, 45));
    try { t.querySelectorAll("script").forEach((el) => scan(el.textContent)); } catch {}
    if (!a.size) try { scan(t.documentElement.innerHTML); } catch {}
  }
  const c = [...a].sort((t, e) => e[1] - t[1]).slice(0, 9).map((t) => t[0]);

  // --- 제목 추출 (점수제) ---
  const l = new Map();
  const i = (t, e, n) => {
    const o = (t || "").replace(/\s+/g, " ").trim();
    o.length < 3 || o.length > 90 ||
      (/메뉴|댓글|추천/.test(o) && (e -= 45),
       (!l.has(o) || e > l.get(o)[0]) && l.set(o, [e, n]));
  };
  t.querySelectorAll("script").forEach((t) => {
    const e = t.textContent.match(/"headline"\s*:\s*"([^"]+)"/);
    e && i(e[1], 102, "jsonld");
  });
  t.querySelectorAll('meta[property="og:title"]').forEach((t) => i(t.content, 88, "meta"));
  const u = t.querySelector("video");
  u && i(u.getAttribute("aria-label"), 88, "video");
  t.querySelectorAll("h1").forEach((t) => i(t.textContent, 78, "h1"));
  [...t.querySelectorAll("div,p,span")].slice(0, 4000).forEach((t) => {
    const e = [...t.childNodes].filter((t) => 3 == t.nodeType).map((t) => t.textContent).join(" ").trim();
    if (e.length < 4) return;
    let n = 80;
    const o = (t.className + t.id).toLowerCase();
    /title|subject/.test(o) && (n += 28);
    t.closest("nav,footer,aside") && (n -= 38);
    u && 4 & u.compareDocumentPosition(t) && (n += 18);
    i(e, n, "dom");
  });
  t.title.split(/[|\-:]/).forEach((t, e) => i(t, 40 + 3 * e, "tab"));
  const p = ([...l].sort((t, e) => e[1][0] - t[1][0])[0] || ["video"])[0];

  // --- UI ---
  const m = "padding:8px;color:#fff;font:14px system-ui";
  const f = t.createElement("div");
  f.id = "_v";
  f.style.cssText =
    "position:fixed!important;inset:8px 8px auto!important;z-index:9999999999;background:#111;color:#fff;font:14px system-ui;padding:8px;white-space:pre-wrap";
  f.innerHTML =
    "<p></p>" +
    c.map((t, e) => `<button style="${m}${e ? "" : ";background:blue"}">추출${e ? e + 1 : ""}</button>`).join("") +
    `<button style="${m};background:#f003" hidden>취소</button>`;
  t.documentElement.append(f);
  const d = f.children[0];
  const h = (t) => (d.textContent = t);
  h(p + "\n[v3]");
  const y = [...f.getElementsByTagName("button")];
  const g = y[y.length - 1];
  let E;

  // --- fetch (타임아웃/재시도) ---
  async function b(t, e, n, o = 0, a) {
    const s = AbortSignal.timeout(2e4);
    try {
      const res = await fetch(t, {
        signal: AbortSignal.any([e.signal, s]),
        priority: "high",
        headers: a ? { Range: "bytes=" + a.join("-") } : void 0,
      });
      if (!res.ok) {
        // 동시 다운로드 수를 늘린 만큼 429/5xx는 잠깐 쉬고 재시도
        if ([429, 500, 502, 503, 504].includes(res.status) && o < 3) {
          await new Promise((r) => setTimeout(r, 500 * (o + 1) + Math.random() * 500));
          return b(t, e, n, o + 1, a);
        }
        r(res.status);
      }
      return await n(res);
    } catch (c) {
      if (e.signal.aborted && r("stop"), (s.aborted || "TypeError" == c.name) && o < 2)
        return b(t, e, n, o + 1, a);
      r(s.aborted ? "time" : "TypeError" == c.name ? "CORS" : c.message);
    }
  }
  g.onclick = () => E && E.abort();

  const w = (t, e, n) =>
    b(t, e, async (t) => {
      const e = await t.arrayBuffer();
      return n && 200 == t.status ? e.slice(n[0], n[1] + 1) : e;
    }, 0, n);
  const A = (t, e) => {
    const n = RegExp(e + '="([^"]+)"|' + e + "=([^,]+)").exec(t);
    return n ? n[1] || n[2] : null;
  };
  const v = (t, e) => {
    const [n, o] = t.split("@").map(Number);
    const r = o || e || 0;
    return [r, r + n - 1];
  };

  // --- 플레이리스트 파싱 (마스터면 최고 대역폭 variant로 재귀) ---
  async function x(t, n) {
    const a = await b(t, n, (t) => t.text());
    a.includes("EXTM3U") || r("bad");
    const s = a.split(/\s*\n\s*/).filter(Boolean);
    const c = (t, n) => t.startsWith(e + n);
    if (a.includes(e + "STREAM-INF")) {
      let e, a = -1;
      s.forEach((n, r) => {
        if (!c(n, "STREAM-INF")) return;
        const l = +A(n, "BANDWIDTH") || 0;
        const i = s[r + 1];
        i && 35 != i.charCodeAt(0) && l > a && ((a = l), (e = { u: o(i, t) }));
      });
      e || r("no");
      return x(e.u, n);
    }
    let l = null, i = null, u = null, p = null, m = 0;
    const f = [];
    for (const e of s)
      if (35 != e.charCodeAt(0))
        f.push({ u: o(e, t), k: l, v: i, n: m + f.length, m: u, mr: p });
      else if (c(e, "MEDIA-SEQUENCE:")) m = +e.split(":")[1] || 0;
      else if (c(e, "MAP:")) {
        u = o(A(e, "URI"), t);
        const n = A(e, "BYTERANGE");
        p = n ? v(n, 0) : null;
      } else if (c(e, "KEY:")) {
        const n = A(e, "METHOD");
        "NONE" == n ? (l = i = null) : "AES-128" == n ? ((l = o(A(e, "URI"), t)), (i = A(e, "IV"))) : r(n);
      }
    return f.length || r("no"), [f];
  }

  // --- 세그먼트 다운로드 + AES-128 복호화 + Blob 저장 ---
  async function S(e, n, o = "") {
    const a = [], s = [], c = {};
    let l = null;
    for (const t of e) {
      const e = t.m + t.mr;
      t.m && e != l && (a.push({ u: t.m, r: t.mr }), (l = e));
      a.push(t);
    }
    let i = 0, u = 0, bytes = 0, shown = 0;
    const t0 = performance.now();
    const prog = () => {
      const now = performance.now();
      if (now - shown < 150 && u < a.length) return; // 화면 갱신은 초당 ~6회로 제한
      shown = now;
      const mb = bytes / 1048576;
      const sec = (now - t0) / 1000;
      h(p + "\n" + u + "/" + a.length + " · " + mb.toFixed(1) + "MB · " +
        (sec > 0 ? (mb / sec).toFixed(1) : "0") + "MB/s");
    };
    try {
      await Promise.all(Array.from({ length: 12 }, async () => {
        for (; i < a.length;) {
          const t = i++;
          const e = a[t];
          let o = await w(e.u, n, e.r);
          if (e.k) {
            const t = new Uint8Array(16);
            (e.v ? e.v.replace(/^0x/i, "") : e.n.toString(16))
              .padStart(32, "0").slice(-32).match(/../g)
              .forEach((e, n) => (t[n] = parseInt(e, 16)));
            o = await crypto.subtle.decrypt(
              { name: "AES-CBC", iv: t },
              await (c[e.k] ||= w(e.k, n).then((t) =>
                crypto.subtle.importKey("raw", t, { name: "AES-CBC" }, false, ["decrypt"]))),
              o
            );
          }
          s[t] = o;
          bytes += o.byteLength;
          u++;
          prog();
        }
      }));
    } catch (t) {
      throw n.abort(), t;
    }
    n.signal.aborted && r("stop");
    const m = e[0];
    const f = "." + (m.m || /\.(m4s|mp4)/i.test(m.u) ? "mp4" : "ts");
    const d = t.createElement("a");
    d.href = URL.createObjectURL(new Blob(s));
    d.download = (p.replace(/[\\/:*?"<>|]/g, "") || "video") + o + f;
    t.body.append(d);
    d.click();
    d.remove();
    setTimeout(() => URL.revokeObjectURL(d.href), 6e4);
  }

  y.slice(0, -1).forEach((t, e) => {
    t.onclick = async () => {
      if (f._r) return;
      f._r = true;
      // 재생 중인 플레이어가 대역폭을 나눠 쓰지 않게 멈춘다
      t.querySelectorAll("video").forEach((v) => { try { v.pause(); } catch {} });
      g.hidden = false;
      const t = (E = new AbortController());
      try {
        const n = await x(c[e], t);
        for (let e = 0; e < n.length; e++) await S(n[e], t, e ? "_a" : "");
        h(p + "\n완료");
      } catch (t) {
        h(p + "\n" + ("stop" == t.message ? "취소함" : "fail:" + t.message));
      } finally {
        f._r = false;
        g.hidden = true;
      }
    };
  });
})();
