// downloader.js — 외부 JS 로더 북마크릿이 불러오는 본체
// UI는 Apple HIG 원칙 적용: 유리 재질 패널, 위계 있는 타이포, 44pt 터치 타깃,
// 주요 행동 하나만 강조, 정직한 진행률, 라이트/다크 자동 대응.
(async () => {
  const doc = document;
  const VER = "2.6.128-dev";
  const old = doc.getElementById("_v");
  if (old) {
    if (old._r) return;
    old._stopMedia?.(); // 완료 문구를 남긴 옛 미디어 바·무음 오디오가 새 패널 표시를 덮지 않게 즉시 정리
    old.remove();
  }
  const abs = (u, base) => new URL(u, base || location.href).href;
  // 메타 값을 content=가 아니라 value=에 적는 사이트도 있어, 영상 후보·제목·대표
  // 이미지가 한쪽 표기만 놓치지 않게 같은 기준으로 읽는다 (content=가 있으면 우선)
  const metaVal = (el) => el?.content || el?.getAttribute?.("value") || "";
  // 마이크로데이터·RDFa 주소 값은 content·value·href·src·resource·data 중 어디에든
  // 적힐 수 있어 contentUrl·thumbnailUrl이 같은 기준으로 읽는다 (앞쪽 표기 우선)
  const schemaUrl = (el) => el.getAttribute("content") || el.getAttribute("value") || el.href || el.src || el.getAttribute("href") || el.getAttribute("resource") || el.data;
  // JSON-LD 주소 값은 문자열이거나 {"@id":주소}·MediaObject/ImageObject 객체로
  // 적힐 수 있어 영상 주소와 대표 이미지가 같은 기준으로 읽는다. 객체 표기는
  // 실제 파일 주소인 url·contentUrl을 식별자일 수 있는 @id보다 먼저 본다
  const ldUrl = (v) => typeof v === "string" ? v
    : v && typeof v === "object" ? [v.url, v.contentUrl, v["@id"]].find((x) => typeof x === "string")
    : undefined;
  // contentUrl은 ImageObject·AudioObject에도 적힌다. 종류를 안 보면 대표 이미지나
  // 오디오 파일이 확장자 없는 영상(FILE?)으로 섞여 목록에 뜨고 자동 시작까지 할 수
  // 있어, 영상이라고 적힌 객체는 남기고 이미지·오디오로 적힌 객체만 뺀다
  // (encodingFormat이 image/*·audio/*인 경우도 같은 기준, 종류 표기 없으면 기존대로)
  const ldNonVideo = (v) => {
    const types = [].concat(v?.["@type"] || []).join(" ");
    if (/videoobject/i.test(types)) return false;
    const enc = [].concat(v?.encodingFormat || []).join(" ");
    return /(?:imageobject|audioobject|photograph)/i.test(types)
      // encodingFormat을 "\"image/jpeg\""처럼 따옴표·괄호로 감싼 표기도 같은 기준으로 뺀다
      || /(?:^|[\s,;"'(\[])(?:image|audio)\//i.test(enc);
  };
  // JSON-LD에만 대표 이미지를 적은 페이지도 og:image·마이크로데이터와 같은 기준으로
  // 본다. 썸네일 후보와 이미지 추출 제외 목록이 같은 목록을 봐야 한쪽만 빠지지 않는다
  // (배열·객체 표기는 영상 주소와 같은 기준, 깨진 JSON은 건너뜀)
  const ldThumbs = () => {
    const out = [];
    doc.querySelectorAll('script[type*="ld+json" i]').forEach((el) => {
      try {
        const walk = (v) => {
          if (!v || typeof v !== "object") return;
          for (const tu of Array.isArray(v.thumbnailUrl) ? v.thumbnailUrl : [v.thumbnailUrl]) {
            const u = ldUrl(tu);
            if (u) out.push(u);
          }
          Object.values(v).forEach(walk);
        };
        walk(JSON.parse(el.textContent));
      } catch {}
    });
    return out;
  };
  // 영상 확장자 목록은 탐지·스캔·저장 확장자가 같은 목록을 봐야 한쪽에만 있는 형식을 놓치지 않는다
  const VID_EXT = "m3u8|mpd|mp4|webm|mov|m4v|mkv|avi|ogv|flv|wmv|asf|f4v|mpeg|mpg|3gp|3g2|m2ts|mts|vob|divx|rmvb|m2v";
  const FILE_EXT = VID_EXT.replace("m3u8|mpd|", "");
  const fail = (m) => { throw Error(m); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Content-Length를 중복으로 보내는 서버·프록시는 브라우저가 "12345, 12345"처럼
  // 쉼표로 합쳐 돌려줘 숫자로 바로 바꾸면 NaN이 돼 예상 용량이 통째로 빠진다
  // (퍼센트 분모가 실제보다 작아짐). 같은 값이 반복되면 그 값으로, "1,234,567"
  // 천 단위 쉼표도 같은 기준으로 읽는다. 서로 다른 값이 섞이면 어느 쪽이 맞는지
  // 알 수 없어 깨진 값(0)으로 두고 기존 추정·보정 흐름으로 진행한다
  const clVal = (v) => {
    const t = String(v ?? "").trim();
    if (/^\d+$/.test(t)) return +t;
    const dup = t.split(/,\s+/);
    if (dup.length > 1 && dup.every((d) => /^\d+$/.test(d)))
      return dup.every((d) => +d === +dup[0]) ? +dup[0] : 0;
    if (/^\d{1,3}(,\d{3})+$/.test(t)) return +t.replace(/,/g, "");
    const parts = t.split(",");
    if (parts.length > 1 && parts.every((d) => /^\d+$/.test(d)) &&
        parts.every((d) => +d === +parts[0])) return +parts[0];
    return 0;
  };
  // Content-Range를 "bytes=0-999/1,234"·"bytes 0 - 999 / 1,234"처럼 적어 보내는
  // 서버·프록시가 있어 표준 표기만 보면 구간 확인이 실패해 전체를 다시 받거나
  // (조각·직접 파일 이어받기) 예상 용량이 빠진다(크기 확인). 세 곳이 같은 기준으로
  // 읽는다. 전체 크기가 *면 0, 구간이 *면 시작·끝은 -1로 둬 구간 확인에서 걸린다
  const crParse = (v) => {
    const m = String(v ?? "").trim().match(/^bytes\s*=?\s*(?:(\d[\d,]*)\s*-\s*(\d[\d,]*)\s*\/\s*(\d[\d,]*|\*)|\*\/(\d[\d,]*))$/i);
    if (!m) return null;
    const num = (x) => /^\d+$/.test(x) || /^\d{1,3}(,\d{3})+$/.test(x) ? +x.replace(/,/g, "") : -1;
    if (m[4] !== undefined) { const t = num(m[4]); return t < 0 ? null : [-1, -1, t]; }
    const a = num(m[1]), b = num(m[2]), t = m[3] === "*" ? 0 : num(m[3]);
    return a < 0 || b < 0 || t < 0 || b < a || (t && t <= b) ? null : [a, b, t];
  };
  // AbortSignal.any가 없는 구형 브라우저에선 헤더 타임아웃이 통째로 빠져 응답 없는
  // 서버에서 영원히 멈췄다. 직접 합친다: headers()는 타임아웃만 끄고(본문은 걸리는
  // 만큼 받음) 사용자 취소 연결은 done()까지 유지해야 본문 중 취소도 먹는다
  const headerTimeout = (ctrl, ms, onTimeout) => {
    const t = new AbortController();
    const timer = setTimeout(() => { if (onTimeout) onTimeout(); t.abort(); }, ms);
    const stop = () => t.abort();
    if (ctrl && ctrl.signal.aborted) t.abort();
    else if (ctrl) ctrl.signal.addEventListener("abort", stop, { once: true });
    return { signal: t.signal,
      headers: () => clearTimeout(timer),
      done: () => { clearTimeout(timer); if (ctrl) ctrl.signal.removeEventListener("abort", stop); } };
  };
  // 헤더 뒤 본문이 중간에 멈추면(연결은 살아 있는데 바이트가 안 옴) 헤더 타임아웃이
  // 이미 꺼져 있어 영원히 걸리고 재시도도 못 한다. 본문 전체 시간 제한은 느린 서버의
  // 큰 파일을 죽이므로, 바이트가 60초 넘게 안 올 때만 끊어 재시도 경로로 넘긴다
  const withIdle = (promise, cancel, ms = 60000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { try { cancel && cancel(); } catch {} reject(Error("stall")); }, ms);
    promise.then((v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); });
  });
  // text()·arrayBuffer()로 한 번에 읽으면 멈춤을 감지할 수 없다. 조각마다 idle을
  // 다시 재며 읽어야 느리게라도 오는 본문은 전체 시간 제한 없이 끝까지 받는다
  const readAll = async (res, onBytes) => {
    if (!res.body?.getReader) {
      const buf = await withIdle(res.arrayBuffer(), () => res.body?.cancel());
      if (onBytes) onBytes(buf.byteLength);
      return buf;
    }
    const reader = res.body.getReader(), chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await withIdle(reader.read(), () => reader.cancel());
      if (done) break;
      chunks.push(value); total += value.byteLength;
      if (onBytes) onBytes(value.byteLength);
    }
    const buf = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
    return buf.buffer;
  };
  // 목록 본문은 charset 표기를 text()와 같이 존중해 읽는다. 미리 읽기(prefetch)만
  // utf-8로 고정하면 euc-kr 등으로 적힌 플레이리스트의 세그먼트 주소가 깨진 채
  // 캐시에 남아, 바로 시작할 때 그 주소로 요청해 실패한다 (fetchText와 같은 기준)
  const decodeText = (res, buf) => {
    // charset="euc-kr"처럼 따옴표·공백이 낀 표기도 text()는 존중하는데 정규식이
    // 놓치면 utf-8로 읽어 세그먼트 주소가 깨진다
    const cs = ((res.headers.get("content-type") || "").match(/charset\s*=\s*["']?([\w-]+)/i) || [])[1];
    try { return new TextDecoder(cs || "utf-8").decode(buf); } catch {}
    // charset=euc_kr·windows_1252처럼 밑줄로 적는 서버는 TextDecoder가 라벨로
    // 안 받아 utf-8로 읽으면 세그먼트 주소의 한글이 깨진다. 하이픈 표기로 한 번 더
    try { return new TextDecoder(cs.replace(/_/g, "-")).decode(buf); }
    catch { return new TextDecoder().decode(buf); } // 모르는 charset 표기는 utf-8로
  };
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
  const addCand = (raw, score, known, base) => { // known: 확장자가 없어도 종류가 확실한 출처(video 요소·type 표기 등)
    if (!raw) return;
    // 스크립트·CSS에서 긁은 주소 끝의 닫는 괄호·쉼표는 주소가 아니다 (서명 쿼리 뒤에 붙으면 404).
    // 여는 괄호와 짝이 맞는 경우는 주소 일부일 수 있어 남긴다
    let s0 = String(raw).trim().replace(/[,;]+$/, "");
    const pairs = { ")": "(", "]": "[", "}": "{" };
    while (pairs[s0.slice(-1)] &&
      s0.split(s0.slice(-1)).length > s0.split(pairs[s0.slice(-1)]).length)
      s0 = s0.slice(0, -1).replace(/[,;]+$/, "");
    // 주소 전체가 퍼센트 인코딩된 후보(https%3A%2F%2Fcdn…mp4%3Ftoken%3D…)는
    // 상대 주소로 오인돼 엉뚱한 곳을 요청하고 서명 쿼리도 잃는다. 풀어서 쓴다.
    // 다른 주소의 쿼리 값으로 묻힌 경우(?url=https%3A…)는 뒤의 리터럴 &가 바깥
    // 파라미터라 거기서 끊고, 값 전체가 인코딩 주소면 리터럴 &도 안쪽 구분자로 둔다
    const encAt = s0.search(/https?%3a%2f%2f/i);
    if (encAt >= 0) {
      try {
        s0 = decodeURIComponent(encAt ? s0.slice(encAt).split(/[&#]/)[0] : s0)
          .split(/[\s"'<>]/)[0];
      } catch {}
    }
    let u;
    // #t=10 같은 프래그먼트는 서버로 전송되지 않아 같은 파일인데도 주소가 달라
    // 중복 후보로 표시되고 두 번 받을 수 있다. 떼어 같은 후보로 합친다
    // (프래그먼트 안에만 확장자가 있는 주소는 서버가 그 파일을 주지 않으므로 후보가 아니다)
    // 상대 주소는 그 주소가 적힌 문서 기준으로 푼다. <base href>가 있거나 같은 출처
    // iframe(다른 경로) 안의 data-*·스크립트 주소면 location.href 기준으로는 엉뚱한
    // 곳을 요청해 멀쩡한 후보가 확인 단계에서 숨겨진다 (el.src 같은 절대 주소는 그대로)
    try { const xu = new URL(s0, base || doc.baseURI || location.href);
      // javascript:…mp4 같은 가짜 주소는 받을 파일이 없는데 후보로 잡혀, 하나뿐이면
      // 자동 시작까지 해 실패로 끝난다 (이미지 추출 addUrl과 같은 기준).
      // blob:은 MSE 버퍼라 받아도 파일이 되지 않으므로 영상 후보에선 제외한다
      // (이미지 blob은 실제 이미지 파일이라 addUrl에선 그대로 둔다)
      if (/^(?:javascript|vbscript|data|about|chrome|blob):$/.test(xu.protocol)) return;
      xu.hash = ""; u = xu.href; } catch { return; }
    // .divx·.rmvb·.m2v 직접 파일도 후보 탐지·스크립트 스캔·저장 확장자·probe 형식·세그먼트 확장자까지 같은 목록으로 본다
    const m = u.match(new RegExp("\\.(" + VID_EXT + ")(?:[/?#&;]|$)", "i")); // ?file=video.mp4&token=… 쿼리 안 확장자 뒤 &나 /video.mp4/추가경로 뒤 경로가 와도 후보로
    // /watch?id=…처럼 확장자 없는 주소도 video 요소에 실제로 걸려 있거나 type으로
    // 종류가 적혀 있으면 영상이다. 확장자만 보면 그런 페이지는 후보가 없어 놓친다
    // (종류를 모르는 출처는 기존대로 확장자가 있어야 후보가 된다)
    if (!m && !known) return;
    // type 표기(application/x-mpegURL 등, known 끝의 !)는 확장자보다 확실하다.
    // 플레이리스트를 /stream.mp4처럼 뭉뚱그린 경로로 주는 서버는 확장자만 보면
    // FILE로 받아 플레이리스트 텍스트를 영상 파일로 저장하려다 실패한다.
    // 반대로 video 요소라는 이유만으로 붙인 FILE(! 없음)은 .m3u8 확장자를 이기지 않는다
    const exp = !!(known && known.endsWith("!"));
    const type = exp ? known.slice(0, -1)
      : m ? (m[1].toLowerCase() === "m3u8" ? "HLS" : m[1].toLowerCase() === "mpd" ? "DASH" : "FILE") : known.replace("?", "");
    // 확실한 후보만 보여준다(사용자 결정): type 표기, 실제 재생 중인 video 요소,
    // 경로에 확장자가 있는 주소는 확실하고, 확장자 없는 메타 표기(FILE?)나
    // 쿼리 속 확장자만으로는 확실하지 않다. 확실한 후보가 있으면 나머지는 숨긴다
    let sure = exp || known === "FILE";
    try { sure = sure || new RegExp("\\.(?:" + VID_EXT + ")$", "i").test(new URL(u).pathname); } catch {}
    let s = score + (type === "FILE" ? 0 : 20);
    const low = u.toLowerCase();
    if (/master|playlist|index|main|stream/.test(low)) s += 8;
    const isAd = /(?:^|[^a-z0-9])ad[sx]?[._/-]|preview|trailer|sample|thumb|teaser|promo|banner|logo|icon|sprite|doubleclick|googlesyndication|adservice/.test(low);
    if (isAd) s -= 35;
    // 1440·2k만 가점이 없으면 같은 영상의 720 후보보다 아래로 밀려 최고 화질이 아니게 되고,
    // 480·540은 저화질 감점이 없어 표기 없는 원본 후보보다 앞에 설 수 있다 (1440이 144 감점에 걸리지 않게 경계 유지).
    // 4320·8k도 같은 이유로 가점을, 576도 저화질 감점을 준다. 숫자 뒤에 붙은 표기(5760x3240의
    // 240, 1720의 720)는 해상도 표기가 아니므로 숫자 앞자리부터 봐야 엉뚱한 가점·감점이 안 붙는다
    if (/(?:^|[^\d])(?:1080|720|1440|2160|4320|2k|4k|8k)/.test(low)) s += 4;
    if (/(?:^|[^\d])(576|540|480|360|240|144)p?\b/.test(low)) s -= 6;
    try { if (new URL(u).host === location.host) s += 3; } catch {}
    const prev = cand.get(u);
    // 같은 주소가 먼저 확장자 기준(FILE)으로 높은 점수로 들어와 있어도, 뒤늦게 온
    // type 표기가 종류를 바로잡아야 한다. 반대로 표기로 정해진 종류는 점수 높은
    // 확장자 기준 수집이 덮지 못하게 한다 (점수는 높은 쪽을 유지)
    if (!prev || (exp && !prev.exp) || (sure && !prev.sure && (exp || !prev.exp)) || (exp === !!prev.exp && prev.score < s))
      cand.set(u, { u, type, score: prev ? Math.max(prev.score, s) : s, ad: isAd, exp, sure: sure || !!(prev && prev.sure) });
  };
  const scanText = (txt, score, base) => {
    if (!txt) return;
    const clean = txt
      // 스크립트는 raw text라 HTML 엔티티가 풀리지 않는다. &#47;·&#x2F;·&quot;로
      // 적힌 주소는 구분자가 엔티티인 채라 통째로 놓치거나 꼬리가 붙는다.
      // 주소 구분자 문자만 한 번 풀고, &amp;보다 먼저 풀어 이중 인코딩은 건드리지 않는다
      .replace(/&#(x[0-9a-f]+|\d+);/gi, (e, b) => {
        const ch = String.fromCharCode(parseInt(b[0].toLowerCase() === "x" ? b.slice(1) : b, b[0].toLowerCase() === "x" ? 16 : 10));
        return "/:?&=#\"'<>".includes(ch) ? ch : e;
      })
      .replace(/&quot;/gi, '"').replace(/&apos;/gi, "'")
      .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
      .replace(/&amp;/g, "&")
      .replace(/\\\//g, "/")
      .replace(/\\u0026/gi, "&")
      .replace(/\\u003d/gi, "=")
      .replace(/\\u002f/gi, "/") // JSON에서 \/ 대신 \u002f·\u003a·\u003f로 이스케이프된 URL도 탐지 (서명 쿼리까지)
      .replace(/\\u003a/gi, ":")
      .replace(/\\u003f/gi, "?")
      // JS 문자열의 \x2f·\x3a·\x26 같은 16진수 이스케이프로 적힌 주소도 구분자만 풀어 탐지한다
      // (구분자 아닌 \xNN은 주소 일부가 아니므로 그대로 둔다)
      .replace(/\\x(2f|3a|3f|26|3d)/gi, (e, h) => String.fromCharCode(parseInt(h, 16)));
    // 확장자가 쿼리 안에 있으면(?file=video.mp4&token=…) 뒤의 &서명까지, 확장자 뒤에 /추가경로가 붙으면 그 경로·쿼리까지 포함해야 404가 안 난다.
    // 주소 전체가 인코딩된 경우의 %3F·%26 뒤 서명 쿼리도 마찬가지라 함께 포함한다.
    // 확장자 뒤에 글자·숫자가 바로 붙으면(.asfx·.mp4x) 그 확장자로 잘라 없는 후보를 만들지 않는다
    (clean.match(new RegExp("[^\\s\"'<>\\\\]+?\\.(?:" + VID_EXT + ")(?![a-z0-9])(?:(?:[/?#&]|%3f|%26)[^\\s\"'<>\\\\]*)?", "gi")) || [])
      .forEach((u) => addCand(u, score, null, base));
  };
  const scanRoot = (root, baseScore, depth = 0) => {
    // 섀도우 루트는 baseURI가 없어 호스트 문서 기준으로, iframe 문서는 그 문서 기준으로
    const base = root.baseURI || root.host?.ownerDocument?.baseURI || location.href;
    // 플레이어 껍데기에만 적히는 data-* 이름 변형(data-video-src·data-mp4·data-m3u8 등)도
    // 같은 목록으로 본다. 목록이 갈라지면 한쪽에만 있는 이름은 통째로 놓친다
    const dataAttrs = ["data-src", "data-url", "data-video", "data-video-src", "data-hls",
      "data-stream", "data-file", "data-mp4", "data-m3u8", "data-playlist", "data-manifest", "data-dash"];
    // type 표기(application/x-mpegURL·video/webm 등)로 종류를 읽는다.
    // 후보 확인(probe)은 application/x-matroska·x-mov·vnd.ms-asf처럼 video/가 아닌
    // 이름도 파일로 통과시키는데 여기서 video/*·application/mp4만 믿으면, 확장자 없는
    // 링크·og:video:type·JSON-LD encodingFormat 후보가 통째로 빠진다 (probe와 같은 목록,
    // octet-stream 같은 뭉뚱그린 형식은 종류를 알려주지 않아 그대로 제외).
    // encodingFormat에 "HLS"만 적는 경우도 mpegURL 표기와 같은 기준으로 본다.
    // "m3u8"·"mpd"·".mp4"처럼 확장자 이름만 적는 경우도 마찬가지다. 안 그러면
    // 확장자 없는 플레이리스트 주소가 FILE로 받아져 텍스트를 저장하려다 실패하고,
    // og:video:type이 "mp4"뿐이면 확장자 없는 og 후보가 통째로 빠진다
    // (파일 확장자 목록은 FILE_EXT와 같은 목록, audio/mp4처럼 슬래시 뒤 이름은 안 본다)
    // "mp4,webm"·"application/octet-stream,video/mp4"처럼 쉼표로 이은 목록도 같은
    // 기준으로 본다. 쉼표 뒤 공백이 없거나 뭉뚱그린 형식이 앞에 있으면 영상 표기가
    // 있어도 후보가 통째로 빠진다 (HLS·DASH 표기는 이미 어디에 있어도 읽는다).
    // "\"video/mp4\""·'mp4'·(video/webm)처럼 따옴표·괄호로 감싼 표기도 같은 기준이다
    // (audio/mp4처럼 슬래시 뒤 이름은 감싸도 여전히 안 본다)
    const knownOf = (t) => /mpegurl|\b(?:hls|m3u8)\b/i.test(t || "") ? "HLS!"
      : /dash|\bmpd\b/i.test(t || "") ? "DASH!"
      : /(?:^|[\s,;"'(\[])(?:video\/|application\/(?:x-|vnd\.ms-|vnd\.rn-)?(?:mp4|matroska|quicktime|mov|mkv|m4v|flv|wmv|asf|f4v|avi|mpeg|ogg|ogv|webm|3g2|divx|rmvb|realmedia|m2v|msvideo|m2ts|mts|vob)\b)/i.test(t || "")
        || new RegExp("(?:^|[\\s,;\"'(\\[])\\.?(?:" + FILE_EXT + ")(?=[\\s,;\"')\\]]|$)", "i").test(t || "") ? "FILE!" : null; // !는 type 표기라 확장자보다 우선한다는 표시 (addCand)
    // video/source 태그와 data-* 속성. video 요소나 그 안 source의 주소는
    // 확장자가 없어도 브라우저가 재생하는 미디어라 종류를 아는 것으로 본다
    // (picture source는 이미지라 제외, data-*는 종류를 모르므로 확장자 기준 유지)
    root.querySelectorAll("video,source").forEach((el) => {
      addCand(el.currentSrc || el.src, baseScore + 30,
        knownOf(el.type) || (el.tagName === "VIDEO" || el.parentElement?.tagName === "VIDEO" ? "FILE" : null), base);
      dataAttrs.forEach((a) => addCand(el.getAttribute && el.getAttribute(a), baseScore + 18, null, base));
    });
    // video/source가 아닌 요소의 data-*도 위와 같은 기준으로 본다
    root.querySelectorAll(dataAttrs.map((a) => `[${a}]`).join(","))
      .forEach((el) => dataAttrs.forEach((a) => addCand(el.getAttribute(a), baseScore + 10, null, base)));
    // 미리 불러오기·대체 형식 링크에만 적힌 주소도 후보로 본다. rel은 토큰 목록이라
    // rel="alternate ..."처럼 다른 토큰과 함께 적히면 정확 일치로는 놓친다.
    // 확장자·광고 검사는 addCand가 하므로 as가 fetch여도 영상 확장자일 때만 남고,
    // RSS 같은 대체 링크는 type이 영상 형식이 아니고 확장자도 없어 남지 않는다
    // rel 토큰·as 값도 대문자로 적는 사이트가 있어 이미지 preload와 같은 기준으로 가리지 않는다
    // 옛 공유 규격인 <link rel="video_src">에만 영상 주소를 적는 페이지도 같은 기준으로 본다.
    // 플레이어 주소를 적는 경우도 있어 확장자 없는 주소는 og:video처럼 type 표기가 있을 때만 믿는다
    root.querySelectorAll('link[rel~="preload" i][href],link[rel~="prefetch" i][href],link[rel~="alternate" i][href],link[rel~="video_src" i][href]')
      .forEach((el) => addCand(el.href, baseScore + 15,
        knownOf(el.type) || ((el.as || "").toLowerCase() === "video" ? "FILE?" : null), base)); // as="video"면 확장자 없어도 영상
    // 직접 파일 링크(<a href="…mp4">)는 후보가 하나도 없을 때의 전체 HTML 스캔에서만
    // 잡혀, 다른 후보가 있으면 다운로드 링크를 놓쳤다. 확장자·광고 검사는 addCand가 한다
    // <a type="application/x-mpegURL" href="/stream.mp4">처럼 type이 적힌 링크는
    // og:video:type과 같은 기준으로 종류를 믿는다 (확장자 없는 영상 링크도 수집)
    root.querySelectorAll("a[href]").forEach((el) => addCand(el.href, baseScore + 15, knownOf(el.type), base));
    // 옛 플레이어는 <embed src>·<object data>에만 영상 주소를 적기도 한다.
    // 확장자·광고 검사는 addCand가 하므로 플래시·PDF 같은 비영상은 남지 않는다
    root.querySelectorAll("embed[src]").forEach((el) => addCand(el.src, baseScore + 15, knownOf(el.type), base));
    root.querySelectorAll("object[data]").forEach((el) => addCand(el.data, baseScore + 15, knownOf(el.type), base));
    // og:video / twitter stream 메타. og:*를 name=에, twitter:*를 property=에 적는
    // 사이트도 있어 속성 이름은 가리지 않는다 (제목·대표 이미지 메타도 같은 기준).
    // property·name 값을 OG:VIDEO처럼 대문자로 적는
    // 사이트도 있어 선택자에서 대소문자를 가리지 않는다 (제목·이미지 메타도 같은 기준).
    // og:video는 시청 페이지 주소인 경우도 많아
    // og:video:type이 영상 형식일 때만 확장자 없는 주소를 믿고, twitter stream은
    // 직접 스트림 주소로 정의돼 있어 그대로 믿는다
    const ogKnown = knownOf(metaVal(root.querySelector('meta[property="og:video:type" i],meta[name="og:video:type" i]')));
    root.querySelectorAll(
      'meta[property="og:video" i],meta[name="og:video" i],meta[property="og:video:url" i],meta[name="og:video:url" i],meta[property="og:video:secure_url" i],meta[name="og:video:secure_url" i]'
    ).forEach((el) => addCand(metaVal(el), baseScore + 25, ogKnown, base));
    // twitter stream도 content_type이 따로 적히면 og:video:type과 같은 기준으로 본다.
    // 안 그러면 /stream.mp4 경로로 주는 HLS를 FILE로 받아 플레이리스트를 저장하려다 실패한다
    const twKnown = knownOf(metaVal(root.querySelector('meta[property="twitter:player:stream:content_type" i],meta[name="twitter:player:stream:content_type" i]')));
    root.querySelectorAll('meta[property="twitter:player:stream" i],meta[name="twitter:player:stream" i]')
      .forEach((el) => addCand(metaVal(el), baseScore + 25, twKnown || "FILE?", base));
    // JSON-LD contentUrl은 영상 파일 자체의 주소로 정의돼 있어 확장자가 없어도 믿는다.
    // 스크립트 스캔은 확장자가 있을 때만 잡아 /watch?id=… 형태를 통째로 놓쳤다.
    // embedUrl은 플레이어 페이지 주소라 받지 않는다 (광고 검사는 addCand 기준 유지).
    // contentUrl이 배열이거나 {"@id":주소}·url 필드를 둔 객체 형태인 JSON-LD도 있어 함께 읽고,
    // encodingFormat이 HLS/DASH라고 적혀 있으면 /stream.mp4 경로라도 그 종류를 믿는다
    // (og:video:type·twitter stream과 같은 기준)
    // type에 charset 같은 파라미터가 붙거나 대문자로 적힌 JSON-LD도 같은 것으로 본다 (제목 쪽도 동일)
    root.querySelectorAll('script[type*="ld+json" i]').forEach((el) => {
      try {
        const walk = (v) => {
          if (!v || typeof v !== "object") return;
          // encodingFormat이 배열이면 첫 값만 보지 않는다. ["video/mp4","application/x-mpegURL"]처럼
          // 뭉뚱그린 표기가 앞에 있으면 플레이리스트를 FILE로 받아 텍스트를 저장하려다 실패한다
          const known = knownOf(Array.isArray(v.encodingFormat) ? v.encodingFormat.join(" ") : v.encodingFormat) || "FILE?";
          // 중첩된 대표 이미지(ImageObject)까지 재귀하므로 이미지·오디오 객체의
          // contentUrl과, contentUrl 값 자체가 그런 객체인 경우는 영상에서 뺀다
          if (!ldNonVideo(v)) for (const cu of Array.isArray(v.contentUrl) ? v.contentUrl : [v.contentUrl])
            if (!(cu && typeof cu === "object" && ldNonVideo(cu)))
              addCand(ldUrl(cu), baseScore + 22, known, base);
          Object.values(v).forEach(walk);
        };
        walk(JSON.parse(el.textContent));
      } catch {}
    });
    // 마이크로데이터 contentUrl(<meta itemprop="contentUrl" content=…>)도 JSON-LD와
    // (itemprop은 토큰 목록이라 다른 이름과 함께 적혀도 잡히게 ~=로 본다)
    // 같은 정의라 확장자가 없어도 믿는다. JSON-LD만 보면 마이크로데이터로만 적은
    // 페이지는 /watch?id=… 형태를 통째로 놓친다 (embedUrl은 플레이어 페이지라 제외).
    // 같은 itemscope 안의 encodingFormat도 JSON-LD와 같은 기준으로 본다. 안 그러면
    // /stream.mp4 경로로 주는 HLS를 FILE로 받아 플레이리스트를 저장하려다 실패하고,
    // 확장자 없는 HLS는 확실하지 않은 후보로 숨겨질 수 있다 (중첩 itemscope의
    // encodingFormat은 다른 객체의 것이라 제외, 여러 개면 JSON-LD 배열처럼 함께 본다)
    // RDFa(property="contentUrl"·typeof="VideoObject")도 마이크로데이터와 같은
    // schema.org 정의라 같은 기준으로 본다. 안 그러면 RDFa로만 적은 페이지는
    // 확장자 없는 주소를 통째로 놓치고, encodingFormat의 HLS 표기도 못 읽는다
    // (schema: 접두사 표기 포함, 중첩 typeof·itemscope의 encodingFormat은 제외)
    const microKnown = (el) => {
      const scope = el.closest?.("[itemscope],[typeof]") || el.parentElement;
      if (!scope?.querySelectorAll) return "FILE?";
      const vals = [...scope.querySelectorAll('[itemprop~="encodingFormat" i],[property~="encodingFormat" i],[property~="schema:encodingFormat" i]')]
        .filter((e) => !e.closest?.("[itemscope],[typeof]") || e.closest("[itemscope],[typeof]") === scope)
        .map((e) => e.getAttribute?.("content") || e.getAttribute?.("value") || e.textContent || "");
      const enc = vals.join(" ");
      // JSON-LD와 같은 기준: encodingFormat이 image/*·audio/*면 종류 표기
      // (itemtype·typeof)가 없어도 대표 이미지·오디오라 영상에서 뺀다
      // (VideoObject로 적힌 경우는 아래에서 유지, 중첩 범위 것은 위에서 제외)
      if (/(?:^|[\s,;"'(\[])(?:image|audio)\//i.test(enc)) return null; // 따옴표·괄호로 감싼 표기도 JSON-LD와 같은 기준
      return knownOf(enc) || "FILE?";
    };
    // RDFa는 주소 값을 resource=에, object는 data=에 적기도 해 그 표기만 있는
    // 페이지는 contentUrl을 통째로 놓친다 (기존 content·value·href·src 우선순위 유지)
    root.querySelectorAll('[itemprop~="contentUrl" i],[property~="contentUrl" i],[property~="schema:contentUrl" i]').forEach((el) => {
      // JSON-LD와 같은 기준: ImageObject·AudioObject 범위 안의 contentUrl은
      // 대표 이미지·오디오라 영상 후보에서 뺀다 (VideoObject로 적혔으면 유지)
      const scope = el.closest?.("[itemscope],[typeof]");
      const types = (scope?.getAttribute?.("itemtype") || "") + " " + (scope?.getAttribute?.("typeof") || "");
      if (!/videoobject/i.test(types) && /(?:imageobject|audioobject|photograph)/i.test(types)) return;
      const known = microKnown(el);
      if (!known && !/videoobject/i.test(types)) return; // encodingFormat이 이미지·오디오
      addCand(schemaUrl(el), baseScore + 22, known || "FILE?", base);
    });
    // 스크립트 안의 URL
    root.querySelectorAll("script").forEach((el) => scanText(el.textContent, baseScore + 12, base));
    // 섀도우 DOM: 커스텀 요소(my-player 등)는 div·section 선택자에 안 걸려 통째로
    // 놓쳤고, 안쪽도 video/source만 봐서 data-*·링크·스크립트 주소를 놓쳤다.
    // 모든 요소에서 shadowRoot를 확인하고 같은 기준으로 재귀 수집한다(깊이 상한으로 폭주 방지)
    if (depth < 3) root.querySelectorAll("*").forEach((el) => {
      if (el.shadowRoot) scanRoot(el.shadowRoot, baseScore - 2, depth + 1);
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
    // 3) 같은 출처 iframe 내부. 플레이어 껍데기 iframe 안에 실제 플레이어 iframe이
    // 또 들어 있는 경우 첫 겹만 보면 안쪽 영상을 통째로 놓치므로 겹쳐서 본다
    // (깊이 상한과 방문 기록으로 서로를 가리키는 프레임에서 맴돌지 않게)
    const seenFrames = new Set([doc]);
    const scanFrames = (rootDoc, score, depth) => {
      if (depth >= 3) return;
      rootDoc.querySelectorAll("iframe").forEach((fr) => {
        try {
          const inner = fr.contentDocument;
          if (!inner || seenFrames.has(inner)) return;
          seenFrames.add(inner);
          scanRoot(inner, score);
          scanFrames(inner, score - 2, depth + 1);
        } catch {} // 교차 출처는 접근 불가
      });
    };
    scanFrames(doc, 35, 0);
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
      "position:fixed!important;top:72px;top:max(72px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);" +
      "z-index:2147483647;background:" + (dark ? "rgba(28,28,30," : "rgba(250,250,252,") + bgAlpha + ");color:" + (dark ? "#f5f5f7" : "#1c1c1e") + ";border-radius:16px;cursor:pointer;" +
      "-webkit-backdrop-filter:" + panelBlur + ";backdrop-filter:" + panelBlur + ";" + // 본 패널과 같은 유리 재질 (투명도 줄이기 설정도 함께 따름)
      "padding:14px 18px;font:15px system-ui,sans-serif;-webkit-text-size-adjust:100%;text-size-adjust:100%;box-shadow:0 12px 40px rgba(0,0,0,.28);" +
      "max-width:calc(100% - 24px);box-sizing:border-box;text-align:center";
    searching.style.maxWidth = panelMaxW;
    searching.style.left = panelLeft;
    searching.style.colorScheme = dark ? "dark" : "light"; // 본 패널과 같은 사이트 테마
    searching.lang = "ko"; // 페이지 언어와 달라도 한국어 UI로 읽히게
    searching.setAttribute("role", "button"); // 눌러서 취소하는 요소라 스크린리더에도 버튼으로 읽히게 (status는 누를 수 있는 것으로 안 읽힘)
    searching.setAttribute("aria-live", "polite"); // 버튼으로 바꿔도 탐색 중 안내는 그대로 읽히게
    doc.documentElement.append(searching);
    searching.textContent = "동영상 탐색 중… 재생을 시작해 보세요 · 눌러서 취소"; // DOM에 붙인 뒤 텍스트를 넣어야 라이브 영역으로 읽히는 기기가 있음
    let cancelled = false;
    searching.onclick = () => { cancelled = true; searching.remove(); };
    searching.tabIndex = 0; // div 표시도 키보드로 취소 가능하게 (행 선택과 같은 기준, 포커스는 뺏지 않음)
    // 섀도우 밖 요소라 패널 안 :focus-visible 규칙이 닿지 않고 사이트 CSS가 윤곽을 지울 수 있어 직접 표시 (마우스 포커스에는 안 그림)
    searching.onfocus = () => { if (searching.matches(":focus-visible")) { searching.style.outline = "2px solid " + (dark ? "#0a84ff" : "#007aff"); searching.style.outlineOffset = "2px"; } };
    searching.onblur = () => { searching.style.outline = ""; searching.style.outlineOffset = ""; };
    searching.onkeydown = (e) => {
      if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Enter" || e.key === " " || e.key === "Escape") { e.preventDefault(); searching.click(); }
    };
    const deadline = Date.now() + 1200; // 이미지 전용 페이지에서 오래 기다리지 않게
    while (!cand.size && !cancelled && Date.now() < deadline) {
      await sleep(500);
      if (!cancelled) collect();
    }
    searching.remove();
    if (cancelled) return;
  }
  const allCands = [...cand.values()].sort((a, b) => b.score - a.score);
  const nonAd = allCands.filter((c) => !c.ad); // 광고·프리뷰 후보 제외 (전부 광고여도 표시하지 않음, 빈 목록은 이미지 추출 흐름으로)
  const sureList = nonAd.some((c) => c.sure) ? nonAd.filter((c) => c.sure) : nonAd; // 확실한 후보가 있으면 덜 확실한 건 숨긴다
  // 같은 영상은 한 줄로: 같은 폴더의 마스터/화질별 목록, 쿼리만 다른 주소는 점수 높은 것만 남긴다
  const seenKey = new Set();
  const list = sureList.filter((c) => {
    let key = c.u;
    try {
      const p = new URL(c.u);
      const dir = p.pathname.replace(/\/(?:(?:144|240|360|480|540|720|1080|1440|2160)p?|\d{3,4}p|hd|sd|uhd|fhd)(?=\/|$)/gi, "");
      let stem = (dir.split("/").pop() || "").replace(/\.[^.]+$/, "").replace(/[-_](?:(?:144|240|360|480|540|720|1080|1440|2160)p?|\d{3,4}p|hd|sd|uhd|fhd)$/i, ""); // 숫자 ID(movie123)는 화질 표기가 아니라 자르지 않는다
      if (/^(?:master|playlist|index|chunklist.*|variant.*|stream.*|video|media)$/i.test(stem)) stem = ""; // 흔한 목록 이름은 같은 영상으로 본다
      key = p.origin + dir.replace(/\/[^/]*$/, "/") + stem + "|" + c.type;
    } catch {}
    if (seenKey.has(key)) return false;
    seenKey.add(key);
    return true;
  });

  // ================= 제목 찾기 =================
  const titles = new Map();
  const BAD = [
    /^\d{1,2}:\d{2}(:\d{2})?$/,                       // 재생 시간 05:09
    /^[\d.,\s]+$/,                                     // 숫자만
    /^[^\p{L}\p{N}]+$/u,                                // 기호·이모지·보이지 않는 문자만 (파일명이 될 수 없음)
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
    if (t.length < 3) return;
    // 100자를 넘는 제목(긴 og:title·h1 등)을 통째로 버리면 엉뚱한 짧은 문구나
    // "video"가 파일명이 된다. 앞부분만 잘라 쓰고, 잘린 끝의 서로게이트는 지운다
    if (t.length > 100) t = t.slice(0, 100).replace(/[\uD800-\uDBFF]$/, "").trim();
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
  const siteName = metaVal(doc.querySelector('meta[property="og:site_name" i],meta[name="og:site_name" i]'));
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
  doc.querySelectorAll('script[type*="ld+json" i]').forEach((el) => {
    try {
      const walk = (v) => {
        if (!v || typeof v !== "object") return;
        const bonus = /VideoObject/i.test(v["@type"] || "") ? 15 : 0;
        // name·headline이 배열이거나 {"@value":제목,"@language":"ko"} 형태인
        // JSON-LD도 있어 문자열만 보면 제목을 통째로 놓친다 (contentUrl과 같은 기준)
        for (const raw of [v.name, v.headline])
          for (const t of Array.isArray(raw) ? raw : [raw]) {
            const str = typeof t === "string" ? t : t && typeof t["@value"] === "string" ? t["@value"] : null;
            if (str) addTitle(stripSite(str), 105 + bonus);
          }
        Object.values(v).forEach(walk);
      };
      walk(JSON.parse(el.textContent));
    } catch {}
  });
  doc.querySelectorAll("script").forEach((el) => {
    // 제목 안에 이스케이프된 따옴표(\")가 있으면 거기서 잘리고, &amp; 같은 HTML
    // 엔티티는 그대로 파일명에 남았다. JSON 문자열로 풀고 엔티티는 한 번만 바꾼다
    const m = el.textContent.match(/"(?:headline|title|name)"\s*:\s*"((?:\\.|[^"\\]){3,300})"/); // 100자 넘는 제목도 잡아 addTitle에서 자른다 (상한이 100이면 긴 제목은 아예 안 잡혔다)
    if (!m) return;
    let t = m[1];
    try { t = JSON.parse('"' + t + '"'); } catch {}
    const ent = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
    addTitle(t.replace(/&(#x?[0-9a-f]+|amp|quot|apos|lt|gt|nbsp);/gi, (e, b) => {
      if (b[0] !== "#") return ent[b.toLowerCase()];
      const hex = b[1] === "x" || b[1] === "X";
      const cp = parseInt(b.slice(hex ? 2 : 1), hex ? 16 : 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : e; // 범위 밖 숫자 엔티티는 원본 유지 (던지면 전체가 죽는다)
    }), 90);
  });
  const meta = (sel, score) =>
    doc.querySelectorAll(sel).forEach((el) => addTitle(stripSite(metaVal(el)), score));
  meta('meta[property="og:title" i],meta[name="og:title" i]', 95);
  meta('meta[property="twitter:title" i],meta[name="twitter:title" i]', 92);
  meta('meta[name="title" i]', 85);
  // 마이크로데이터 headline과 RDFa name·headline(property="name"·schema:name)도
  // JSON-LD name·headline과 같은 schema.org 정의라 같은 기준으로 본다. 안 그러면
  // RDFa로만 제목을 적은 페이지는 contentUrl은 읽어도 제목을 통째로 놓쳐
  // 엉뚱한 짧은 문구나 "video"가 파일명이 된다 (contentUrl RDFa와 같은 기준)
  doc.querySelectorAll('[itemprop~="name" i],[itemprop~="headline" i],[property~="name" i],[property~="schema:name" i],[property~="headline" i],[property~="schema:headline" i]').forEach((el) =>
    addTitle(stripSite(el.getAttribute("content") || el.getAttribute("value") || el.textContent), 88));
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
  // 버튼·글자 규격을 한곳에서 정해 화면마다 어긋나지 않게 한다
  const btnCss = "min-height:44px;border-radius:16px;border:0;cursor:pointer;font:inherit;font-weight:600;box-sizing:border-box;padding:0";
  const pillCss = `flex:1;min-height:36px;padding:0 10px;border-radius:18px;border:0;cursor:pointer;font:inherit;font-size:13px;font-weight:600;box-shadow:inset 0 1px 0 rgba(255,255,255,.35);background:${C.accentBg};color:${C.accent};box-sizing:border-box`; // 보조 버튼 하이라이트·굵기 통일
  const iconBtnCss = (right) => `width:44px;height:44px;margin:-6px 0 0 0;border:0;cursor:pointer;position:absolute;right:${right}px;top:0;box-sizing:border-box;padding:0;display:flex;align-items:center;justify-content:center;border-radius:50%`;
  const syncIconBtn = (btn, on, icon, name) => {
    btn.innerHTML = icon(on);
    btn.style.background = on ? `radial-gradient(circle,${C.accentBg} 0 16px,transparent 16px)` : "transparent";
    btn.style.color = on ? C.accent : C.sub;
    btn.style.opacity = on ? "1" : ".45"; // 비활성 투명도 통일
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.setAttribute("aria-label", on ? `${name} 끄기` : `${name} 켜기`);
    btn.title = on ? `${name} 켜짐` : `${name} 꺼짐`;
  };
  const wrapCss = "display:block;max-width:100%;overflow-wrap:break-word;word-break:break-word;box-sizing:border-box";
  const rowTitleCss = wrapCss + ";font-size:13px;font-weight:600;padding-right:28px"; // 받음 아이콘(오른쪽 6px+20px)과 제목이 겹치지 않게
  const rowSmallCss = wrapCss + `;font-size:11px;color:${C.sub}`;
  const checkCss = (vis) => `position:absolute;left:4px;top:2px;z-index:1;width:20px;text-align:center;color:${C.accent};font-weight:700;visibility:${vis};box-sizing:border-box;text-shadow:0 1px 3px rgba(0,0,0,.5)`;
  const trackCss = `height:6px;border-radius:3px;background:${C.track};overflow:hidden;box-sizing:border-box`;
  const barCss = `display:block;height:100%;width:0;background:${C.accent};border-radius:3px;box-sizing:border-box;transition:width .15s linear`; // 진행 바가 뚝뚝 끊기지 않게
  const panel = doc.createElement("div");
  panel.id = "_v";
  panel.lang = "ko"; // 섀도우 DOM 안 한국어 UI가 페이지 언어로 읽히지 않게
  panel.style.cssText =
    "position:fixed!important;top:72px;top:max(72px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);" +
    "width:min(560px,calc(100% - 24px));max-height:calc(100vh - 24px);" +
    "max-height:calc(100dvh - max(24px,env(safe-area-inset-top) + 12px));overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable;" + // safe-area만큼 top이 내려가도 패널 아래쪽이 화면 밖으로 밀리지 않게
    "margin:0;padding:0;border:0!important;background:transparent!important;border-radius:30px;box-shadow:0 18px 50px rgba(0,0,0,.32)!important;z-index:2147483647;box-sizing:border-box;contain:layout style"; // inset:auto를 넣으면 앞의 top/left가 덮여 패널이 화면 밖으로 밀린다. contain:paint는 카드 그림자를 사각형으로 잘라낸다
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
    `box-shadow:inset 0 1px 0 rgba(255,255,255,${dark ? ".28" : ".65"}),inset 0 -1px 0 rgba(255,255,255,${dark ? ".08" : ".25"}),inset 1px 0 0 rgba(255,255,255,${dark ? ".10" : ".35"})`);
  // 인라인 스타일로는 못 거는 상태 규칙만 섀도우 스타일로: 탭 하이라이트·더블탭 줌 지연·길게 눌러 텍스트 선택/썸네일 드래그 간섭 제거, 키보드 포커스 링 보장, 비활성 버튼은 클릭 커서 제거, 인쇄 시 패널 숨김
  card.className = "glass";
  root.append(el("style", null,
    `:host{background:transparent!important;border:0!important}@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}@media print{:host{display:none!important}}button{-webkit-tap-highlight-color:transparent;touch-action:manipulation;user-select:none}button img{pointer-events:none}button:focus-visible,[role="checkbox"]:focus-visible{outline:2px solid ${C.accent};outline-offset:2px}button:disabled{cursor:default!important}` +
    `.glass::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:linear-gradient(115deg,rgba(255,255,255,${dark ? ".22" : ".55"}) 0%,rgba(255,255,255,0) 28%,rgba(255,255,255,0) 72%,rgba(255,255,255,${dark ? ".10" : ".30"}) 100%)}` +
    `.glass::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:inset 0 0 0 .5px rgba(255,255,255,${dark ? ".35" : ".7"}),inset 0 12px 24px -12px rgba(255,255,255,${dark ? ".35" : ".8"}),inset 0 -12px 24px -16px rgba(255,255,255,${dark ? ".18" : ".45"})}`), card);

  const head = el("div", "position:relative;box-sizing:border-box;padding-right:126px;min-height:32px;touch-action:none;cursor:grab;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none"); // 드래그 중 제목 글자가 선택되거나 길게 눌러 복사 메뉴가 뜨지 않게
  // 드래그한 패널은 left/top이 px로 고정돼 회전·창 축소 뒤 화면 밖에 남아 ✕를 못 누를 수 있다.
  // 안 옮긴 패널(transform으로 가운데 정렬)은 건드리지 않고, 옮긴 패널만 드래그와 같은 경계로 끌어온다
  const clampPanel = () => {
    if (panel.style.transform !== "none") return;
    const r = panel.getBoundingClientRect();
    panel.style.left = Math.min(Math.max(0, r.left), Math.max(0, innerWidth - r.width)) + "px";
    panel.style.top = Math.min(Math.max(0, r.top), Math.max(0, innerHeight - 60)) + "px";
  };
  let dragId = null; // 드래그 중인 포인터 하나만 따라간다 (다른 손가락·오른쪽 클릭이 패널을 튀게 하지 않게)
  head.addEventListener("pointerdown", (e) => { // 제목 영역 드래그로 패널 이동
    if (dragId !== null || e.button !== 0) return; // 이미 드래그 중이거나 주 버튼이 아니면 무시 (터치·펜도 button 0)
    if (e.target === closeBtn || e.target.closest?.("#_dl_vib,#_dl_snd")) return;
    dragId = e.pointerId;
    const r = panel.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    panel.style.transform = "none";
    panel.style.left = r.left + "px";
    panel.style.top = r.top + "px";
    try { head.setPointerCapture(e.pointerId); } catch { dragId = null; return; } // 캡처 실패 시 dragId가 남아 이후 드래그가 영원히 막힌다
    const move = (ev) => {
      if (ev.pointerId !== dragId) return;
      panel.style.left = Math.min(Math.max(0, ev.clientX - dx), Math.max(0, innerWidth - r.width)) + "px";
      panel.style.top = Math.min(Math.max(0, ev.clientY - dy), Math.max(0, innerHeight - 60)) + "px";
    };
    // pointercancel(터치 중단·브라우저 제스처 가로채기)도 up과 같이 정리하지 않으면
    // move 리스너가 남아 누르지 않은 포인터 움직임에도 패널이 따라다닌다
    const up = (ev) => {
      if (ev.pointerId !== dragId) return; // 다른 포인터를 떼도 드래그는 계속
      dragId = null;
      head.removeEventListener("pointermove", move); head.removeEventListener("pointerup", up); head.removeEventListener("pointercancel", up); head.removeEventListener("lostpointercapture", up);
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
    head.addEventListener("pointercancel", up);
    head.addEventListener("lostpointercapture", up); // 캡처만 풀리고 up/cancel이 안 와도 드래그 상태가 남지 않게
  });
  const titleBox = el("div", "flex:1;min-width:0;box-sizing:border-box");
  const ttl = el("div",
    "font-size:17px;font-weight:600;letter-spacing:-.2px;white-space:normal;overflow-wrap:anywhere;word-break:keep-all;box-sizing:border-box",
    title);
  const sub = el("div", `font-size:13px;color:${C.sub};margin-top:2px;box-sizing:border-box`,
    list.length ? VER : `동영상을 찾지 못했어요 · ${VER}`);
   titleBox.append(ttl, sub);
  const closeBtn = el("button",
    iconBtnCss(0) + `;margin-right:-6px;background:radial-gradient(circle,rgba(120,120,128,.16) 0 16px,transparent 16px);color:${C.sub};font-size:15px`, // 터치 44px(HIG), 보이는 원은 32px 유지
    "✕\uFE0E"); // 텍스트 표시 강제: 기기별 이모지 렌더링 방지 (↓와 같은 처리)
  closeBtn.setAttribute("aria-label", "닫기");
  head.append(titleBox, closeBtn);
  card.append(head);

  const listEl = el("div",
    "margin:8px 0 0;display:flex;flex-direction:column;gap:4px !important;max-height:38vh;max-height:38dvh;overflow-y:auto;scrollbar-gutter:stable;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;box-sizing:border-box"); // 목록 높이도 패널처럼 dvh 기준 (vh 폴백 먼저 선언)
  listEl.setAttribute("role", "group"); // 다중 선택 체크박스 묶음 (radiogroup 아님)
  listEl.setAttribute("aria-label", "다운로드 목록");
  card.append(listEl);


  // 받은 기록 (이 사이트 브라우저 저장소)
  // 받은 기록 키는 경로만 보면 /download?id=1과 ?id=2처럼 쿼리로만 구분되는
  // 다른 파일이 같은 기록으로 겹쳐 안 받은 파일도 "받음"으로 뜨고 자동 시작까지
  // 막힌다. 서명·만료·추적 파라미터만 빼고 나머지 쿼리는 순서와 무관하게 넣는다
  // (쿼리가 없거나 서명뿐이면 기존 키와 같아 옛 기록도 그대로 맞는다)
  // 받은 기록 키는 주소 대신 짧은 해시로 저장한다 (20000개여도 300KB 안팎)
  const histHash = (str) => { // cyrb53
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  };
  // 받은 기록은 기본적으로 주소만으로 저장한다 (제목은 넣지 않는다 — 버전마다
  // 제목 추출이 달라 같은 영상 기록이 안 맞는 원인이었다). 추적·만료 쿼리만 빼고
  // 나머지 쿼리는 순서와 무관하게 넣으며, 토큰이 매번 바뀌는 사이트를 위해
  // 쿼리 없는 주소 키도 함께 저장한다
  const histQuery = (x, legacy) => [...x.searchParams].filter(([k]) =>
      !/^(?:utm_)/i.test(k) &&
      !(legacy
        ? /^(?:expires?|exp|fbclid|gclid|token|sig|signature|auth|access_token)$/i.test(k) || /^(?:x-amz-|x-goog-)/i.test(k)
        : /^(?:expires?|exp|fbclid|gclid)$/i.test(k)))
    .sort(([a, av], [b, bv]) => a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0)
    .map(([k, v]) => k + "=" + v).join("&");
  const histKey = (u) => { try { const x = new URL(u);
    const q = histQuery(x, false);
    return histHash(x.host + x.pathname + (q ? "?" + q : "")); } catch { return histHash(u); } };
  // 저장 키는 주소만 (쿼리 포함 + 쿼리 없음)
  const histStoreKeys = (u) => {
    const keys = [histKey(u)];
    try { const x = new URL(u); keys.push(histHash(x.host + x.pathname)); } catch {}
    return [...new Set(keys)];
  };
  // 읽을 때는 옛 버전 기록도 알아본다: 제목 포함 키, 토큰 쿼리를 뺀 옛 키,
  // 마스터/화질별 목록 주소 차이까지 함께 확인한다 (저장은 주소만)
  const histKeys = (u) => {
    const keys = [...histStoreKeys(u)];
    try {
      const x = new URL(u);
      const base = x.host + x.pathname;
      const curQ = histQuery(x, false), legacyQ = histQuery(x, true);
      const dir = x.pathname.replace(/\/(?:(?:144|240|360|480|540|720|1080|1440|2160)p?|\d{3,4}p|hd|sd|uhd|fhd)(?=\/|$)/gi, "");
      let stem = (dir.split("/").pop() || "").replace(/\.[^.]+$/, "").replace(/[-_](?:(?:144|240|360|480|540|720|1080|1440|2160)p?|\d{3,4}p|hd|sd|uhd|fhd)$/i, "");
      if (/^(?:master|playlist|index|chunklist.*|variant.*|stream.*|video|media)$/i.test(stem)) stem = "";
      keys.push(
        histHash(base + (curQ ? "?" + curQ : "") + "|" + title),
        histHash(base + "|" + title),
        histHash(base + (legacyQ ? "?" + legacyQ : "") + "|" + title),
        histHash(x.host + dir.replace(/\/[^/]*$/, "/") + stem + "|" + title),
      );
      if (legacyQ && legacyQ !== curQ) keys.push(histHash(base + "?" + legacyQ));
    } catch {}
    return [...new Set(keys)];
  };
  const histHas = (u) => histKeys(u).some((k) => doneHist.has(k));
  // FILE 확장자는 경로 끝을 먼저 본다. 주소 전체에서 찾으면 .webm 파일도 서명 쿼리의 file=video.mp4 때문에 .mp4로 저장된다.
  // 경로에 확장자가 없을 때만 쿼리·해시의 확장자를 쓴다 (/download?file=video.webm 형태)
  const fileExt = (u) => {
    const [path, ...rest] = u.split(/[?#]/);
    return ((path.match(new RegExp("\\.(" + FILE_EXT + ")(?:/.*)?$", "i")) ||
      rest.join("?").match(new RegExp("\\.(" + FILE_EXT + ")(?:[&#;/]|$)", "i")) || [, "mp4"])[1]).toLowerCase();
  };
  const doneHist = (() => { try {
    const raw = localStorage.getItem("_dl_done") || "";
    const v = raw.startsWith("[") ? JSON.parse(raw) : raw.split("\n").filter(Boolean);
    // 옛 기록(주소 그대로)은 해시로 바꿔 새 키와 맞춘다 (호스트 없는 옛 키는 맞지 않을 수 있다)
    return new Set((Array.isArray(v) ? v : []).filter((k) => typeof k === "string" && k)
      .map((k) => k.includes("/") ? histHash(k) : k).slice(-20000)); // Set 자체도 20000 상한
  } catch { return new Set(); } })();
  // 받은 기록은 최대 20000개. 저장 공간이 모자라면 절반씩 줄여 다시 저장한다
  // (그냥 실패하면 기록 전체가 저장되지 않아 전부 "안 받음"으로 돌아간다)
  const saveHist = () => {
    while (doneHist.size > 20000) doneHist.delete(doneHist.values().next().value); // 저장본만이 아니라 Set 자체도 상한 유지 (오래된 것부터)
    let arr = [...doneHist];
    for (;;) {
      try { localStorage.setItem("_dl_done", arr.join("\n")); return; } // JSON 장식 없이 줄바꿈으로만 잇는다
      catch { if (arr.length <= 100) return; arr = arr.slice(-Math.floor(arr.length / 2)); }
    }
  };
  // 받음 표시는 아이콘으로만, 안 받은 항목은 아무것도 표시하지 않는다
  const doneIcon = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="filter:drop-shadow(0 1px 3px rgba(0,0,0,.45))"><circle cx="12" cy="12" r="10" fill="#30d158" stroke="rgba(255,255,255,.85)" stroke-width="1.4"/><path d="M8 12.5l2.6 2.6L16 9.5"/></svg>`;
  // 다운로드가 완료되면 바로 기록하고 항목에 받음 아이콘을 띄운다
  const markDone = (u, doneEl) => {
    try { histStoreKeys(u).forEach((k) => { doneHist.delete(k); doneHist.add(k); }); saveHist(); } catch {}
    if (doneEl) { doneEl.innerHTML = doneIcon; doneEl.setAttribute("aria-label", "다운로드 받음"); }
  };
  const imgDoneEls = new Map(); // 이미지 주소 -> 받음 표시 요소
  const makeDoneEl = (u) => {
    const d = el("span", "position:absolute;right:6px;top:6px;z-index:1;display:flex;box-sizing:border-box");
    if (histHas(u)) { d.innerHTML = doneIcon; d.setAttribute("aria-label", "다운로드 받음"); }
    return d;
  };
  const selected = new Set(list.length === 1 ? [0] : []); // 다중 선택일 땐 미리 선택하지 않음
  const selectedImgs = new Set();
  let imgUrls = [];
  const imgRows = [];
  let syncImgAllBtn = () => {}, syncImgOnlyBtn = () => {};
  const probeOk = list.map(() => true); // 확인 전엔 전부 가능으로 보고, 확인 실패한 후보는 전체 선택에서 뺀다

  // 전체 진행률: 선택된 영상+이미지(+보조 트랙)를 하나의 작업으로 보고
  // 받은 바이트 합 / 예상 총 바이트로 퍼센트를 계산한다 (개수 기준 아님).
  // 예상 용량은 직접 파일·이미지 Content-Length, HLS/DASH는 대역폭×길이 또는
  // 조각 평균으로 추정하고, 끝나면 실제 크기로 보정한다. 퍼센트는 받은 양/전체 양
  // 실제 비율 그대로 표시한다 (예상 용량이 커지면 퍼센트가 내려갈 수 있다).
  // 전부 끝나기 전엔 99%까지만 간다
  let job = null;
  const jobStart = () => { job = { items: new Map(), samples: [], shown: 0, label: "" }; etaSmooth = 0; };
  const jobEntry = (key) => {
    if (!job) jobStart();
    if (!job.items.has(key)) job.items.set(key, { est: 0, got: 0, done: false, exact: false });
    return job.items.get(key);
  };
  const jobAdd = (key, est = 0, exact = false) => {
    const e = jobEntry(key);
    // 대역폭×길이가 넘쳐 Infinity가 되면 퍼센트가 0에 붙고 "InfinityGB"로 표시된다.
    // jobEst와 같은 기준으로 버리고 조각 평균·크기 확인 추정으로 진행한다
    if (est > 0 && Number.isFinite(est) && !e.done) { e.est = Math.max(est, e.got); if (exact) e.exact = true; }
    return e;
  };
  const jobEst = (key, est, exact = false) => { // 추정 갱신 (줄어들 수도 있음: 조각 평균이 안정되면 분모도 안정)
    if (!est || !Number.isFinite(est)) return;
    const e = jobEntry(key);
    if (e.done) return;
    e.est = Math.max(est, e.got);
    if (exact) e.exact = true;
  };
  const jobSetGot = (key, bytes) => { const e = jobEntry(key); e.got = Math.max(0, bytes); if (e.est && e.got > e.est) e.est = e.got; };
  const jobAddGot = (key, delta) => { const e = jobEntry(key); jobSetGot(key, e.got + delta); };
  const jobDone = (key, actual) => {
    const e = jobEntry(key);
    if (actual != null && Number.isFinite(actual)) e.got = Math.max(0, actual);
    e.est = e.got; e.done = true; e.exact = true; // 실제 크기로 보정
  };
  const jobFail = (key) => { if (job) job.items.delete(key); }; // 실패한 항목은 분모에서 빼고 나머지로 계속 계산
  const jobTotals = () => {
    let got = 0, est = 0, unknown = 0, allDone = !!job && job.items.size > 0, approx = false;
    if (job) {
      // 크기를 모르는 항목이 분모에서 빠지면 퍼센트가 실제보다 크게 보인다.
      // 아는 항목 평균을 임시 예상 용량으로 넣어 분모에 포함한다 (크기가 확인되면 교체)
      let knownSum = 0, knownCnt = 0;
      for (const e of job.items.values()) if (e.est > 0) { knownSum += Math.max(e.est, e.got); knownCnt++; }
      const unknownEst = knownCnt ? knownSum / knownCnt : 0;
      for (const e of job.items.values()) {
        got += e.got;
        est += Math.max(e.est || unknownEst, e.got);
        if (!e.done) { allDone = false; if (!e.est) { unknown++; approx = true; } else if (!e.exact) approx = true; }
      }
    }
    return { got, est, unknown, allDone, approx };
  };
  const jobFrac = () => {
    const { got, est, allDone } = jobTotals();
    if (!est) return null;
    return Math.min(allDone ? 1 : .99, got / est); // 실제 비율 그대로 (전부 끝나기 전엔 100%로 보이지 않게)
  };
  let retryActive = 0, retryTxt = ""; // 재시도 대기 중인 연결 수·문구 (끝나면 바로 지워 진행 문구로 돌아간다)
  const jobReport = (force = false) => {
    // 일시정지 문구 고정 (재개하면 다음 진행에서 갱신). 종료 뒤 늦게 끝난 크기
    // 확인이 완료·취소 최종 문구를 진행 문구로 덮지 않게 실행 중에만 보고한다
    if (!job || !panel._r || panel._paused) return;
    const now = performance.now();
    if (!force && now - job.shown < 150) return;
    job.shown = now;
    const { got, est, unknown, approx } = jobTotals();
    if (job.samples.length && now - job.samples[job.samples.length - 1][0] > 3000) job.samples.length = 0;
    job.samples.push([now, got]);
    while (job.samples.length > 2 && now - job.samples[0][0] > 3000) job.samples.shift();
    const [tOld, bOld] = job.samples[0];
    const speed = now > tOld ? Math.max(0, (got - bOld) / 1048576 / ((now - tOld) / 1000)) : 0;
    const eta = est > got && speed > 0 ? " · " + fmtEta(Math.ceil((est - got) / 1048576 / speed)) : "";
    if (!got && !est) { setStatus(job.label || "준비 중…", 0, false, force); return; } // 크기 확인 전엔 개수 문구만
    const size = est ? `${fmtSize(got)} / ${approx || unknown ? "약 " : ""}${fmtSize(est)}` : fmtSize(got);
    // 한 연결이 재시도 대기 중이어도 다른 연결·이미지는 계속 받으므로, 재시도 문구만
    // 고정하면 "재시도 중인데 퍼센트만 오르는" 상태가 된다. 받은 양·속도를 함께 보여주고
    // 재시도 대기가 끝나면(retryActive 0) 바로 일반 진행 문구로 돌아간다
    const txt = (retryActive > 0 ? retryTxt + " · " : job.label ? job.label + " · " : "") + size + " · " + fmtSpeed(speed) + eta;
    setStatus(txt, jobFrac(), false, force);
  };
  // 직접 파일·이미지 예상 용량: HEAD Content-Length, 안 되면 Range 0-0의 전체 길이.
  // 크기 확인이 다운로드 시작을 늦추거나 실패로 만들면 안 돼 기다리지 않고 뒤에서 채운다
  const sizeCache = new Map();
  let sizeActive = 0; const sizeWait = [];
  const probeSize = (u) => {
    if (sizeCache.has(u)) return sizeCache.get(u);
    const p = (async () => {
      try { // 이미 받은 이미지면 브라우저 기록에서 바로 (추가 요청 없음)
        const en = performance.getEntriesByName?.(u).at(-1);
        if (en && en.encodedBodySize > 0) return en.encodedBodySize;
      } catch {}
      if (/^data:/i.test(u)) return Math.floor(u.length * 3 / 4);
      if (!/^https?:/i.test(u)) return 0;
      if (sizeActive >= 6) await new Promise((r) => sizeWait.push(r)); // 한 번에 6개까지만
      sizeActive++;
      try {
        for (const opts of [{ method: "HEAD" }, { headers: { Range: "bytes=0-0" } }]) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 4000);
          try {
            const r = await fetch(u, { ...opts, signal: ctrl.signal });
            const cr = crParse(r.headers.get("content-range"));
            const cl = clVal(r.headers.get("content-length"));
            try { r.body?.cancel(); } catch {}
            if (cr && cr[2] > 0) return cr[2];
            if (r.ok && cl > 0 && !(opts.headers && r.status === 206)) return cl; // Range 206의 길이는 1바이트뿐
          } catch {} finally { clearTimeout(timer); }
        }
        return 0;
      } finally { sizeActive--; sizeWait.shift()?.(); }
    })();
    sizeCache.set(u, p);
    return p;
  };
  const jobAddSized = (key, u) => { // 크기 확인을 뒤에서 채워 넣는다 (실패하면 추정/보정으로 진행)
    jobAdd(key);
    return probeSize(u).then((n) => { if (n > 0 && job && job.items.has(key)) { jobEst(key, n, true); jobReport(); } }).catch(() => {});
  };
  // 다운로드 시작 전에 크기 확인을 최대한 채워 분모가 처음부터 전체 용량에 가깝게 한다.
  // 오래 걸리면 기다리지 않고 시작한다 (남은 확인은 뒤에서 계속 채워진다)
  const jobPrefill = (waits) => waits.length
    ? Promise.race([Promise.allSettled(waits), sleep(1500)]) : Promise.resolve();
  const thumbCss = "width:112px;height:50px;border-radius:8px;flex:none;box-sizing:border-box";
  const phCss = thumbCss + `;display:flex;align-items:center;justify-content:center;background:rgba(120,120,128,.25);color:${C.sub};font-size:16px`; // ▶ 자리표시 규격 통일
  const rowCssOf = (on) =>
    "font:inherit;position:relative;display:grid;grid-template-columns:112px minmax(0,1fr);align-items:center;column-gap:6px;text-align:left;min-height:60px;flex:none;padding:5px;border-radius:12px;font-size:13px;line-height:1.35;" +
    `border:0;cursor:pointer;width:100%;box-sizing:border-box;color:${C.text};` + // font:inherit가 뒤에 오면 font-size·line-height를 덮는다
    `background:${on ? C.accentBg : C.row};box-shadow:${on ? `inset 0 0 0 1.5px ${C.accent},` : ""}inset 0 1px 0 rgba(255,255,255,${dark ? ".14" : ".5"})` +
    (forcedColors && on ? ";outline:2px solid Highlight;outline-offset:-2px" : ""); // 고대비에선 box-shadow가 사라져 선택 테두리를 outline으로 유지 (✓도 병행)
  const rowCssCache = [rowCssOf(false), rowCssOf(true)];
  const rowCss = (on) => rowCssCache[on ? 1 : 0];
  const thumbSrcs = [...new Set([
    videoEl && videoEl.poster,
    // 이미지 추출과 같은 기준: og:image만 보면 secure_url·twitter:image:src에만
    // 적힌 대표 이미지를 썸네일 후보에서 놓쳐 자리 표시만 뜬다. og:image는
    // 여러 개 적을 수 있어 첫 개만 보면 나머지가 후보·제외 양쪽에서 빠진다
    ...['meta[property="og:image" i],meta[name="og:image" i]', 'meta[property="og:image:url" i],meta[name="og:image:url" i]',
      'meta[property="og:image:secure_url" i],meta[name="og:image:secure_url" i]', 'meta[property="twitter:image" i],meta[name="twitter:image" i]',
      'meta[property="twitter:image:src" i],meta[name="twitter:image:src" i]'].flatMap((sel) => [...doc.querySelectorAll(sel)].map((el) => metaVal(el))),
    // 옛 공유 규격 link rel="image_src"만 있는 대표 이미지도 썸네일 후보로 본다
    ...[...doc.querySelectorAll('link[rel~="image_src" i][href]')].map((el) => el.href),
    // schema.org thumbnailUrl(마이크로데이터·RDFa)로만 대표 이미지를 적은 페이지도
    // og:image·image_src와 같은 기준으로 본다 (contentUrl과 같은 값 표기)
    ...[...doc.querySelectorAll('[itemprop~="thumbnailUrl" i],[property~="thumbnailUrl" i],[property~="schema:thumbnailUrl" i]')].map(schemaUrl),
    ...ldThumbs(), // JSON-LD 대표 이미지도 같은 기준
    ...[...doc.querySelectorAll("img")].slice(0, 5).map((im) => im.currentSrc || im.src),
  ].filter(Boolean))];
  const thumbSrc = thumbSrcs[0] || "";
  const refreshSelection = () => {
    rows.forEach((r, i) => {
      const on = selected.has(i);
      if (r._on === on) return; // 안 바뀐 행은 스타일을 다시 쓰지 않음
      r._on = on;
      r.setAttribute("aria-checked", on ? "true" : "false");
      const disp = r.style.display; // cssText를 갈아끼우면 probe가 숨긴 행이 다시 보인다
      r.style.cssText = rowCss(on);
      if (disp) r.style.display = disp;
      r.firstChild.style.visibility = on ? "visible" : "hidden";
    });
    // 이미지 행도 같은 곳에서 맞춘다. 자동 다운로드·"안 받은 것만"이 받은 이미지를
    // selectedImgs에서 직접 빼면 영상 행과 달리 파란 점·테두리·aria-checked가
    // 선택된 채로 남아, 눌러도 첫 클릭은 표시가 안 바뀌는 것처럼 보인다
    imgRows.forEach(({ b, check, u }) => {
      const sel = selectedImgs.has(u);
      if (b._on === sel) return;
      b._on = sel;
      b.style.cssText = rowCss(sel);
      b.setAttribute("aria-checked", sel ? "true" : "false");
      check.style.visibility = sel ? "visible" : "hidden";
    });
    if (typeof selRow !== "undefined") {
      const eligible = list.map((_, i) => i).filter((i) => probeOk[i]);
      const all = (eligible.length > 0 || imgUrls.length > 0) &&
        eligible.every((i) => selected.has(i)) && imgUrls.every((u) => selectedImgs.has(u));
      selRow.textContent = all ? "전체 해제" : "전체 선택";
      selRow.style.background = all ? C.accent : C.accentBg; // 활성화/비활성화 구분
      selRow.style.color = all ? "#fff" : C.accent;
      syncImgAllBtn();
    }
    if (!panel._r) { if (list.length) syncPrimaryBtn(); else syncImgOnlyBtn(); } // 다운로드 중 이미지 선택이 버튼 문구를 덮지 않게. 영상 없으면 probe 완료 뒤에도 이미지 문구 유지
  };
  const setImgsSelected = (on) => { // 행 표시·버튼 문구는 호출 쪽 refreshSelection이 한곳에서 맞춤
    imgUrls.forEach((u) => { if (on) selectedImgs.add(u); else selectedImgs.delete(u); });
  };
  const selRow = el("button", pillCss, "전체 선택");
  selRow.onclick = () => {
    // 전체 선택은 이미지도 함께 선택/해제한다
    const eligible = list.map((_, i) => i).filter((i) => probeOk[i]); // 숨겨진 확인 실패 후보까지 받으려 하지 않게
    const all = (eligible.length > 0 || imgUrls.length > 0) &&
      eligible.every((i) => selected.has(i)) && imgUrls.every((u) => selectedImgs.has(u));
    if (all) { selected.clear(); setImgsSelected(false); }
    else { eligible.forEach((i) => selected.add(i)); setImgsSelected(true); }
    refreshSelection();
    if (!list.length && !panel._r) syncImgOnlyBtn();
  };
  const selBtnRow = el("div", "display:flex;gap:8px;margin-top:8px;box-sizing:border-box");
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
        const headCl = clVal(r.headers.get("content-length"));
        if (c.type === "FILE" && headCl > 0) sizeCache.set(c.u, Promise.resolve(headCl)); // 예상 용량 재확인 방지
        const ct = (r.headers.get("content-type") || "").toLowerCase();
        // 길이가 0이라고 답하면 형식만 보고 통과시키지 않고 본문 확인으로 넘긴다.
        // 빈 파일 후보가 표시돼 눌러야 빈 파일 실패를 아는 경우와, HEAD만 0으로
        // 잘못 답하고 GET은 되는 서버를 함께 가린다 (본문이 비면 아래에서 제외됨)
        // application/x-download·binary/octetstream처럼 다운로드용으로 뭉뚱그린 형식도
        // 파일이라는 뜻이라 통과시킨다. 안 그러면 FILE 후보가 확인 단계에서 숨겨진다.
        // application/x-mov·x-matroska·x-avi처럼 video/가 아닌 이름으로 답하는 서버도 마찬가지다
        // (.asf는 x-ms-asf로도 오지만 application/asf·x-f4v·3g2 표기도 함께 받는다)
        // application/mpeg·application/ogg·msvideo처럼 video/가 아닌 이름으로 답하는 서버도
        // 같은 기준으로 통과시킨다 (audio/mpeg 같은 오디오 표기는 그대로 제외)
        const okCt = !ct || /video|mpegurl|dash|octet-?stream|download|binary|mp4|webm|matroska|quicktime|avi|ogv|asf|f4v|3g2|divx|rmvb|realmedia|m2v|msvideo|application\/(?:x-)?(?:mpeg|ogg)\b|x-(?:mov|mkv|m4v|flv|ms-wmv|ms-asf|m2ts|mts|vob)/.test(ct);
        const emptyHead = /^0(,\s*0)*$/.test((r.headers.get("content-length") || "").trim()); // "0, 0" 중복 표기도 빈 파일
        if (okCt && !emptyHead) return true; // application/dash+xml은 DASH 표준 형식이라 허용 (본문 <MPD 검증은 받을 때 parseDash가 함)
        // FILE도 text/html·application/json 등으로 잘못 붙은 서버가 있어 그 경우만 본문 표식 확인으로 넘긴다
        // (실제 오류 본문이면 아래에서 걸러진다). 이미지 등 다른 형식은 그대로 제외해 영상으로 오인하지 않는다.
        // 길이 0인 영상 형식도 본문 확인으로 넘겨야 HEAD만 0으로 잘못 답한 서버가 숨겨지지 않는다
        if (c.type === "FILE" && !/^(text\/|application\/(json|xml|xhtml\+xml))/.test(ct) &&
          !(okCt && emptyHead)) return false;
        // HLS/DASH는 형식이 text/plain 등으로 잘못 붙은 서버가 있어, 아래 본문 표식(#EXTM3U·<MPD) 확인으로 넘긴다
      }
      // HEAD만 403·404로 거부하고 GET은 허용하는 서버가 있어, 여기서 확정하지 않고 아래 본문 확인으로 넘긴다
    } catch {}
    try {
      // MPD는 XML 선언·긴 라이선스 주석 뒤에야 <MPD가 나와 앞 16KB만 보면 멀쩡한 후보가 숨겨진다.
      // DASH만 64KB까지 보고, 파일·HLS는 기존대로 앞부분만 확인한다
      const headMax = c.type === "DASH" ? 65536 : 16384;
      let r = await fetch(c.u, { headers: { Range: "bytes=0-" + (headMax - 1) }, signal: ctrl.signal });
      // 작은 플레이리스트·파일에서 구간 끝이 길이를 넘으면 416으로 거부하는 서버가 있어,
      // 그때만 범위 없이 다시 확인한다 (본문은 아래에서 앞부분만 읽고 끊으므로 전체를 받지 않음)
      if (r.status === 416) { try { r.body?.cancel(); } catch {} r = await fetch(c.u, { signal: ctrl.signal }); }
      if (!r.ok && r.status !== 206) { try { r.body?.cancel(); } catch {} return false; }
      // 앞부분만 읽고 취소: Range를 무시하는 서버가 파일 전체를 보내도 확인만으로 다 받지 않게
      let head = "";
      if (r.body?.getReader) {
        const reader = r.body.getReader(), dec = new TextDecoder();
        while (head.length < headMax) {
          const { done, value } = await reader.read();
          if (done) break;
          // 청크 하나가 수 MB일 수 있어 필요한 만큼만 디코딩한다 (Range 무시 서버·동시 확인에서 메모리 급증 방지)
          head += dec.decode(value.subarray(0, Math.max(0, headMax - head.length)), { stream: true });
        }
        try { await reader.cancel(); } catch {}
      } else if (c.type === "FILE") {
        // reader 없는 구형 브라우저에서 r.text()는 확인만으로 영상 파일 전체를 받는다. 형식만 보고 판단한다
        const ct = (r.headers.get("content-type") || "").toLowerCase();
        try { r.body?.cancel(); } catch {}
        return !ct.includes("text/html");
      } else head = await r.text();
      if (c.type === "HLS" || c.type === "DASH") {
        // 확인하면서 해상도를 찾으면 목록에 바로 갱신한다 (가장 큰 해상도 기준).
        // DASH는 속성 순서가 정해져 있지 않아 height가 먼저 오거나 작은따옴표·
        // maxWidth/maxHeight로 적힌 MPD는 해상도를 놓쳐 "확인 중"으로 남았다
        // (parseDash areaOf와 같은 기준). 0×0 표기는 해상도가 아니므로 뺀다.
        // RESOLUTION="1920×1080"·1920 x 1080처럼 따옴표·×·공백으로 적는 인코더도
        // 있어, 변형 선택(parsePlaylist)과 같은 기준으로 읽는다. DASH width/height의
        // "1,920" 천 단위 쉼표·"1920px" 표기도 변형 선택(parseDash dimVal)과 같이 읽는다.
        // RESOLUTION="1,920x1,080"·1920px×1080px도 마찬가지라 표시·변형 선택 모두 읽는다
        // (변형 선택에서 쉼표 표기를 그냥 찾으면 920x1로 오인해 면적이 작아진다)
        const dims = (c.type === "HLS"
          ? [...head.matchAll(/RESOLUTION\s*=\s*["']?(\d{1,3}(?:,\d{3})+|\d+)(?:\s*px)?\s*[x×*]\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\s*px)?(?![\d,])/gi)]
              .map((m) => [+m[1].replace(/,/g, ""), +m[2].replace(/,/g, "")])
          : [...head.matchAll(/\b(?:max)?width\s*=\s*["'](\d{1,3}(?:,\d{3})+|\d+)(?:\s*px)?["'][^>]*\b(?:max)?height\s*=\s*["'](\d{1,3}(?:,\d{3})+|\d+)(?:\s*px)?["']/gi)]
              .map((m) => [+m[1].replace(/,/g, ""), +m[2].replace(/,/g, "")])
              .concat([...head.matchAll(/\b(?:max)?height\s*=\s*["'](\d{1,3}(?:,\d{3})+|\d+)(?:\s*px)?["'][^>]*\b(?:max)?width\s*=\s*["'](\d{1,3}(?:,\d{3})+|\d+)(?:\s*px)?["']/gi)]
                .map((m) => [+m[2].replace(/,/g, ""), +m[1].replace(/,/g, "")])))
          .filter(([w, h]) => w > 0 && h > 0);
        if (dims.length && c._resEl) {
          const [w, h] = dims.sort((a, b) => b[0] * b[1] - a[0] * a[1])[0];
          c._resEl.textContent = `해상도 ${w}×${h}`;
        }
        // <mpd 소문자·<mpd:MPD 접두사 루트는 parseDash가 읽는데 후보 확인만 대문자
        // <MPD를 봐서, 형식이 잘못 붙은 서버에선 목록에서 통째로 숨겨졌다 (parseDash와 같은 기준,
        // 64KB 경계에서 루트 태그가 잘려도 확인은 통과시킨다)
        return c.type === "HLS" ? /#extm3u/i.test(head) : /<(?:[A-Za-z_][\w.-]*:)?mpd(?:[\s>]|$)/i.test(head);
      }
      const low = head.trimStart().toLowerCase();
      // mp4·webm·mov·mkv는 마크업·JSON·플레이리스트 텍스트로 시작할 수 없다. API가
      // <Error> XML이나 주석으로 시작하는 HTML 오류를 200으로 돌려주는 서버에선
      // <!doctype·<html·<?xml만 봐서는 그 오류 본문이 영상 후보로 표시됐다.
      // 빈 본문·공백뿐인 본문도 받을 파일이 없는데 후보로 표시돼 눌러야 빈 파일
      // 실패를 알게 됐다 (downloadFile과 같은 기준)
      return !!low && !/^(<[!?a-z]|[{[]|#extm3u)/.test(low);
    } catch { return false; }
    })(); } finally { clearTimeout(timer); }
  };
  const textCache = new Map(); // 선택하는 순간 목록 파일을 미리 읽어 "준비 중" 구간을 줄인다
  const prefetchText = (c) => {
    if (!c || (c.type !== "HLS" && c.type !== "DASH") || textCache.has(c.u)) return;
    const ctrl = new AbortController();
    const p = fetch(c.u, { signal: ctrl.signal })
      .then(async (r) => r.ok ? decodeText(r, await readAll(r)) : null).catch(() => null); // 본문이 멈추면 readAll이 끊어 null로 두고 fetchText가 재시도 경로로 다시 받는다
    p._ctrl = ctrl; // fetchText가 타임아웃·취소로 포기하면 이 연결도 끊어 회선을 붙잡지 않게
    p._at = Date.now(); // 오래된 미리 읽기는 서명 토큰이 만료됐을 수 있어 fetchText가 버리고 새로 받는다
    textCache.set(c.u, p);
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
    const check = el("span", checkCss(list.length === 1 && idx === 0 ? "visible" : "hidden"),
      "●"); // 텍스트 표시 강제: 기기별 이모지 렌더링 방지
    check.setAttribute("aria-hidden", "true"); // 선택 상태는 aria-checked가 전달, ✓는 장식
    const meta = el("span", "flex:1;min-width:0;box-sizing:border-box"); // 이미지 항목과 같은 표시
    const resM = c.u.match(/(\d{3,4})x(\d{3,4})/) || c.u.match(/(2160|1440|1080|720|480|360|240)p?\b/i);
    const resHint = resM && resM[2] ? `${resM[1]}×${resM[2]}`
      : (idx === 0 && videoEl && videoEl.videoWidth ? `${videoEl.videoWidth}×${videoEl.videoHeight}` : ""); // 해상도는 n×n 형식
    const ext = c.type === "FILE" ? fileExt(c.u) :
      c.type === "DASH" ? "mp4" : "ts";
    const fileName = title + "." + ext; // 항목 표시에서 도메인 제외 (저장 파일명은 도메인_제목 유지)
    meta.append(
      el("b", rowTitleCss, fileName),
      (() => { const r = el("small", rowSmallCss, `해상도 ${resHint || "확인 중"}`); meta._res = r; c._resEl = r; return r; })(),
      (() => { const d = makeDoneEl(c.u); b._doneEl = d; return d; })()
    );
    if (thumbSrc) {
      const thumb = el("img",
        thumbCss + ";object-fit:cover;background:rgba(120,120,128,.25)");
      thumb.alt = "";
      thumb.decoding = "async";
      let thumbTry = 0;
      thumb.onerror = () => { // 다음 썸네일 후보 시도, 다 실패하면 자리 표시
        thumbTry++;
        if (thumbTry < thumbSrcs.length) { thumb.src = thumbSrcs[thumbTry]; return; }
        const ph = el("span", phCss, "▶\uFE0E");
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
      const ph = el("span", phCss, "▶\uFE0E");
      b.append(check, ph, meta);
    }
    b.onclick = () => {
      if (selected.has(idx)) selected.delete(idx); else { selected.add(idx); prefetchText(c); }
      refreshSelection();
    };
    b.tabIndex = 0; // div 행도 키보드(Enter/Space)로 선택 가능하게
    b.onkeydown = (e) => { // 조합 중·수식 키 조합은 입력기/브라우저 몫이라 선택을 토글하지 않음 (탐색 표시와 같은 기준)
      if ((e.key === "Enter" || e.key === " ") && !e.repeat && !e.isComposing &&
          !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); b.click(); }
    };
    listEl.append(b);
    return b;
  });
  const probePromise = (async () => { // 확인은 한 번에 6개씩: 전부 동시에 보내면 느린 서버에서 목록 표시가 늦어지고 멀쩡한 후보가 걸러진다
    const oks = new Array(list.length).fill(true);
    let nextProbe = 0;
    await Promise.all(Array.from({ length: Math.min(6, list.length) }, async () => {
      while (nextProbe < list.length) {
        const i = nextProbe++;
        if (list.length > 1 || !list[i].sure) oks[i] = await probeCand(list[i]); // 단일이라도 덜 확실하면 확인 후에만 자동 시작
      }
    }));
    return oks;
  })();
  let probeDone = false;
  probePromise.then((oks) => { // 가능한 후보만 표시 (확실한 단일은 바로 시작)
    probeDone = true;
    oks.forEach((ok, i) => { probeOk[i] = ok; });
    const order = rows.map((r, i) => i).sort((a, b) => (oks[b] ? 1 : 0) - (oks[a] ? 1 : 0));
    const imgAnchor = imgShown ? listEl.querySelector("[data-img-row]") : null;
    order.forEach((i) => imgAnchor ? listEl.insertBefore(rows[i], imgAnchor) : listEl.append(rows[i]));
    rows.forEach((r, i) => {
      if (oks[i]) { r.style.display = "grid"; return; } // ""면 grid 배치가 사라져 글자가 아래로 감
      r.style.display = "none";
      if (selected.has(i) && !panel._r) selected.delete(i);
    });
    if (!panel._r) {
      const eligible = oks.filter(Boolean).length;
      const focusLost = selBtnRow.contains(root.activeElement); // 빠지는 버튼에 포커스가 있으면 보이는 쪽으로 옮긴다
      const primaryFocused = root.activeElement === primaryBtn; // 받을 게 없어 주 버튼이 꺼지면 그 포커스도 사라진다
      refreshSelection(); // 확인 뒤 전체 선택 문구·색을 실제 가능한 후보 기준으로 맞춤
      // 확인 뒤 항목이 1개 이하로 줄면 전체 선택 행이 항목 자체와 겹친다 (이미지가 빠질 때와 같은 기준)
      if (eligible + imgUrls.length <= 1) selBtnRow.remove();
      if ((focusLost && !selBtnRow.contains(root.activeElement)) ||
          (primaryFocused && primaryBtn.disabled))
        (miniOpen ? mini : primaryBtn.disabled ? closeBtn : primaryBtn).focus();
      if (list.length && !eligible && !imgUrls.length &&
          !/완료|실패|취소/.test(lastStatusTxt)) { // 최종 문구는 뒤늦은 확인이 덮지 않음
        if (!emptyMsg) emptyMsg = el("div", `font-size:13px;color:${C.sub};padding:12px;text-align:center;box-sizing:border-box`,
          "재생을 시작한 뒤 다시 눌러보세요.");
        if (!emptyMsg.isConnected) listEl.append(emptyMsg);
        setStatus("받을 수 있는 영상을 못 찾았어요", null, true); // 빈 목록에 전체 다운로드만 남기지 않음
      }
    }
  });
  rows.forEach((r) => { r.style.display = "none"; }); // 확인 전에는 숨김

  const progEl = el("div", "margin-top:8px;box-sizing:border-box");
  progEl.hidden = true;
  const barTrack = el("div", trackCss);
  barTrack.setAttribute("role", "progressbar"); // 스크린리더에도 진행률 노출 (시각 변화 없음)
  barTrack.setAttribute("aria-label", "다운로드 진행률");
  barTrack.setAttribute("aria-valuemin", "0");
  barTrack.setAttribute("aria-valuemax", "100");
  barTrack.setAttribute("aria-valuenow", "0");
  const barEl = el("i", barCss +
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

  const actions = el("div", "display:flex;flex-direction:column;margin-top:8px;box-sizing:border-box");
  const primaryBtn = el("button",
    `flex:1;width:100%;min-width:0;${btnCss};background:linear-gradient(180deg,rgba(255,255,255,.28),rgba(255,255,255,0) 55%),${C.accent};box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 6px 18px rgba(0,122,255,.35);color:#fff;font-size:15px`,
    list.length > 1 ? "전체 다운로드" : "다운로드"); // probe 끝나기 전에도 확정 문구로
  const syncPrimaryBtn = () => { // 주 버튼 문구·활성 상태를 한곳에서 맞춤
    if (panel._choosing) return; // 선택 행 동안은 "선택 항목만 다운로드" 문구 유지 (선택을 바꿔도)
    const noneLeft = probeDone && !probeOk.some(Boolean) && !imgUrls.length; // 확인 뒤 받을 게 하나도 없음
    primaryBtn.textContent = noneLeft ? "받을 영상이 없어요" :
      !selected.size && selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` :
      selected.size + selectedImgs.size > 1 ? `다운로드 (${selected.size + selectedImgs.size}개)` :
      !selected.size && list.length > 1 ? "전체 다운로드" : "다운로드";
    primaryBtn.disabled = noneLeft || (!selected.size && !selectedImgs.size && list.length <= 1);
    primaryBtn.style.opacity = primaryBtn.disabled ? ".45" : "1";
  };
  const queuedImgs = new Set(); // 다운로드에 넣은 이미지 (영상과 병렬로 저장)
  const vidQueue = []; // 받을 영상 대기열 (순서대로 1개씩)
  const vidQueued = new Set();
  const cancelBtn = el("button",
    `flex:1;${btnCss};box-shadow:inset 0 1px 0 rgba(255,255,255,.35);background:${C.dangerBg};color:${C.danger}`,
    "취소");
  cancelBtn.hidden = true;
  const pauseBtn = el("button",
    `flex:1;${btnCss};box-shadow:inset 0 1px 0 rgba(255,255,255,.35);background:${C.row};color:${C.text}`,
    "일시정지");
  pauseBtn.hidden = true;
  pauseBtn.setAttribute("aria-pressed", "false"); // 토글 상태는 라벨만이 아니라 상태로도 전달
  const subRow = el("div", "display:none;gap:8px;margin-top:8px;box-sizing:border-box");
  subRow.append(pauseBtn, cancelBtn);
  // 보조 오디오·자막만 실패했을 때만 띄우는 다시 받기 버튼 (평소엔 숨김)
  const retryBtn = el("button",
    `margin-top:8px;width:100%;${btnCss};box-shadow:inset 0 1px 0 rgba(255,255,255,.35);background:${C.accentBg};color:${C.accent}`,
    "실패한 오디오/자막 다시 받기");
  retryBtn.hidden = true;
  // 완료·실패 진동 선택 (기본 켜짐, 사이트별 저장). 완료는 길게 한 번, 부분 실패 포함 실패는 두 번 울린다 (취소·재시도는 무알림)
  let vibOn = false;
  try { vibOn = localStorage.getItem("_dl_vib") !== "0"; } catch {} // 기본 켜짐
  // 제목 줄 오른쪽, 닫기 버튼 왼쪽에 작은 아이콘으로만 표시한다
  const vibBtn = el("button", iconBtnCss(38)); // 닫기 원 중심과 44px 간격 통일 (닫기 margin-right:-6px 반영)
  vibBtn.id = "_dl_vib";
  const vibIcon = (on) => `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="9" y="4" width="6" height="16" rx="1.6"/>${on ? '<path d="M5.5 9v6M3 10.5v3M18.5 9v6M21 10.5v3"/>' : '<path d="M4 4l16 16"/>'}</svg>`;
  const syncVibBtn = () => syncIconBtn(vibBtn, vibOn, vibIcon, "완료 진동");
  vibBtn.onclick = () => {
    vibOn = !vibOn;
    try { localStorage.setItem("_dl_vib", vibOn ? "1" : "0"); } catch {}
    syncVibBtn();
    if (vibOn) try { navigator.vibrate && navigator.vibrate(80); } catch {} // 켠 걸 바로 느낄 수 있게 짧게
  };
  syncVibBtn();
  head.append(vibBtn);
  // 완료·실패 소리 선택 (진동과 따로, 기본 켜짐, 사이트별 저장)
  let sndOn = false, sndCtx = null;
  try { sndOn = localStorage.getItem("_dl_snd") !== "0"; } catch {} // 기본 켜짐
  const playDoneSound = (kind = "done") => {
    try {
      sndCtx = sndCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (sndCtx.state === "suspended") sndCtx.resume();
      const t = sndCtx.currentTime;
      ({ done: [880, 1318.5], fail: [440, 329.6], })[kind].forEach((freq, i) => { // 완료·실패 소리 구분 (취소는 알리지 않음)
        const o = sndCtx.createOscillator(), g = sndCtx.createGain();
        o.type = "sine"; o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t + i * 0.14);
        g.gain.exponentialRampToValueAtTime(0.9, t + i * 0.14 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.14 + 0.32);
        o.connect(g).connect(sndCtx.destination);
        o.start(t + i * 0.14); o.stop(t + i * 0.14 + 0.34);
      });
    } catch {}
  };
  const sndBtn = el("button", iconBtnCss(82));
  sndBtn.id = "_dl_snd";
  const sndIcon = (on) => `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z"/>${on ? '<path d="M15.5 9.5a3.6 3.6 0 0 1 0 5M18 7a7 7 0 0 1 0 10"/>' : '<path d="M16 9.5l5 5M21 9.5l-5 5"/>'}</svg>`;
  const syncSndBtn = () => syncIconBtn(sndBtn, sndOn, sndIcon, "완료 소리");
  sndBtn.onclick = () => {
    sndOn = !sndOn;
    try { localStorage.setItem("_dl_snd", sndOn ? "1" : "0"); } catch {}
    syncSndBtn();
    if (sndOn) playDoneSound(); // 켠 걸 바로 들을 수 있게
  };
  syncSndBtn();
  head.append(sndBtn);
  // 이미지 추출: 진짜 img 태그 이미지만 골라 저장 (포스터·배경·현재 화면 제외)
  const imgBtn = el("button",
    `margin-top:8px;width:100%;${btnCss};box-shadow:inset 0 1px 0 rgba(255,255,255,.35);background:${C.row};color:${C.text}`,
    "이미지 추출");
  let imgShown = false;
  let emptyMsg = null; // 동영상 없을 때 안내 (이미지가 있으면 자동 추출 뒤 지운다)
  let imgCount = 0; // 이미지 파일명 중복 방지
  const IMG_EXT = "svg|jpe?g|jfif|apng|png|webp|gif|avif|jxl|bmp|tiff|tif|heic|heif|jp2|jpx|j2k"; // 표시·저장 확장자 같은 목록
  const saveImg = async (u, num) => { // 1=저장, 0=새 탭으로 열음(직접 저장 필요), -1=실패(팝업 차단 등)
    try {
      // 취소·닫기(controller abort)가 이미지 저장에도 먹게 신호를 연결한다.
      // 없으면 취소해도 남은 이미지가 계속 저장되거나 새 탭으로 열린다.
      // 응답 헤더까지 20초 제한(fetchRetry와 같은 기준): 응답 없는 서버 하나가
      // 순차 저장을 영원히 막으면 뒤 이미지까지 못 받는다. 헤더 뒤 본문은 걸리는 만큼 받는다
      const ts = headerTimeout(controller, 20000);
      try {
      const r = await fetch(u, { signal: ts.signal });
      ts.headers(); // 헤더가 왔으면 본문은 걸리는 만큼, 취소 연결은 finally까지 유지
      if (!r.ok) throw 0;
      const imgCl = clVal(r.headers.get("content-length"));
      if (imgCl > 0) jobEst("i:" + u, imgCl, true); // 이미지 예상 용량
      const buf = await readAll(r, (d) => { jobAddGot("i:" + u, d); jobReport(); }); // 본문이 중간에 멈추면 순차 저장이 영원히 막혀 뒤 이미지까지 못 받았다 (멈춤만 끊어 새 탭으로 넘김)
      if (!buf.byteLength) throw 0; // 빈 응답은 파일명 번호만 소모하지 않게
      // 확장자는 URL보다 실제 응답 형식을 우선 (주소만 .jpg이고 내용은 png인 경우 방지)
      // image/x-png·image/pjpeg·image/svg(+xml 없음)처럼 옛 표기로 답하는 서버도 형식으로 읽는다
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      const head = new TextDecoder().decode(buf.slice(0, 1024)).trimStart().toLowerCase();
      // JSON·XML 오류 본문도 jpg로 저장하지 않는다. 서버가 application/xml·text/xml로
      // 답하면 이미지 문서가 아니라는 뜻이라 새 탭으로 넘긴다 (image/svg+xml은 해당 없음).
      // 본문이 마크업으로 시작하면 SVG일 때만 이미지다. <Error> XML이나 주석으로
      // 시작하는 HTML 오류는 <!doctype·<html만 봐서는 jpg로 저장돼 완료로 표시됐다.
      // <svg가 앞부분 1KB 안에 없는 SVG는 새 탭 직접 저장으로 넘어갈 뿐 잃지 않는다
      if (ct.includes("text/html") || ct.includes("application/json") || ct.includes("application/xml") || ct.includes("text/xml") || ct.includes("application/xhtml") || (head.startsWith("<") && !head.includes("<svg")) || head.startsWith("{") || head.startsWith("[")) throw 0; // 로그인·오류 페이지를 jpg로 저장하고 완료로 표시하지 않게 (새 탭으로 넘김)
      // 주소에서 확장자를 읽을 땐 표시·fileExt와 같은 기준: 경로 끝을 먼저 보고 없을 때만 쿼리를 본다.
      // 주소 전체 첫 확장자를 잡으면 /photo.jpg/real.png나 쿼리 file=photo.jpg 때문에 표시와 다른 확장자로 저장된다
      const [uPath, ...uRest] = u.split(/[?#]/);
      const extMatch = ct.match(/image\/(?:x-)?(svg\+xml|svg|jpe?g|pjpeg|jfif|apng|png|webp|gif|avif|jxl|bmp|tiff|heic|heif|jp2|jpx|j2k)/) ||
        uPath.match(new RegExp("\\.(" + IMG_EXT + ")(?:/.*)?$", "i")) ||
        uRest.join("?").match(new RegExp("\\.(" + IMG_EXT + ")(?:[&#;/]|$)", "i"));
      const extRaw = (extMatch || [, "jpg"])[1].toLowerCase(); // bmp·tiff·heic를 jpg로 저장하면 열리지 않는 파일이 된다
      let ext = /^(jpeg|jfif|pjpeg)$/.test(extRaw) ? "jpg" : extRaw === "tif" ? "tiff" : extRaw.startsWith("svg") ? "svg" : extRaw; // SVG를 jpg로 저장해 열리지 않는 파일로 만들지 않게
      if (!extMatch) {
        // 형식 표기도 주소 확장자도 없으면 내용 표식으로 가린다. 안 그러면 PNG·WebP·
        // SVG까지 전부 jpg로 저장돼 열리지 않는 파일이 된다 (표기·확장자가 있으면 기존 우선순위 유지)
        const b = new Uint8Array(buf.slice(0, 16));
        const tag = (o, n) => String.fromCharCode(...b.slice(o, o + n));
        if (head.includes("<svg")) ext = "svg";
        else if (b[0] === 0x89 && tag(1, 3) === "PNG") ext = "png";
        else if (b[0] === 0xff && b[1] === 0xd8) ext = "jpg";
        else if (tag(0, 4) === "GIF8") ext = "gif";
        else if (tag(0, 4) === "RIFF" && tag(8, 4) === "WEBP") ext = "webp";
        else if (tag(0, 2) === "BM") ext = "bmp";
        else if (tag(0, 4) === "II*\0" || tag(0, 4) === "MM\0*") ext = "tiff";
        else if (tag(4, 4) === "ftyp") ext = /^(avif|avis)$/.test(tag(8, 4)) ? "avif"
          : /^(heic|heix|heim|heis)$/.test(tag(8, 4)) ? "heic"
          : /^(mif1|msf1|heif)$/.test(tag(8, 4)) ? "heif"
          : /^(jp2 |jpx |j2k )$/.test(tag(8, 4)) ? "jp2" : ext;
        else if ((b[0] === 0xff && b[1] === 0x0a) || tag(4, 4) === "JXL ") ext = "jxl";
      }
      jobDone("i:" + u, buf.byteLength); // 실제 크기로 보정
      saveBlob([buf], "." + ext, `_${num || ++imgCount}`); // 번호는 대기열에 넣은 순서로 고정 (병렬 완료 순서와 무관)
      // 다시 받은 이미지도 영상과 같이 최신으로 옮겨 20000개 제한에서 먼저 지워지지 않게
      markDone(u, imgDoneEls.get(u));
      return 1;
      } finally { ts.done(); }
    } catch { // CORS로 막히면 새 탭에서 직접 저장, 팝업 차단이면 실패로 보고
      jobFail("i:" + u); // 못 받은 이미지는 예상 총량에서 빼고 나머지로 계산
      if (controller?.signal.aborted) return -1; // 사용자가 취소한 경우 새 탭까지 열지 않는다
      const w = window.open(u, "_blank");
      if (w) { try { w.opener = null; } catch {} } // noopener를 쓰면 성공해도 null이 와 팝업 차단을 구분 못 하므로 연 뒤 끊음 (새 탭이 이 페이지를 조작하지 못하게)
      return w ? 0 : -1;
    }
  };
  // 이미지 병렬 저장: 영상 다운로드와 동시에 최대 3개까지 받는다.
  // 번호는 넣은 순서대로 매겨 병렬로 끝나도 파일명 순서가 바뀌지 않는다
  const IMG_PARALLEL = 3;
  let imgQueue = [], imgActive = 0, imgTotal = 0, imgDoneCnt = 0;
  let imgRes = { saved: 0, opened: 0, failed: 0 };
  let imgNums = new Map(), imgWaiters = [];
  const imgLabelSync = () => {
    if (job) job.label = imgTotal && imgDoneCnt < imgTotal ? `이미지 ${imgDoneCnt}/${imgTotal} 저장 중…` : "";
  };
  const imgNotify = () => {
    if (!imgQueue.length && !imgActive) {
      imgLabelSync();
      const w = imgWaiters; imgWaiters = [];
      w.forEach((r) => r());
    }
  };
  const resetImgJob = () => {
    imgQueue = []; imgActive = 0; imgTotal = 0; imgDoneCnt = 0;
    imgRes = { saved: 0, opened: 0, failed: 0 };
    imgNums = new Map(); imgCount = 0;
  };
  const runImgTask = async () => {
    imgActive++;
    try {
      while (imgQueue.length) {
        const u = imgQueue.shift();
        while (panel._paused && !controller.signal.aborted) await sleep(200); // 일시정지는 이미지 사이에서 실제로 멈춤
        if (controller.signal.aborted) { // 취소 뒤 남은 이미지는 저장하지 않는다
          jobFail("i:" + u); imgDoneCnt++; imgLabelSync(); continue;
        }
        imgLabelSync(); jobReport(true); // 퍼센트는 개수 기준이 아니라 전체 예상 용량 기준
        const r = await saveImg(u, imgNums.get(u));
        if (r > 0) imgRes.saved++; else if (r === 0) imgRes.opened++; else imgRes.failed++;
        imgDoneCnt++; imgLabelSync(); jobReport(true); // 이미지마다 미디어 바 퍼센트 갱신
      }
    } finally { imgActive--; imgNotify(); }
  };
  const enqueueImgs = (urls) => { // 넣자마자 병렬로 받기 시작한다 (영상 완료를 기다리지 않음)
    const fresh = urls.filter((u) => !imgNums.has(u));
    fresh.forEach((u) => {
      imgNums.set(u, ++imgCount); imgQueue.push(u); imgTotal++;
      if (!job || !job.items.has("i:" + u)) jobAddSized("i:" + u, u); // 예상 용량 뒤에서 확인
    });
    imgLabelSync();
    while (imgActive < IMG_PARALLEL && imgQueue.length) runImgTask();
    if (fresh.length) jobReport(true);
    return fresh.length;
  };
  const waitImgs = async () => { // 병렬 이미지 전부 끝날 때까지 기다린다
    while (imgQueue.length || imgActive) await new Promise((r) => imgWaiters.push(r));
    return { ...imgRes, cancelled: !!(controller && controller.signal.aborted) };
  };
  const removeQueuedImg = (u) => { // 아직 시작 안 한 이미지만 대기열에서 뺀다 (깨진 썸네일)
    const at = imgQueue.indexOf(u);
    if (at < 0) return false;
    imgQueue.splice(at, 1); imgTotal--; jobFail("i:" + u); imgLabelSync(); imgNotify();
    return true;
  };
  const saveImgs = async (urls) => { // 이미지만 저장하는 흐름 (영상 흐름은 enqueueImgs로 병렬 시작)
    // 이미지만 저장할 때는 다운로드용 controller가 없어 닫기(✕)가 저장을 못 멈췄다.
    // 없을 때만 만들어 두고 끝나면 되돌린다 (영상 다운로드 중이면 그 controller를 그대로 씀)
    const own = !controller;
    // 이미지만 저장할 때도 실행 중으로 표시한다. 안 그러면 Esc로 패널만 사라지고
    // 저장은 뒤에서 계속되거나, 북마크릿 재실행이 패널을 갈아치워도 저장이 겹치고,
    // 저장 중 이미지 선택이 비활성화한 저장 버튼을 다시 켜 같은 이미지를 두 번 받는다
    if (own) { // 이미지만 저장할 때도 동영상과 같은 구조: 무음 오디오·미디어 바·WakeLock·가드·일시정지/취소
      jobStart(); // 이미지만 받아도 전체 예상 용량 기준으로 퍼센트 계산
      controller = new AbortController(); panel._r = true;
      panel._paused = false;
      pauseBtn.textContent = "일시정지";
      pauseBtn.setAttribute("aria-pressed", "false");
      cancelBtn.hidden = false;
      pauseBtn.hidden = false;
      subRow.style.display = "flex";
      closeBtn.style.display = "none";
    }
    resetImgJob();
    if (own) {
      barEl.getAnimations && barEl.getAnimations().forEach((a) => a.cancel()); // 이전 취소 때 멈춘 바 정리 (본 흐름과 동일, 안 하면 불확정 바가 다시 안 움직임)
      barEl.style.transform = ""; barAnim = null;
      setStatus("준비 중…", 0, true); // 본 흐름과 동일: 안 그러면 크기 확인·백그라운드 준비 동안 이전 완료 문구·초록 바가 그대로 남는다
      const waits = urls.map((u) => jobAddSized("i:" + u, u)); // 분모를 처음부터 전체 용량에 가깝게
      await startBackground();
      await jobPrefill(waits);
      jobReport(true);
    }
    enqueueImgs(urls);
    let res;
    try {
      res = await waitImgs();
    } finally {
      if (job) job.label = "";
      if (own) {
        const focusLost = root.activeElement === pauseBtn || root.activeElement === cancelBtn;
        controller = null; panel._r = false; panel._paused = false;
        cancelBtn.hidden = true;
        pauseBtn.hidden = true;
        subRow.style.display = "none";
        closeBtn.style.display = "";
        // 접힌 상태면 닫기 버튼이 숨겨져 있어 축소 패널로 옮긴다 (본 흐름과 동일)
        if (focusLost) (miniOpen ? mini : closeBtn).focus();
      }
    }
    return res;
  };
  imgBtn.onclick = () => {
    if (imgShown) return; // 다운로드 중에도 이미지 추출 가능 (저장은 영상 끝나고)
    imgShown = true;
    imgBtn.style.display = "none"; // 추출 후 버튼 숨김
    const urls = new Set();
    // 미리보기 썸네일 제외: 영상 포스터·대표 이미지와 같은 주소는 어느 경로로 와도 넣지 않는다.
    // thumbSrcs는 페이지 앞쪽 img까지 포함하므로 그대로 쓰면 본문 이미지까지 빠진다
    const thumbSet = new Set();
    const addThumb = (u) => { if (!u) return; try { const x = new URL(u, doc.baseURI); x.hash = ""; thumbSet.add(x.href); } catch {} };
    doc.querySelectorAll("video[poster]").forEach((v) => addThumb(v.poster));
    ['meta[property="og:image" i],meta[name="og:image" i]', 'meta[property="og:image:url" i],meta[name="og:image:url" i]',
      'meta[property="og:image:secure_url" i],meta[name="og:image:secure_url" i]', 'meta[property="twitter:image" i],meta[name="twitter:image" i]',
      'meta[property="twitter:image:src" i],meta[name="twitter:image:src" i]'].forEach((sel) =>
      doc.querySelectorAll(sel).forEach((el) => addThumb(metaVal(el)))); // 여러 개 적힌 og:image 전부 제외 (썸네일 후보와 같은 기준)
    // image_src 대표 이미지도 추출 제외 목록에 넣는다 (썸네일 후보와 같은 기준, img 추출 자체는 그대로)
    doc.querySelectorAll('link[rel~="image_src" i][href]').forEach((el) => addThumb(el.href));
    // thumbnailUrl 대표 이미지도 추출 제외 목록에 넣는다 (썸네일 후보와 같은 기준)
    doc.querySelectorAll('[itemprop~="thumbnailUrl" i],[property~="thumbnailUrl" i],[property~="schema:thumbnailUrl" i]').forEach((el) => addThumb(schemaUrl(el)));
    ldThumbs().forEach(addThumb); // JSON-LD 대표 이미지도 같은 기준
    const addUrl = (u) => { // 넣었으면 true: 가짜·광고 주소면 호출 쪽이 다음 후보를 시도한다
      if (!u || u.startsWith("data:")) return false;
      if (/banner|(?:^|[^a-z0-9])ad[sx]?[._/-]|promo|logo|icon|sprite|tracking|pixel/i.test(u)) return false;
      // 영상 후보와 같은 기준: 프래그먼트만 다른 같은 이미지가 중복으로 뜨지 않게 떼어 합친다
      // 상대 주소(og:image·data-src·srcset 등)는 영상 후보와 같은 기준으로 문서
      // 기준 주소(<base href> 포함)로 푼다. location.href로 풀면 base가 있는
      // 페이지에서 엉뚱한 곳을 요청해 멀쩡한 이미지가 깨진 것으로 빠진다
      try { const xu = new URL(u, doc.baseURI || location.href);
        if (/^(?:javascript|vbscript|data|about|chrome):$/.test(xu.protocol)) return false; // 영상 후보와 같은 기준: 가짜 주소는 새 탭으로 열어도 받을 이미지가 없다
        xu.hash = ""; if (thumbSet.has(xu.href)) return false; urls.add(xu.href); return true; } catch { return false; }
    };
    const srcsetBest = (ss) => { // srcset에서 가장 큰 후보
      if (!ss) return "";
      // 쉼표로 자르면 URL 안 쉼표(Cloudinary 변환 옵션 등)에서 주소가 끊긴다. 공백 토큰으로 나눠
      // 설명자(400w·1.5x)만 따로 읽는다 (parseInt면 1.5x와 1.25x가 동률이 됨)
      const parts = [];
      for (const t of ss.trim().split(/\s+/)) {
        if (t === ",") continue;
        // h(높이) 설명자도 주소가 아니다. w와 함께 오면(400w 300h) 큰 쪽을 대표값으로
        // 둬야 300h 같은 토큰이 가짜 주소 후보로 남아 진짜 후보를 밀어내지 않는다.
        // .5x처럼 소수점 앞 0이 없는 배율도 설명자다 (안 그러면 ".5x,다음주소"가
        // 가짜 후보가 돼 다음 설명자 값을 받아 진짜 후보를 밀어낸다)
        // 400W·2X·300H처럼 대문자로 적는 생성기도 있어 대소문자를 가리지 않는다
        // (안 그러면 설명자 토큰이 가짜 주소 후보가 되고 크기 비교가 0으로 동률이 돼
        // 작은 이미지가 골라진다)
        const d = t.match(/^(\d+(?:\.\d+)?|\.\d+)[wxh](?:,(.*))?$/i);
        if (d && parts.length) {
          parts[parts.length - 1][1] = Math.max(parts[parts.length - 1][1], parseFloat(d[1]));
          if (d[2]) parts.push([d[2].replace(/,$/, ""), 0]); // "400w,다음주소"처럼 붙은 경우
        } else parts.push([t.replace(/,$/, ""), 0]);
      }
      // data: 자리표시자·가짜 스킴이 가장 큰 설명자를 달고 있으면 그걸 골라 addUrl에서
      // 버려지고 뒤의 진짜 후보까지 잃는다. 받을 수 있는 후보 중에서만 가장 큰 것을 고른다.
      // 광고·로고 주소나 포스터·대표 이미지와 같은 주소, 풀 수 없는 주소도 마찬가지라
      // addUrl과 같은 기준으로 미리 거른다 (안 그러면 그 후보 하나 때문에 srcset 전체를 잃음)
      const real = parts.filter(([u]) => {
        if (/^(?:data|javascript|vbscript|about|chrome):/i.test(u) ||
            /banner|(?:^|[^a-z0-9])ad[sx]?[._/-]|promo|logo|icon|sprite|tracking|pixel/i.test(u)) return false;
        try { const x = new URL(u, doc.baseURI || location.href);
          if (/^(?:javascript|vbscript|data|about|chrome):$/.test(x.protocol)) return false;
          x.hash = ""; return !thumbSet.has(x.href); } catch { return false; }
      });
      real.sort((a, b) => b[1] - a[1]);
      return real.length ? real[0][0] : "";
    };
    doc.querySelectorAll("img").forEach((im) => {
      // 플레이어 껍데기 안 미리보기 이미지: 영상과 겹쳐 표시될 때만 제외한다
      // (영상 근처 본문 이미지까지 빼지 않게)
      let box = im.parentElement;
      for (let d = 0; box && d < 3; d++, box = box.parentElement) {
        const v = box.querySelector(":scope > video");
        if (!v) continue;
        const a = im.getBoundingClientRect(), b = v.getBoundingClientRect();
        if (a.width && b.width && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) return;
        break;
      }
      // 배너·광고·로고·아이콘 제외, 받을 만한 이미지만
      const srcLow = (im.currentSrc || im.src || "").toLowerCase();
      // 지연 로딩은 진짜 주소가 data-*에만 있고 src는 1x1·흐린 미리보기인 경우가 많다.
      // 크기·비율 검사에서 바로 돌아가면 그 진짜 이미지를 통째로 놓친다 (data-srcset도 마찬가지)
      const lazy = [srcsetBest(im.getAttribute("data-srcset")), srcsetBest(im.getAttribute("data-lazy-srcset")),
        // data-original-src·data-actualsrc·data-hi-res-src·data-full-src·data-lazy에만
        // 진짜 주소를 적는 지연 로딩 라이브러리도 있어 같은 목록으로 본다
        ...["data-src", "data-original", "data-lazy-src", "data-url", "data-original-src",
          "data-actualsrc", "data-hi-res-src", "data-full-src", "data-lazy"].map((a) => im.getAttribute(a))].filter(Boolean);
      // src가 광고·로고 패턴이어도 data-*에 진짜 주소가 있으면 그쪽을 본다 (광고 검사는 addUrl이 후보마다 함)
      if (!lazy.length && /banner|(?:^|[^a-z0-9])ad[sx]?[._/-]|promo|logo|icon|sprite|tracking|pixel/.test(srcLow)) return;
      // 장식 이미지 제외: 스크린리더용으로 숨긴 이미지, 화면에 작게 표시되는
      // 아이콘·아바타·배지(원본이 커도 표시가 작으면 장식일 가능성이 높다),
      // 머리말·메뉴·바닥글 안의 작은 이미지(로고·아이콘류)
      if (im.getAttribute("aria-hidden") === "true" ||
        /^(presentation|none)$/i.test(im.getAttribute("role") || "")) return;
      if (!im.offsetWidth && !im.offsetHeight) return; // display:none 등 숨은 이미지는 보이는 것만 찾는 기준에서 제외
      if (im.offsetWidth < 100 && im.offsetHeight < 100) return;
      if (im.closest("header,nav,footer") && im.offsetWidth < 300) return;
      if ((im.naturalWidth === 300 && im.naturalHeight === 360) || (im.naturalWidth === 400 && im.naturalHeight === 300)) { // 300×360·400×300 사진은 추출하지 않음 (사용자 지시)
        // 자리 표시자만 그 크기이고 진짜 주소가 data-*·srcset에 있으면 진짜 이미지를
        // 함께 버리지 않는다. 실제 크기는 썸네일 확인에서 같은 기준으로 다시 검사한다
        // (숨은·작게 표시·머리말 등 장식 제외를 먼저 거치는 것도 너무 작음·배너 비율
        // 자리 표시자 처리와 동일 — 안 그러면 장식 이미지의 data-*까지 살려낸다)
        for (const u of [...lazy, srcsetBest(im.srcset)])
          if (u && u !== (im.currentSrc || im.src) && addUrl(u)) break;
        return;
      }
      const tooSmall = im.naturalWidth && (im.naturalWidth < 240 || im.naturalHeight < 120);
      const ratio = im.naturalWidth && im.naturalHeight ? im.naturalWidth / im.naturalHeight : 0;
      if (tooSmall || ratio > 4 || (ratio && ratio < .2)) { // 배너 비율 제외
        // 자리 표시자로 보일 때만 data-*를 살린다. 크게 표시되는데 원본이 작거나
        // placeholder·흐린 미리보기면 뒤에 진짜 이미지가 있다 (실제 작은 아이콘·배너는 기존대로 제외).
        // data:·자리 표시자 이름 같은 명시 신호는 너비 200 이상이어도 자리 표시자다
        // (800×100 흐린 미리보기 등). 실제 파일이 작음·배너면 썸네일 확인에서 다시 제외된다
        const placeholder = !srcLow || srcLow.startsWith("data:") || im.naturalWidth <= 2 ||
          /placeholder|blank|spinner|loading|transparent|lqip|blur/.test(srcLow) ||
          (im.naturalWidth < 200 && im.offsetWidth >= 200);
        if (placeholder) // 첫 후보가 가짜·광고 주소면 다음 후보로 넘어간다
          for (const u of [...lazy, srcsetBest(im.srcset)])
            if (u && u !== (im.currentSrc || im.src) && addUrl(u)) break;
        return;
      }
      // img 하나에서는 가장 좋은 주소 하나만 넣는다. 현재 주소·srcset·지연 로딩
      // 주소를 전부 넣으면 같은 이미지가 크기만 다르게 여러 장으로 나온다
      for (const u of [...lazy, srcsetBest(im.srcset), im.currentSrc || im.src])
        if (addUrl(u)) break; // 가짜·광고 주소면 다음 후보 순회
    });
    // 진짜 img 태그 이미지만 수집한다 (사용자 결정: picture·이미지 링크·og:image·포스터·배경 등 제외)
    imgUrls = [...urls]; // 전부 표시
    const imgAllBtn = el("button", pillCss, "이미지 전체 선택");
    syncImgOnlyBtn = () => { // 동영상 없이 이미지만 받는 경우의 주 버튼
      if (panel._choosing) return; // 선택 행 동안은 "선택 항목만 다운로드" 문구 유지
      primaryBtn.disabled = !selectedImgs.size;
      primaryBtn.style.opacity = selectedImgs.size ? "1" : ".45";
      primaryBtn.textContent = selectedImgs.size ? `선택 이미지 저장 (${selectedImgs.size}개)` : "이미지를 선택하세요";
      primaryBtn.onclick = async (e) => {
        if (panel._choosing) { panel._confirmSelected?.(); return; } // 선택 행에서 한 번 더 누르면 선택 이미지만 저장
        if (panel._r) return;
        stampRun(); // 파일명 시간은 확인·선택 대기가 아니라 저장 버튼 누른 순간
        // 이미 받은 이미지가 섞인 재저장도 영상과 같은 선택을 거친다.
        // 자동 저장은 받은 이미지를 미리 빼고 눌러서 여기 걸리지 않는다
        const alreadyImgs = [...selectedImgs].filter((u) => histHas(u));
        if (alreadyImgs.length) {
          const choice = await askAlready();
          if (choice === "cancel" || panel._r) return;
          // 선택 행이 떠 있는 동안 새로 고른 받은 이미지도 "안 받은 것만"에서 뺀다 (행·전체 선택은 그동안 눌린다)
          if (choice === "new") { [...selectedImgs].forEach((u) => { if (histHas(u)) selectedImgs.delete(u); }); refreshSelection(); }
          if (!selectedImgs.size) return; // 전부 받은 것만 골랐으면 빈 저장으로 완료 표시하지 않음
        }
        // 키보드 시작 판정은 본 흐름과 같이 선택 대기가 끝난 뒤에 한다. 누를 때 잡아 두면
        // 대기 중 행 등으로 옮긴 포커스까지 시작 때 일시정지로 끌어온다 (선택 행을 키보드로
        // 골랐으면 askAlready의 지연 이동이 실행 중 일시정지로 옮긴다)
        const keyboardStart = !e.detail && root.activeElement === primaryBtn; // 본 흐름과 동일: 키보드 시작이면 비활성화로 포커스가 사라짐
        const closeFocused = root.activeElement === closeBtn; // 저장 시작 때 닫기가 숨겨져 그 포커스가 사라진다 (선택 행 대기 중 옮긴 경우 포함)
        primaryBtn.disabled = true; // 저장 중 재클릭으로 같은 이미지가 두 번 저장되지 않게
        primaryBtn.style.opacity = "1";
        primaryBtn.textContent = "저장 중…";
        const saving = saveImgs([...selectedImgs]); // 일시정지 버튼을 띄우는 앞부분은 동기로 실행됨
        if (keyboardStart || closeFocused) (miniOpen ? mini : pauseBtn).focus(); // 마우스·자동 시작은 건드리지 않음 (숨겨지는 닫기에 있던 포커스만 옮김)
        const r = await saving;
        syncImgOnlyBtn();
        // 취소 후 일부만 저장됐거나 새 탭으로 넘어간 건 완료 문구·완료 알림으로 표시하지 않는다
        setStatus(r.cancelled ? "취소했어요" + (r.saved ? ` · 이미지 ${r.saved}개 저장됨` : "") + (r.opened ? ` · ${r.opened}개는 새 탭에서 직접 저장` : "") // 취소해도 새 탭으로 열린 이미지는 직접 저장이 필요해 숨기지 않는다 (취소 무알림·회색 바 유지)
          : r.failed || r.opened
          ? `이미지 ${r.saved}개 저장` + (r.opened ? ` · ${r.opened}개는 새 탭에서 직접 저장` : "") + (r.failed ? ` · ${r.failed}개 실패` : "")
          : `완료 · 이미지 ${r.saved}개 저장`, r.failed || r.opened || r.cancelled ? null : 1, true); // 전부 저장됐을 때만 완료로 표시
        // 동영상 흐름과 같은 기준: 전부 저장되면 축소 패널로, 실패·새 탭·취소는
        // 이유가 보이게 펼친다 (저장 중 스크롤로 접혔으면 축소 패널에 숨었다)
        if (barAnim) { barAnim.pause(); barAnim = null; } // 취소·실패 시 진행 바를 진행 중이던 위치에 그대로 멈춤 (본 흐름과 동일)
        if (r.failed || r.opened || r.cancelled) expand(); else collapse();
        // 접힌 채 저장하다 실패로 펼쳐지면 축소 패널에 있던 포커스가 사라진다 (본 흐름과 동일)
        if (miniFocused) { miniFocused = false; if (!miniOpen) closeBtn.focus(); }
        panel._cleanup?.(); // 최종 문구가 미디어 바에 잠시 남게 한 뒤 정리 (동영상 흐름과 같은 방식)
      };
    };
    syncImgAllBtn = () => { // 깨진 이미지가 빠진 뒤에도 문구·색이 실제 선택과 맞게
      // 받을 수 있는 영상이 하나도 없으면 전체 선택이 곧 이미지 전체 선택이라 겹친다
      // (확인에서 전부 빠진 경우와 다운로드 실패로 행이 전부 숨겨진 경우 동일)
      if (probeDone && (!probeOk.some(Boolean) || !rows.some((r) => r.style.display !== "none"))) imgAllBtn.remove();
      const all = imgUrls.length > 0 && imgUrls.every((u) => selectedImgs.has(u));
      imgAllBtn.textContent = all ? "이미지 전체 해제" : "이미지 전체 선택";
      imgAllBtn.style.background = all ? C.accent : C.accentBg;
      imgAllBtn.style.color = all ? "#fff" : C.accent;
    };
    imgAllBtn.onclick = () => {
      if (!imgUrls.length) return; // 전부 깨져 비면 every가 true라 문구만 뒤집힘
      setImgsSelected(!imgUrls.every((u) => selectedImgs.has(u)));
      refreshSelection();
        // 저장 중(panel._r) 선택을 바꿔도 비활성화한 저장 버튼이 다시 켜져 같은 이미지를 두 번 받지 않게
      if (!list.length && !panel._r) syncImgOnlyBtn();
    };
    if (list.length + imgUrls.length > 1) {
      selRow.style.display = "";
      if (!selBtnRow.parentNode) card.insertBefore(selBtnRow, listEl);
      if (list.length && imgUrls.length > 1) { selBtnRow.append(imgAllBtn); imgAllBtn.animate([{opacity:0,transform:"translateX(12px)"},{opacity:1,transform:"none"}],{duration:240,easing:"ease-out"}); } // 전체 선택 옆에 추가
      refreshSelection();
    }
    imgUrls.forEach((u, i) => {
      const b = el("div", rowCss(false));
      b.dataset.imgRow = "1";
      const check = el("span", checkCss("hidden"), "●");
      const thumb = el("img",
        thumbCss + ";object-fit:cover;background:rgba(120,120,128,.25)");
      thumb.alt = "";
      thumb.loading = "lazy";
      const dropImgRow = () => { // 진짜 이미지가 아니거나 제외 크기면 목록에서 제외
        // 행 자체에 포커스가 있으면 지우는 순간 activeElement가 초기화돼
        // 뒤에서 봐서는 알 수 없으므로 지우기 전에 잡아 둔다
        const focusLost = root.activeElement === b || root.activeElement === imgAllBtn || root.activeElement === selRow;
        const primaryFocused = root.activeElement === primaryBtn; // 마지막 선택이 빠지면 주 버튼이 꺼져 그 포커스도 사라진다
        b.remove();
        const at = imgUrls.indexOf(u);
        if (at >= 0) imgUrls.splice(at, 1); // 전체 선택이 빠진 이미지를 다시 고르지 않게
        // 이미 대기열에 넣은 뒤 빠진 경우도 빼야 저장하려다
        // 새 탭으로 열거나 실패로 세지 않는다 (선택 해제 뒤에도 대기열은 남는 구조라 따로 지움)
        if (!imgNums.has(u) || removeQueuedImg(u)) queuedImgs.delete(u);
        selectedImgs.delete(u); // 선택된 뒤 빠진 경우 버튼 개수·상태를 실제 선택과 맞춤
        refreshSelection(); // 남은 이미지가 전부 선택 상태가 됐거나 전부 빠진 경우 문구·색 맞춤
        // 처음 붙일 때와 같은 기준: 이미지가 1개 이하면 이미지 전체 선택은 전체
        // 선택과 겹치고, 항목이 1개 이하면 전체 선택 행 자체가 필요 없다.
        // 확인 뒤에는 보이는 영상 행으로 센다. 다운로드 실패로 숨겨진 행까지
        // 세면 이미지가 뒤늦게 빠진 뒤 보이는 항목이 1개뿐인데도 행이 남는다.
        // display로 숨기면 펼칠 때 selBtnRow가 flex로 되살아나므로 행째 뺀다
        if (imgUrls.length <= 1) imgAllBtn.remove();
        if ((probeDone ? rows.filter((r) => r.style.display !== "none").length : list.length) + imgUrls.length <= 1) selBtnRow.remove();
        if (!list.length && !panel._r) syncImgOnlyBtn(); // refreshSelection이 덮은 주 버튼 문구를 이미지 기준으로 되돌림
        // 영상이 확인에서 전부 빠진 뒤 이미지까지 빠지면 받을 게 하나도 없다 (영상 확인 뒤 정리와 같은 기준)
        if (!imgUrls.length && !panel._r &&
            (!list.length || (probeDone && !probeOk.some(Boolean))) &&
            !/완료|실패|취소/.test(lastStatusTxt)) { // 최종 문구는 뒤늦은 썸네일 확인이 덮지 않음
          if (!emptyMsg) emptyMsg = el("div", `font-size:13px;color:${C.sub};padding:12px;text-align:center;box-sizing:border-box`,
            "재생을 시작한 뒤 다시 눌러보세요.");
          if (!emptyMsg.isConnected) listEl.append(emptyMsg);
          primaryBtn.textContent = list.length ? "받을 영상이 없어요" : "받을 이미지가 없어요";
          primaryBtn.disabled = true;
          primaryBtn.style.opacity = ".45";
          setStatus(list.length ? "받을 수 있는 영상을 못 찾았어요" : "이미지를 찾지 못했어요", null, true); // 추출 때부터 없던 경우와 같은 안내
        }
        // 빠진 행·버튼에 포커스가 있었으면 보이는 쪽으로 옮긴다. 빈 목록 정리로
        // 주 버튼이 비활성화된 뒤에 판단해야 옮긴 포커스가 다시 사라지지 않는다
        if (panel.isConnected &&
            ((focusLost && root.activeElement !== b && root.activeElement !== imgAllBtn && root.activeElement !== selRow) ||
             (primaryFocused && primaryBtn.disabled)))
          (miniOpen ? mini : panel._r ? pauseBtn : primaryBtn.disabled ? closeBtn : primaryBtn).focus();
      };
      thumb.onerror = dropImgRow;
      thumb.src = u;
      const meta = el("span", "flex:1;min-width:0;box-sizing:border-box");
      // 표시 확장자도 저장과 같은 기준: 경로 끝을 먼저 보고, 없을 때만 쿼리·해시를 본다.
      // 주소 전체에서 첫 확장자를 잡으면 .png 파일도 서명 쿼리의 file=photo.jpg 때문에 .jpg로,
      // 대문자 .JPEG는 .JPEG로 표시돼 실제 저장 파일명과 어긋난다
      const [iPath, ...iRest] = u.split(/[?#]/);
      const iExt = ((iPath.match(new RegExp("\\.(" + IMG_EXT + ")(?:/.*)?$", "i")) ||
        iRest.join("?").match(new RegExp("\\.(" + IMG_EXT + ")(?:[&#;/]|$)", "i")) || [, "jpg"])[1])
        .toLowerCase().replace(/^(jpeg|jfif)$/, "jpg").replace(/^tif$/, "tiff");
      const resEl = el("small", rowSmallCss, "해상도 확인 중");
      meta.append(
        el("b", rowTitleCss,
          title + "_" + (i + 1) + "." + iExt),
        resEl,
        (() => { const d = makeDoneEl(u); imgDoneEls.set(u, d); return d; })()
      );
      thumb.addEventListener("load", () => {
        // 지연 로딩이라 추출 때 원본 크기를 몰랐던 이미지도 썸네일이 읽히면
        // 추출 때와 같은 제외 기준(300×360·400×300, 너무 작음, 배너 비율)으로
        // 목록·대기열에서 뺀다. 자리 표시자 뒤의 실제 파일이 아이콘·배너인 경우다
        const w = thumb.naturalWidth, h = thumb.naturalHeight;
        if (w && h && ((w === 300 && h === 360) || (w === 400 && h === 300) ||
            w < 240 || h < 120 || w / h > 4 || w / h < .2)) { dropImgRow(); return; }
        if (w) resEl.textContent = `해상도 ${w}×${h}`;
      });
      b.append(check, thumb, meta);
      b.onclick = () => { // 다운로드 중에도 이미지 선택 가능
        if (selectedImgs.has(u)) selectedImgs.delete(u); else selectedImgs.add(u);
        const on = selectedImgs.has(u);
        b._on = on;
        b.style.cssText = rowCss(on);
        b.setAttribute("aria-checked", on ? "true" : "false");
        check.style.visibility = on ? "visible" : "hidden";
        refreshSelection();
        if (!list.length && !panel._r) syncImgOnlyBtn(); // 동영상 없이 이미지만 받는 경우
      };
      b.tabIndex = 0;
      b.setAttribute("role", "checkbox");
      b.setAttribute("aria-checked", "false");
      b.onkeydown = (e) => { // 영상 행과 같은 기준: 조합 중·수식 키 조합은 선택을 토글하지 않음
        if ((e.key === "Enter" || e.key === " ") && !e.repeat && !e.isComposing &&
            !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); b.click(); }
      };
      imgRows.push({ b, check, u });
      listEl.append(b);
    });
    if (!list.length && imgUrls.length) { syncImgOnlyBtn(); emptyMsg?.remove(); sub.textContent = VER; }
    if (!urls.size && !videoEl) setStatus("이미지를 찾지 못했어요", null, true);
  };
  const primaryRow = el("div", "display:flex;gap:8px;box-sizing:border-box");
  primaryRow.append(primaryBtn);
  actions.append(primaryRow, subRow, retryBtn);
  card.append(imgBtn, actions);

  if (!list.length) {
    emptyMsg = el("div", `font-size:13px;color:${C.sub};padding:12px;text-align:center;box-sizing:border-box`,
      "재생을 시작한 뒤 다시 눌러보세요."); // 빈 목록 안내 13px·가운데 정렬
    listEl.append(emptyMsg);
    primaryBtn.disabled = true;
    primaryBtn.style.opacity = ".45";
  }
  // 다운로드 중엔 잠시 뒤 작은 알약으로 접혀 영상을 가리지 않는다. 누르면 다시 펼침.
  const mini = el("button",
    `display:none;width:100%;border:0;cursor:pointer;background:transparent;color:${C.text};font:inherit;text-align:left;font-variant-numeric:tabular-nums;box-sizing:border-box;padding:0`);
  // 축소 패널은 줄글 대신 큰 퍼센트 + 작은 상세 + 진행 바
  const miniRow = el("span", "display:flex;align-items:center;gap:8px;box-sizing:border-box");
  const miniPct = el("span", "font-size:22px;font-weight:700;letter-spacing:-.4px;line-height:1.05;flex:none;box-sizing:border-box", "선택 중");
  const miniDetail = el("span", `font-size:12px;color:${C.sub};flex:1;min-width:0;display:grid;grid-template-columns:minmax(0,auto) auto minmax(0,auto);column-gap:6px;row-gap:0;line-height:1.18;box-sizing:border-box`); // 정보 2열
  const miniHint = el("span", `font-size:11px;color:${C.sub};flex:none;text-align:right;line-height:1;white-space:pre-line;box-sizing:border-box`, "두 번 눌러\n패널 열기");
  miniRow.append(miniPct, miniDetail, miniHint);
  const miniTrack = el("span", "display:block;margin-top:5px;" + trackCss);
  const miniBar = el("i", barCss +
    (forcedColors ? ";forced-color-adjust:none;background:Highlight" : "")); // 축소 바도 확대 바와 같은 고대비 대응
  miniTrack.append(miniBar);
  const miniThumbs = el("span", "display:none;gap:6px;margin-top:5px;overflow:hidden;box-sizing:border-box"); // 썸네일 없으면 빈 여백이 남지 않게 숨김
  mini.append(miniRow, miniTrack, miniThumbs);
  card.append(mini);
  let miniFocused = false, miniOpen = false; // miniOpen: 접힘/펼침 애니메이션 중에도 최종 상태 (포커스를 보이는 쪽으로 옮기기 위해)
  let choiceRow = null; // 이미 받은 항목 선택 행도 접힘/펼침에 함께 따라가게 (안 그러면 축소 패널 아래에 행이 남는다)
  let miniChoicePrev = null; // 선택 행이 접힌 패널에 숨으면 축소 패널에 선택 필요를 표시하고 펼칠 때 원래 문구로 되돌린다
  const markChoiceMini = () => {
    if (miniChoicePrev !== null) return;
    miniChoicePrev = miniPct.textContent;
    miniPct.textContent = "↓ 선택 필요";
    mini.setAttribute("aria-label", "다운로드 패널 펼치기 · 이미 받은 항목 선택 필요");
  };
  const clearChoiceMini = () => {
    if (miniChoicePrev === null) return;
    if (miniPct.textContent === "↓ 선택 필요") miniPct.textContent = miniChoicePrev; // 그사이 새 상태가 덮었으면 그 문구를 유지
    miniChoicePrev = null;
    if (mini._ariaTxt) mini.setAttribute("aria-label", "다운로드 패널 펼치기 · " + mini._ariaTxt);
    else mini.removeAttribute("aria-label");
  };
  const askAlready = async () => { // 이미 받은 항목이 섞인 재다운로드 선택 (영상·이미지만 흐름 공통)
    panel._choosing = true;
    const prevLabel = primaryBtn.textContent;
    primaryBtn.textContent = "선택 항목만 다운로드"; // 다운로드 버튼을 한 번 더 누르면 선택한 항목만 (이미 받은 것 포함) 받는다
    try {
      return await new Promise((resolve) => {
        const row = el("div", "display:flex;gap:8px;margin-top:8px;box-sizing:border-box");
        const mk = (label, val) => {
          const btn = el("button", `flex:1;${btnCss};font-size:15px;white-space:nowrap;box-shadow:inset 0 1px 0 rgba(255,255,255,.35);background:${C.accentBg};color:${C.accent}`, label); // 선택 행도 주버튼과 같은 15px, 줄바꿈 방지
          // 키보드로 골랐으면 행이 사라지며 포커스가 없어지지 않게 보이는 버튼으로 옮긴다 (마우스는 건드리지 않음).
          // 호출 쪽이 선택을 비우거나 다운로드를 시작하면 주 버튼이 비활성화되므로, 그 정리가 끝난 뒤에 판단한다
          btn.onclick = (ev) => { panel._confirmSelected = null; choiceRow = null; row.remove(); if (!ev.detail) setTimeout(() => {
            // 그사이 다른 곳으로 옮긴 포커스(행·닫기·호출 쪽이 옮긴 일시정지 등)는 끌어오지 않는다.
            // 행이 사라져 포커스가 없어졌을 때만 보이는 버튼으로 옮긴다 (본·이미지만 흐름과 동일)
            const ae = root.activeElement;
            if (panel.isConnected && (!ae || !ae.isConnected))
              (miniOpen ? mini : panel._r ? pauseBtn : primaryBtn.disabled ? closeBtn : primaryBtn).focus();
          }, 0); resolve(val); };
          return btn;
        };
        row.append(mk("안 받은 것만", "new"), mk("전체 다운로드", "all"), mk("취소", "cancel"));
        // 확인을 기다리는 사이 스크롤로 접혔으면 행이 축소 패널 아래에 그대로 남는다.
        // 펼칠 때 expand가 flex로 되살리므로 접힌 동안은 숨기고 선택 필요만 알린다
        if (miniOpen) { row.style.display = "none"; markChoiceMini(); }
        choiceRow = row;
        panel._confirmSelected = () => { panel._confirmSelected = null; choiceRow = null; row.remove(); resolve("all"); };
        card.insertBefore(row, actions);
      });
    } finally {
      panel._choosing = false;
      panel._confirmSelected = null;
      if (!panel._r && primaryBtn.textContent === "선택 항목만 다운로드") primaryBtn.textContent = prevLabel;
    }
  };
  // 가만히 있을 때는 접지 않는다. 접힘은 스크롤할 때만 일어나고, 높이 변화는 애니메이션으로 잇는다.
  // 접힘/펼침: 높이만 줄이면 내용이 순간 교체돼 스냅처럼 보인다.
  // 그래서 옛 내용과 미니 알약을 겹쳐 크로스페이드하면서 높이를 ease-in-out으로 잇는다.
  let morphing = false;
  // 접힘/펼침 애니메이션(280ms) 중에 반대 전환이 필요해지면 버리지 않고 끝나면 마저 실행한다.
  // 안 그러면 스크롤로 접는 중에 실패·부분 실패가 끝나도 펼침이 무시돼 이유·다시 받기 버튼이
  // 축소 패널에 숨고, 펼치는 중에 전부 성공해도 접힘이 무시돼 완료 패널이 그대로 남는다
  let morphPending = null, morphFocus = false; // morphFocus: 예약된 펼침 뒤 포커스를 보이는 버튼으로 옮길지
  const runMorphPending = () => {
    const pending = morphPending, focus = morphFocus;
    morphPending = null; morphFocus = false;
    if (!panel.isConnected) return; // 애니메이션 중 닫았으면 예약된 전환·포커스 이동을 닫힌 패널에서 실행하지 않는다
    if (pending === "expand") {
      expand();
      // 펼침이 예약된 동안 호출 쪽 포커스 이동은 축소 패널을 향했으므로, 실제로 펼쳐지면
      // 숨겨지는 축소 패널 대신 보이는 버튼으로 옮긴다 (선택 행이 있으면 그 첫 버튼,
      // 다운로드 중이면 일시정지, 아니면 닫기). 선택 행 동안 주 버튼은 눌러도 막힌다
      if (focus && !miniOpen) (choiceRow ? choiceRow.firstElementChild : panel._r ? pauseBtn : closeBtn).focus();
    } else if (pending === "collapse") collapse();
  };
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
      runMorphPending(); // 애니메이션 중 예약된 반대 전환 마저 실행
    };
    a.onfinish = finish;
    a.oncancel = finish;
  };
  const expand = () => {
    if (morphing) { // 접히는 중이면 버리지 않고 예약 (실패·부분 실패 펼침이 축소 패널에 숨지 않게)
      morphPending = "expand";
      if (root.activeElement === mini || miniFocused) morphFocus = true;
      return;
    }
    if (mini.style.display !== "block") return;
    miniOpen = false;
    clearChoiceMini(); // 선택 행이 다시 보이므로 축소 패널 문구를 원래대로
    if (root.activeElement === mini) miniFocused = true;
    const old = [head, selBtnRow, listEl, progEl, imgBtn, actions, ...(choiceRow ? [choiceRow] : [])];
    const from = panel.offsetHeight;
    // 접을 때 none으로 덮은 display를 원래대로: selBtnRow까지 flex로 되돌리지 않으면
    // 전체 선택 행의 간격·너비가 깨지고, 추출 후 숨긴 이미지 버튼이 다시 나타난다
    old.forEach((e) => { e.style.display = e === listEl || e === actions || e === selBtnRow || e === choiceRow ? "flex" : e === imgBtn && imgShown ? "none" : ""; });
    if (statusEl.textContent) progEl.hidden = false; // 상태가 한 번도 없었으면 빈 진행 바를 보이지 않게
    progEl.style.opacity = "1";
    card.style.padding = "14px 12px"; // 확대 패딩 복원
    panel.style.opacity = "1";
    mini.style.position = "absolute"; mini.style.left = "12px"; mini.style.right = "12px"; mini.style.top = "8px"; // 축소 패딩 위치에서 시작해 점프 방지
    card.style.position = "relative";
    const to = Math.min(card.offsetHeight, innerHeight - 24);
    const done = () => {
      // 애니메이션 중 탭으로 축소 패널에 옮긴 포커스는 숨기는 순간 사라지므로
      // 보이는 쪽으로 옮긴다 (키보드 펼침·예약된 펼침의 기존 이동과 같은 대상)
      const miniHadFocus = root.activeElement === mini;
      mini.style.display = "none";
      mini.style.position = ""; mini.style.left = ""; mini.style.right = ""; mini.style.top = "";
      card.style.position = ""; card.style.transform = ""; card.style.transformOrigin = "";
      panel.style.height = ""; panel.style.overflow = "";
      morphing = false;
      if (miniHadFocus && panel.isConnected)
        (choiceRow ? choiceRow.firstElementChild : panel._r ? pauseBtn : primaryBtn.disabled ? closeBtn : primaryBtn).focus();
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
      runMorphPending(); // 애니메이션 중 예약된 반대 전환 마저 실행
    };
    a.onfinish = finish;
    a.oncancel = finish;
  };
  const collapse = () => {
    if (morphing) { morphPending = "collapse"; morphFocus = false; return; } // 펼치는 중이면 버리지 않고 예약 (전부 성공 접힘·스크롤 접힘)
    if (mini.style.display === "block") return; // 다운로드 중이 아니어도 축소 가능
    miniOpen = true;
    if (choiceRow) markChoiceMini(); // 선택 행이 숨으면 축소 패널에 선택 필요를 남긴다
    const old = [head, selBtnRow, listEl, progEl, imgBtn, actions, ...(choiceRow ? [choiceRow] : [])];
    mini.style.display = "block";
    mini.style.position = "absolute"; mini.style.left = "12px"; mini.style.right = "12px"; mini.style.top = "8px";
    card.style.position = "relative";
    if (root.activeElement && root.activeElement !== mini) mini.focus();
    panel.style.opacity = ".92";
    const to = mini.offsetHeight + 16; // 미니 높이 + 축소 카드 위아래 패딩(8+8)
    morphTo(to, old.filter((e) => e !== progEl), [mini], () => {
      // 접기 시작 때 축소 패널로 옮겼어도 애니메이션 중 탭으로 옛 내용에
      // 옮긴 포커스는 숨기는 순간 사라지므로 축소 패널로 마저 옮긴다
      if (panel.isConnected && old.some((e) => e.contains(root.activeElement))) mini.focus();
      old.forEach((e) => (e.style.display = "none"));
      card.style.padding = "8px 12px"; // 축소 상태는 위아래 여백을 줄인다 (morph 중 mini inset과 일치)
      mini.style.position = ""; mini.style.left = ""; mini.style.right = ""; mini.style.top = "";
      card.style.position = "";
    });
  };
  let miniTap = 0, miniTapTimer = null;
  mini.onclick = (e) => {
    if (!e.detail) { expand(); miniFocused = false;
      // 키보드는 바로 펼침. 다운로드 중이 아니면 일시정지는 숨겨져 있어 포커스가 사라지므로
      // 보이는 버튼으로 옮긴다 (선택 행이 있으면 그 첫 버튼 — 주 버튼은 선택 동안 눌러도
      // 막히고 선택 행은 주 버튼보다 앞에 있어 탭으로 닿지 않는다. 주 버튼이 비활성이면 닫기)
      (choiceRow ? choiceRow.firstElementChild : panel._r ? pauseBtn : primaryBtn.disabled ? closeBtn : primaryBtn).focus(); return; }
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
      // 기다리는 사이 완료·실패로 펼쳐졌거나 패널이 닫혔으면 뒤늦은 클릭을 보내지 않는다
      if (!panel.isConnected || !miniOpen) return;
      panel.style.pointerEvents = "none";
      const under = doc.elementFromPoint(x, y);
      panel.style.pointerEvents = "";
      if (under && under !== panel) under.click();
    }, 350);
  };
  // 순서상 가장 위에: z-index 최대 + 문서 맨 뒤 유지.
  // 팝오버 최상위 레이어는 뒤에 반투명 까만 사각형(backdrop)이 생겨 쓰지 않는다
  doc.documentElement.append(panel);
  const topHost = () => { // 전체화면 요소가 video 자체면 자식이 렌더링되지 않아 패널이 사라진다
    const fs = doc.fullscreenElement;
    return fs && fs.tagName !== "VIDEO" ? fs : doc.documentElement;
  };
  const topObs = new MutationObserver(() => {
    if (!panel.isConnected) { topObs.disconnect(); return; }
    const host = topHost();
    if (panel.parentNode !== host || host.lastElementChild !== panel) host.append(panel);
  });
  topObs.observe(doc.documentElement, { childList: true });
  const onFs = () => {
    if (!panel.isConnected) { doc.removeEventListener("fullscreenchange", onFs); return; }
    topHost().append(panel);
  };
  doc.addEventListener("fullscreenchange", onFs);
  const onScroll = (e) => {
    if (!panel.isConnected) { // 패널이 사라졌으면 리스너도 정리 (실행할 때마다 쌓이지 않게)
      removeEventListener("scroll", onScroll, { capture: true });
      return;
    }
    // 패널 안(후보 목록 등) 스크롤은 축소로 치지 않는다. 안 그러면 목록을 스크롤하려 할 때마다 접혀 후보를 볼 수 없다
    if (e.composedPath ? e.composedPath().includes(panel) : e.target === panel) return;
    // 모든 화면에서 스크롤하면 축소 패널로 변경
    // 스크롤로는 닫지 않는다. ✕를 누를 때까지 축소만 된다.
    if (!panel._r && selectedImgs.size && !selected.size && miniPct.textContent === "선택 중") miniPct.textContent = "이미지 선택 중"; // 완료·실패 문구는 덮지 않음
    collapse();
  };
  addEventListener("scroll", onScroll, { passive: true, capture: true });
  const onKey = (e) => {
    if (!panel.isConnected) { // 패널이 사라졌으면 리스너도 정리
      removeEventListener("keydown", onKey, true);
      return;
    }
    // 다운로드 중·전체화면 중에는 Esc를 가로채지 않는다. 사이트 입력 칸·편집 중·한글 조합
    // 취소·수식 키 조합의 Esc도 그쪽 몫이라 패널을 닫지 않는다 (섀도우 DOM 안 입력 칸 포함)
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    const editing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""));
    if (e.key === "Escape" && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey &&
        !editing && !panel._r && !doc.fullscreenElement) { panel._stopMedia?.(); panel.remove(); } // 닫으면 남겨둔 미디어 바도 즉시 정리
  };
  addEventListener("keydown", onKey, true);
  const onResize = () => { // 회전·창 크기 변경 뒤 드래그한 패널이 화면 밖에 남지 않게 (접힘/펼침·다운로드 중에도 같은 경계)
    if (!panel.isConnected) { removeEventListener("resize", onResize); return; }
    clampPanel();
  };
  addEventListener("resize", onResize);

  // 미디어 바: 무음 오디오가 만드는 미디어 세션 표시를 진행 상태로 바꾼다 (알림 권한 불필요).
  let mediaOn = false, lastMedia = 0, barAnim = null, lastFrac = null;
  const mediaBar = (txt, frac, force) => {
    if (!mediaOn || !("mediaSession" in navigator)) return;
    const now = Date.now();
    if (!force && now - lastMedia < 1000) return; // 미디어 바 갱신은 1초에 한 번까지
    lastMedia = now;
    try {
      const pct = frac != null ? Math.round(Math.min(100, Math.max(0, frac * 100))) : null;
      const paused = txt === "일시정지됨"; // 패널만 일시정지고 미디어 바는 계속 "다운로드 중"이면 상태가 어긋난다
      const ended = /^(완료|실패:|취소)/.test(txt) || /^이미지 \d+개 저장/.test(txt); // 완료·실패·취소(이미지만 부분 실패·새 탭 포함) 뒤에도 재생 중으로 보이면 안 된다
      const retrying = /재시도 중/.test(txt); // 확대·축소 패널은 주황 재시도 문구인데 미디어 바 제목만 "다운로드 중"이면 같은 불일치
      navigator.mediaSession.metadata = new MediaMetadata({
        title: pct != null && pct < 100 ? `${paused ? "일시정지됨" : retrying ? txt.split(" · ")[0] : "다운로드 중"} ${pct}%` : txt,
        artist: title,
        album: txt,
        artwork: thumbSrc ? [{ src: thumbSrc }] : [],
      });
      navigator.mediaSession.playbackState = paused || ended ? "paused" : "playing"; // 재생 버튼을 누르면 play 핸들러가 다운로드를 재개한다 (종료 뒤 버튼은 실행 중 가드가 막음)
      if (pct != null) {
        // 재생 속도를 1로 두면 바가 숫자보다 혼자 앞서 올라간다. 속도를 0으로 고정하고
        // 위치만 실제 진행률로 갱신해 숫자와 바를 맞춘다 (0을 거부하면 아주 느린 속도로)
        // 전체를 100초로 두면 왼쪽 숫자가 퍼센트(0:45 = 45%)로 읽힌다
        const pos = Math.round(Math.min(1, Math.max(0, frac)) * 100);
        try { navigator.mediaSession.setPositionState({ duration: 100, position: pos, playbackRate: 0 }); }
        catch { navigator.mediaSession.setPositionState({ duration: 100, position: pos, playbackRate: 0.001 }); }
      }
    } catch {}
  };
  const announce = (txt) => { // 같은 문구 반복 시에도 라이브 영역이 다시 알리게 끝 공백을 번갈아 붙임
    liveEl.textContent = liveEl.textContent === txt ? txt + "\u00a0" : txt;
  };
  let vidLabel = "", lastMiniKey = "", lastStatusTxt = "", lastBarColor = "", lastMiniPct = ""; // 영상 개수 / 축소 상세·상태 문구·바 색 캐시 (같은 값이면 DOM을 다시 쓰지 않음)
  const infoRank = (part) => /재시도 중/.test(part) ? -2 : /^이미지 \d+\/\d+/.test(part) ? -1 : /남은/.test(part) ? 0 : /[KMG]B\/s/.test(part) ? 1 : /^(영상|이미지) \d+\/\d+/.test(part) ? 3 : /[KMG]B/.test(part) ? 2 : 4; // 이미지 개수·남은 시간·속도(GB/s 포함)·받은 양·영상 개수 순
  const setStatus = (txt, frac, say, forceMedia) => {
    if (vidLabel && /[KMG]B/.test(txt) && !txt.startsWith("영상 ")) txt = vidLabel + " · " + txt;
    if (/[KMG]B/.test(txt)) { // 확대 정보 순서 항상: 남은 시간(있으면 맨 앞)·속도·받은 양·영상 개수
      txt = txt.split(" · ").sort((a, b) => infoRank(a) - infoRank(b)).join(" · ");
    }
    if (frac != null) lastFrac = frac;
    progEl.hidden = false;
    if (txt !== lastStatusTxt) { lastStatusTxt = txt; statusEl.textContent = txt; }
    if (say) announce(txt);
    // 부분 실패(완료 · 일부 실패)는 실패 알림으로, 새 탭 직접 저장은 완료 알림이 아니다.
    // 분기를 하나로 묶어야 소리가 꺼진 상태에서 실패 진동과 완료 진동이 겹치지 않는다
    const failedSay = /실패/.test(txt), doneSay = /^완료/.test(txt) && !failedSay && !/새 탭/.test(txt);
    if (say && failedSay) {
      if (vibOn) try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch {}
      if (sndOn) playDoneSound("fail");
    } else if (say && doneSay) {
      if (vibOn) try { navigator.vibrate && navigator.vibrate(600); } catch {}
      if (sndOn) playDoneSound();
    }
    mediaBar(txt, frac, say || forceMedia); // 진행·완료·실패를 미디어 바에도 표시
    // 부분 실패·새 탭은 비율이 없어 첫 문구만 보면 축소 패널에 "완료"/"이미지 N개 저장"으로만 보여
    // 실패 알림·빨간 바와 어긋난다. 스크롤로 접힌 뒤에도 일부 실패·새 탭 확인이 보이게 한다.
    // 라이브 부분 저장은 비율이 1이라 "완료"로만 보여 전부 받은 줄 알게 되므로 같은 기준으로 표시한다
    // (실패·새 탭이 함께 있으면 그쪽이 먼저다)
    // 취소 뒤 일부가 저장돼도 첫 조각만 쓰면 "취소했어요"로만 보여 저장된 파일이 숨는다
    // (본 흐름·다시 받기 "일부 저장됨", 이미지만 "이미지 N개 저장됨" 공통)
    const miniPctTxt = /실패/.test(txt) && !txt.startsWith("실패") ? "↓ 일부 실패"
      : /새 탭/.test(txt) ? "↓ 새 탭 확인"
      : /라이브면/.test(txt) ? "↓ 라이브 부분"
      : /^취소/.test(txt) && /저장됨/.test(txt) ? "↓ 취소 · 일부 저장"
      : frac != null && frac >= 1 ? "↓ 완료" : frac != null ? `↓ ${Math.round(Math.min(1, Math.max(0, frac)) * 100)}%`
      : "↓ " + txt.split(" · ")[0]; // 100%면 축소 패널에 완료라고 표시 // 압축 해제된 본문이 Content-Length보다 크면 100%를 넘겨 표시됐다
    if (miniPctTxt !== lastMiniPct) { lastMiniPct = miniPctTxt; miniPct.textContent = miniPctTxt; }
    const retrying = /재시도/.test(txt);
    const pausedMini = txt === "일시정지됨" && frac != null; // 축소 패널 큰 퍼센트 옆에도 일시정지 표시 (비율 없으면 큰 글자가 이미 "일시정지됨"이라 중복 안 함)
    const barColor = forcedColors ? "Highlight" // 고대비에선 상태색이 강제 팔레트에 묻히지 않게 (확대·축소 바 공통)
      : retrying ? "#ff9f0a" // 재시도 주황, 완료 초록, 실패(부분 실패 포함) 빨강, 취소 회색
      : /실패/.test(txt) ? C.danger
      : /^완료/.test(txt) && !/새 탭/.test(txt) ? "#30d158"
      : /^취소/.test(txt) ? C.sub : C.accent;
    if (barColor !== lastBarColor) { lastBarColor = barColor; barEl.style.background = barColor; miniBar.style.background = barColor; }
    const miniParts = pausedMini ? [txt] : txt.split(" · ").filter((part) => /재시도 중/.test(part) || /(영상|이미지) \d+\/\d+|[KMG]B(?!\/s)|[KMG]B\/s|남은/.test(part)) // GB/s 속도도 축소 패널에서 빠지지 않게
      .sort((a, b) => (/^(영상|이미지) \d+\/\d+/.test(a) ? 3 : infoRank(a)) - (/^(영상|이미지) \d+\/\d+/.test(b) ? 3 : infoRank(b))); // 윗줄 남은 시간·속도, 아랫줄 받은 양·개수
    const miniKey = miniParts.join("\u0001");
    if (miniKey !== lastMiniKey) {
      lastMiniKey = miniKey;
      const cells = [];
      miniParts.forEach((part, i) => {
        cells.push(el("span", "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box" +
          (pausedMini ? ";grid-column:1/-1" : ""), part)); // 재시도·일시정지 문구는 한 칸에 잘리지 않게 전체 너비
        if (i % 2 === 0 && miniParts[i + 1] !== undefined) cells.push(el("span", `color:${C.border};box-sizing:border-box`, "|")); // 열 구분
      });
      miniDetail.replaceChildren(...cells);
    }
    if (frac != null) miniBar.style.width = Math.min(100, Math.max(0, frac * 100)) + "%";
    if (mini._ariaTxt !== txt) { mini._ariaTxt = txt; mini.setAttribute("aria-label", "다운로드 패널 펼치기 · " + txt); }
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
    } else if ((frac != null || (!panel._r && !say)) && barAnim) {
      // 최종 문구(취소·실패·부분 실패, frac 없음·say)는 바를 취소하지 않는다.
      // 이미지만·다시 받기 흐름은 최종 문구 전에 panel._r가 꺼져 있어, 취소하면
      // 진행 중이던 위치에 멈추는 확정 동작 대신 바가 왼쪽 40%로 튀었다.
      // 멈춤(pause)은 각 흐름이 최종 문구 뒤에 본 흐름과 같은 방식으로 한다
      barAnim.cancel(); barAnim = null; barEl.style.transform = "";
    }
  };
  let controller = null;
  // 백그라운드 유지 구조(동영상·이미지 공통): WakeLock + 무음 오디오 keepalive + 미디어 바 + beforeunload 가드.
  // 정리는 panel._cleanup에 넣어 두고, 최종 문구를 미디어 바에 남긴 뒤 호출 쪽이 부른다
  const startBackground = async () => {
    panel._stopMedia?.(); panel._stopMedia = null; // 이전 완료 문구·무음 오디오를 먼저 정리해야 사이트 원래 메타데이터를 제대로 복원·캡처한다
    let wakeLock = null, wakeStopped = false;
    // 재요청 때 이전 센티넬을 놓지 않으면 참조만 덮여 다운로드가 끝나도 화면이 계속 켜져 있고,
    // 정리 뒤 늦게 도착한 요청은 panel._r만 보면 다음 다운로드 중에 붙어 같은 일이 생긴다
    const reqWake = () => navigator.wakeLock?.request("screen").then((w) => {
      if (!wakeStopped && panel._r) { wakeLock?.release().catch(() => {}); wakeLock = w; }
      else w.release().catch(() => {});
    }).catch(() => {}); // await하면 클릭 제스처가 식어 오디오 재생이 막힐 수 있음
    reqWake();
    const onVis = () => { // 숨겨지면 WakeLock이 자동 해제돼 다시 보일 때 재요청
      if (doc.visibilityState === "visible" && panel._r) reqWake();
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
    } catch { // 재생·미디어 세션 설정이 실패하면 오디오를 멈추고 URL도 해제한다 (안 그러면 소리만 남는다)
      try { if (keepAlive) { keepAlive.pause(); keepAlive.src = ""; } } catch {}
      if (keepAliveUrl) URL.revokeObjectURL(keepAliveUrl);
      keepAlive = null; keepAliveUrl = null; mediaOn = false;
    }
    const guard = (e) => { e.preventDefault(); e.returnValue = ""; };
    addEventListener("beforeunload", guard);
    panel._cleanup = () => {
      doc.removeEventListener("visibilitychange", onVis);
      removeEventListener("beforeunload", guard);
      wakeStopped = true; // 정리 뒤 늦게 도착한 WakeLock 요청이 다음 다운로드에 붙지 않게
      wakeLock?.release().catch(() => {}); wakeLock = null;
      mediaOn = false;
      const token = (panel._mediaToken = (panel._mediaToken || 0) + 1);
      const stopMedia = () => {
        if (panel._stopMedia === stopMedia) panel._stopMedia = null; // 닫기·재실행·새 다운로드가 먼저 정리했으면 타이머가 또 실행돼도 새 표시를 덮지 않게
        if (panel._mediaToken !== token) return; // 새 다운로드가 시작됐으면 건드리지 않음
        if (keepAlive) { keepAlive.pause(); keepAlive.src = ""; keepAlive = null; }
        if (keepAliveUrl) { URL.revokeObjectURL(keepAliveUrl); keepAliveUrl = null; }
        if (metadataSet && "mediaSession" in navigator) {
          metadataSet = false;
          navigator.mediaSession.metadata = prevMetadata; // 사이트 원래 값 복원
          try { navigator.mediaSession.setActionHandler("pause", null); navigator.mediaSession.setActionHandler("play", null); } catch {}
          try { navigator.mediaSession.playbackState = "none"; } catch {} // 일시정지·종료 표시가 사이트 원래 미디어에 남지 않게 브라우저 판단으로 되돌림
        }
      };
      panel._stopMedia = stopMedia; // 패널 닫기·북마크릿 재실행·새 다운로드 시작 시 10초를 기다리지 않고 정리할 수 있게
      if (metadataSet) setTimeout(stopMedia, 10000); // 완료·실패 문구가 미디어 바에 잠시 남게
      else stopMedia();
    };
  };
  let failedAux = []; // 실패한 보조 트랙 작업 (다시 받기 버튼용, 실패했을 때만 버튼 표시)
  retryBtn.onclick = async (e) => {
    if (panel._r || !failedAux.length) return;
    const keyboardStart = !e.detail && root.activeElement === retryBtn; // 본 흐름과 동일: 키보드 시작이면 버튼이 숨겨지며 포커스가 사라짐
    const focusHidden = root.activeElement === closeBtn || root.activeElement === primaryBtn; // 시작 때 닫기는 숨겨지고 주 버튼은 꺼져 그 포커스도 사라진다
    const jobs = failedAux; failedAux = [];
    retryBtn.hidden = true;
    panel._r = true;
    controller = new AbortController();
    stampRun(); // 보조 트랙 재시도는 그 재시도 버튼 누른 시간
    primaryBtn.disabled = true;
    primaryBtn.style.opacity = "1"; // 다시 받는 중 주버튼이 비활성 투명도로 흐려지지 않게
    primaryBtn.textContent = "받는 중…";
    cancelBtn.hidden = false;
    pauseBtn.hidden = false;
    subRow.style.display = "flex";
    closeBtn.style.display = "none";
    panel._paused = false;
    pauseBtn.textContent = "일시정지";
    pauseBtn.setAttribute("aria-pressed", "false");
    if (keyboardStart || focusHidden) (miniOpen ? mini : pauseBtn).focus(); // 마우스 시작은 건드리지 않음 (숨겨지거나 꺼지는 버튼에 있던 포커스만 옮김)
    setStatus("오디오/자막 다시 받는 중…", 0, true); // "실패한"을 넣으면 setStatus가 실패 알림(진동·소리)·빨간 바로 읽는다. 재시도는 무알림이 확정
    jobStart();
    jobs.forEach((job2, i) => jobAdd("aux:" + i, job2.est || 0));
    // 보조 트랙 다시 받기도 본 다운로드와 같은 백그라운드 구조로 받는다.
    // 없으면 앱 전환 시 페이지가 얼어 재시도가 끊기고 미디어 바·WakeLock도 없었다
    await startBackground();
    let failed = 0, saved = 0; // 취소해도 이미 저장된 트랙이 있으면 취소 문구에 알린다 (본·이미지만 흐름과 동일)
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      const jobCtrl = new AbortController();
      const stopJob = () => jobCtrl.abort();
      if (controller.signal.aborted) jobCtrl.abort();
      else controller.signal.addEventListener("abort", stopJob, { once: true });
      try { await downloadHls(job.segs, jobCtrl, job.suffix, job.cacheKey, "aux:" + i, job.est || 0); saved++; }
      catch {
        jobFail("aux:" + i);
        if (controller.signal.aborted) { failedAux.push(job, ...jobs.slice(i + 1)); break; }
        failed++; failedAux.push(job);
      } finally { controller.signal.removeEventListener("abort", stopJob); }
    }
    const cancelled = controller.signal.aborted;
    panel._r = false;
    controller = null;
    const focusLost = root.activeElement === pauseBtn || root.activeElement === cancelBtn;
    cancelBtn.hidden = true;
    pauseBtn.hidden = true;
    subRow.style.display = "none";
    closeBtn.style.display = "";
    syncPrimaryBtn();
    if (failedAux.length) retryBtn.hidden = false; // 또 실패하면 버튼을 다시 띄운다
    setStatus(cancelled ? "취소했어요" + (saved ? " · 일부 저장됨" : "") : failed ? "완료 · 오디오/자막 일부 실패" : "완료", failed || cancelled ? null : 1, true);
    if (barAnim) { barAnim.pause(); barAnim = null; } // 취소·실패 시 진행 바를 진행 중이던 위치에 그대로 멈춤 (본 흐름과 동일)
    // 다시 받기 중 스크롤로 접혔으면 실패·취소 이유와 버튼이 축소 패널에 숨는다
    if (!failed && !cancelled) collapse(); else expand();
    // 접히는 중에 실패·취소로 펼침이 예약되면, 일시정지·취소에서 옮긴 포커스가
    // 축소 패널에 있다가 예약된 펼침이 그 패널을 숨기는 순간 다시 사라진다.
    // 본 흐름 종료 정리와 같은 기준으로 펼침 뒤 보이는 버튼으로 마저 옮긴다
    if ((focusLost || miniFocused) && miniOpen && morphPending === "expand") morphFocus = true;
    // 숨겨지는 버튼·축소 패널에 포커스가 있으면 보이는 쪽으로 옮긴다 (본 흐름과 동일)
    if (focusLost || miniFocused) (miniOpen ? mini : closeBtn).focus();
    miniFocused = false;
    panel._cleanup?.(); // 최종 문구가 미디어 바에 잠시 남게 한 뒤 정리 (본 흐름과 동일)
  };
  closeBtn.onclick = () => {
    if (controller) controller.abort();
    panel._stopMedia?.(); // 닫으면 남겨둔 완료 문구·무음 오디오도 즉시 정리
    panel.remove();
  };
  cancelBtn.onclick = () => controller && controller.abort();
  pauseBtn.onclick = () => {
    // 미디어 바 핸들러는 최종 문구를 남기려고 정리 뒤 10초간 살아 있다. 그때
    // 재생/일시정지를 누르면 숨겨진 버튼이 눌려 완료·취소 문구가 일시정지/재개로
    // 덮이므로 실행 중이 아니면 무시한다
    if (!panel._r) return;
    panel._paused = !panel._paused;
    if (barAnim) { if (panel._paused) barAnim.pause(); else barAnim.play(); } // 전체 크기를 모르는 파일의 불확정 바도 일시정지 표시와 함께 멈춤
    pauseBtn.textContent = panel._paused ? "재개" : "일시정지";
    pauseBtn.setAttribute("aria-pressed", panel._paused ? "true" : "false");
    // 일시정지해도 진행 퍼센트는 그대로 둔다. null로 보내면 축소 패널 퍼센트와
    // 진행 바 aria 값이 사라져 얼마나 받았는지 알 수 없었다 (크기를 모를 때만
    // lastFrac가 null이라 불확정 바가 멈춘 채로 남는다)
    if (panel._paused) setStatus("일시정지됨", lastFrac, true);
    else { announce("재개"); jobReport(true); } // 다음 진행까지 "일시정지됨"이 남지 않게 바로 갱신
  };

  // ================= 다운로드 (원본 로직) =================
  const retryAfterMs = (v) => { // 429·503이 알려준 대기 시간을 존중하되 확정 상한 15초 안에서만
    if (!v) return 0;
    // "5s"·"5000ms"·"1,5"처럼 단위·소수점 쉼표를 붙이는 서버도 있어 같은 값으로 읽는다.
    // 못 읽으면 Date.parse가 엉뚱한 과거 날짜로 보거나 NaN이 돼 대기가 0으로 사라지고,
    // 서버가 기다리라고 한 시간보다 먼저 재시도해 429를 다시 받는다 (상한·8번은 그대로)
    const m = String(v).trim().match(/^([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?)?$/i);
    if (m) {
      const unit = (m[2] || "s").toLowerCase();
      const mul = unit.startsWith("ms") || unit.startsWith("millisecond") ? 1 :
        unit === "m" || unit.startsWith("min") ? 60000 : 1000;
      const ms = Number(m[1].replace(",", ".")) * mul;
      // 거대한 값은 곱하면 Infinity가 돼 대기가 0으로 사라진다. 상한으로 먼저 자른다
      return ms === Infinity ? 15000 : Number.isFinite(ms) ? Math.max(0, Math.min(ms, 15000)) : 0;
    }
    const secs = Number(v);
    const ms = secs === Infinity ? 15000 : Number.isFinite(secs) ? Math.min(secs, 15) * 1000 : Date.parse(v) - Date.now(); // 초 숫자 또는 HTTP 날짜
    return Number.isFinite(ms) ? Math.max(0, Math.min(ms, 15000)) : 0;
  };
  async function fetchRetry(url, ctrl, handler, attempt = 0, range) {
    // 타임아웃은 응답 헤더까지만: 본문 전송까지 20초로 묶으면 느린 서버의 큰 FILE·세그먼트는
    // 몇 번 재시도해도 끝까지 못 받고 계속 처음부터 다시 시작한다
    let timedOut = false, retryAfter = 0;
    const ts = headerTimeout(ctrl, 20000, () => { timedOut = true; });
    try {
      const res = await fetch(url, {
        signal: ts.signal,
        // 재시도마다 요청 형태를 바꿔 CORS/Referer 차단을 우회 시도
        credentials: attempt === 1 ? "omit" : undefined,
        referrerPolicy: attempt === 1 ? "no-referrer" : undefined,
        headers: range && attempt < 2 ? { Range: "bytes=" + range[0] + "-" + (range[1] ?? "") } : undefined,
      });
      ts.headers(); // 헤더가 왔으면 본문은 걸리는 만큼 받는다 (취소 연결은 유지)
      if (!res.ok) { retryAfter = retryAfterMs(res.headers.get("retry-after")); try { res.body?.cancel(); } catch {} fail(res.status); }
      return await handler(res);
    } catch (err) {
      ts.headers();
      if (ctrl.signal.aborted) fail("stop");
      // 연결이 끊겨도 웬만하면 중지하지 않는다: 타임아웃·네트워크 오류·429·5xx는
      // 간격을 늘려가며 최대 8번까지 재시도 (403·404 같은 확정 오류는 바로 실패)
      // Range를 거부하는 서버(416)는 범위 없이 다시 받으면 되는 경우가 많다. 범위 헤더는
      // attempt 2부터 빠지므로 그때까지만 재시도하고, 연결 문제가 아니니 대기도 안내도 없이 바로 넘긴다
      const rangeRetry = range && attempt < 2 && err.message === "416";
      // 2번째 시도는 자격증명·Referer를 뺀 형태라, 그 형태만 403·404로 거부하는
      // 서버에선 원래 형태로 되돌릴 기회 없이 즉시 실패로 끝났다. 그때만 한 번
      // 원래 형태로 다시 시도한다 (원래 형태의 403·404는 기존대로 즉시 실패)
      const formRetry = attempt === 1 && /^(403|404)$/.test(err.message || "");
      const retryable = timedOut || err.message === "stall" || err.name === "TypeError" || rangeRetry || formRetry ||
        /^(408|429|5\d\d)$/.test(err.message || "");
      if (retryable && attempt < 8) {
        const showRetry = !rangeRetry && !formRetry;
        if (showRetry) { retryActive++; retryTxt = `연결 재시도 중 (${attempt + 1}/8)`; }
        try {
        if (!panel._paused && showRetry) setStatus(retryTxt, lastFrac, false, true); // 미디어 바에도 바로 표시 (1초 갱신 제한 우회)
        // 대기를 잘게 나눠 취소가 최대 15초 늦게 먹지 않게 (간격·8번 재시도는 그대로)
        const waitMs = rangeRetry || formRetry ? 0 : Math.max(Math.min(1000 * 2 ** attempt, 15000), retryAfter); // 서버가 더 기다리라고 하면 그만큼 (최대 15초)
        for (let waited = 0; waited < waitMs && !ctrl.signal.aborted; waited += 200)
          await sleep(Math.min(200, waitMs - waited));
        // 일시정지 중에 재시도 차례가 와도 새 연결을 열지 않는다. 안 그러면
        // 패널은 "일시정지됨"인데 데이터만 계속 받아 일시정지가 이름뿐이었다
        // (취소하면 바로 빠져나가고, 재시도 간격·8번 상한은 그대로)
        while (panel._paused && !ctrl.signal.aborted) await sleep(200);
        if (ctrl.signal.aborted) fail("stop");
        } finally {
          if (showRetry) { retryActive = Math.max(0, retryActive - 1); if (!retryActive && !ctrl.signal.aborted) jobReport(true); } // 재시도 문구가 진행 중에 남지 않게
        }
        return fetchRetry(url, ctrl, handler, attempt + 1, range);
      }
      fail(timedOut || err.message === "stall" ? "time" : err.name === "TypeError" ? "CORS" : err.message);
    } finally { ts.done(); } // 재시도 재귀는 새 연결을 만들므로 옛 리스너를 놓아도 취소는 새 쪽으로 간다
  }
  const fetchBuf = (url, ctrl, range, onBytes) =>
    fetchRetry(url, ctrl, async (res) => {
      // 206이어도 Content-Range가 없거나 요청 구간과 다르면(다른 오프셋·짧게 잘린 구간)
      // 그대로 이어 붙인 파일이 조용히 손상된다. 416으로 던지면 fetchRetry가
      // 범위 헤더를 빼고 전체를 다시 받아 fetchBuf가 구간을 잘라낸다
      if (range && res.status === 206) {
        const cr = crParse(res.headers.get("content-range"));
        if (!cr || cr[0] !== range[0] || cr[1] !== range[1]) {
          try { res.body?.cancel(); } catch {}
          fail("416");
        }
      }
      // 받는 양을 실시간으로 세서 첫 세그먼트가 끝날 때까지 "준비 중"으로 멈춰 보이지 않게 한다.
      // 재시도하면 이미 센 양을 되돌려 이중으로 세지 않는다
      let counted = 0;
      const totalLen = range ? range[1] - range[0] + 1 : clVal(res.headers.get("content-length"));
      const count = (n) => { if (onBytes && n) { counted += n; onBytes(n, totalLen); } };
      // 구간 길이가 요청과 다르면(짧게 잘렸거나 더 길게 온 본문) 그대로 이어 붙인 파일이
      // 조용히 손상된다. 416으로 던지면 fetchRetry가 범위 없이 전체를 다시 받아 잘라낸다
      const checkRange = (out) => {
        if (range && out.byteLength !== range[1] - range[0] + 1) fail("416");
        return out;
      };
      try {
        if (!res.body?.getReader) {
          const buf = await withIdle(res.arrayBuffer(), () => res.body?.cancel());
          const out = checkRange(range && res.status === 200 ? buf.slice(range[0], range[1] + 1) : buf);
          count(out.byteLength);
          return out;
        }
        const reader = res.body.getReader();
        const chunks = [];
        let pos = 0, total = 0;
        for (;;) {
          const { done, value } = await withIdle(reader.read(), () => reader.cancel());
          if (done) break;
          chunks.push(value);
          total += value.byteLength;
          if (range && res.status === 200) // 범위 밖 바이트는 세지 않는다
            count(Math.max(0, Math.min(pos + value.byteLength, range[1] + 1) - Math.max(pos, range[0])));
          else count(value.byteLength);
          pos += value.byteLength;
          // Range를 무시하고 전체 파일을 200으로 주는 서버는 구간 끝까지만 읽고 끊는다.
          // 안 그러면 구간마다 파일 전체를 받아 회선·메모리를 낭비한다 (잘라내는 결과는 동일)
          if (range && res.status === 200 && pos > range[1]) {
            try { await reader.cancel(); } catch {}
            break;
          }
          // 206인데 구간보다 길게 보내는 서버는 끝까지 받아봐야 checkRange에서 416으로
          // 버려진다. 넘는 순간 끊어 회선·메모리를 아낀다 (결과는 같은 416 재시도)
          if (range && res.status === 206 && total > range[1] - range[0] + 1) {
            try { await reader.cancel(); } catch {}
            fail("416");
          }
        }
        const buf = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
        return checkRange(range && res.status === 200 ? buf.slice(range[0], range[1] + 1) : buf).buffer;
      } catch (err) {
        if (onBytes && counted) onBytes(-counted);
        throw err;
      }
    }, 0, range);
  const attr = (line, name) => {
    // 속성 목록을 따옴표 안까지 존중하며 읽는다. 정규식으로 찾으면 NAME="English,TYPE=SUBTITLES"처럼
    // 따옴표 값 안에 든 ,TYPE= 패턴이 진짜 TYPE을 가로채 엉뚱한 트랙을 고른다.
    // 이름은 통째로 비교해 AVERAGE-BANDWIDTH를 BANDWIDTH로 오인하지 않고, 소문자 이름(bandwidth=)도 받는다.
    // URI=""처럼 빈 따옴표 값은 빈 값으로 읽어야 URI 없음 검사가 동작한다.
    // URI='audio.m3u8'처럼 작은따옴표로 감싸는 인코더도 있어 같은 기준으로 읽는다.
    // 안 그러면 주소에 따옴표가 붙어 404가 나고, CODECS='avc1…,mp4a…'는 쉼표에서
    // 잘려 muxed 판정이 빗나가며, LANGUAGE='ko'는 한국어 트랙으로 못 알아본다.
    // 단 Director's처럼 값 중간에 든 작은따옴표는 감싼 게 아니므로 그대로 둔다
    let s = line.slice(line.indexOf(":") + 1);
    while (s) {
      s = s.replace(/^[\s,]+/, "");
      const eq = s.indexOf("=");
      if (eq < 0) break;
      if (s.slice(0, eq).includes(",")) { s = s.slice(s.indexOf(",") + 1); continue; } // = 없는 항목이 다음 속성을 삼키지 않게
      // GROUP_ID·FRAME_RATE·AVERAGE_BANDWIDTH처럼 밑줄로 적는 인코더도 같은 기준으로 읽는다
      // (못 읽으면 오디오 그룹 연결·최고 화질 판정·언어 선택이 빗나간다, 값은 그대로 둠)
      const key = s.slice(0, eq).trim().toUpperCase().replace(/_/g, "-");
      s = s.slice(eq + 1).replace(/^\s+/, "");
      let val;
      const q = s[0] === '"' ? '"' :
        s[0] === "'" && /^'[^']*'\s*(,|$)/.test(s) ? "'" : "";
      if (q) {
        const end = s.indexOf(q, 1);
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
  // CODECS에 영상 코덱이 없고 오디오·자막 코덱만 있으면 영상 변형이 아니다.
  // 그런 변형이 BANDWIDTH가 커서 최고 화질로 뽑히면 본편 대신 오디오만 받는다.
  // vp8·vp9 표기와 alac·aac 오디오는 DASH 종류 판정과 같은 기준으로 본다.
  // DTS·TrueHD(mlpa) 오디오나 CEA 자막(c608)만 든 변형, wmv3·h264 표기 영상도 마찬가지다.
  // 안 그러면 오디오 전용 변형이 본편으로 뽑히거나 영상+오디오 변형이 오디오로 밀린다
  // 안 그러면 vp9+opus 변형이 오디오 전용으로 밀리거나 alac 전용 변형이 본편으로 뽑힌다
  // AC-4(ac-4)·MPEG-H(mha1·mhm1) 오디오도 마찬가지다. 빠지면 그 오디오 전용 변형이
  // 영상 변형으로 뽑히거나, 소리까지 든 변형을 muxed로 못 봐 오디오를 중복으로 받는다
  // VVC(vvc1·vvi1)·EVC(evc1)·AV2(av02)·H.266 영상도 마찬가지다. 빠지면 소리까지 든
  // 변형이 오디오 전용으로 밀리고 muxed로 못 봐 오디오를 중복으로 받으며, DASH에서도
  // 영상 종류로 못 알아본다
  // WMA(wmav2)·MP3·Speex 오디오도 마찬가지다. 빠지면 그 오디오 전용 변형이 본편으로
  // 뽑히거나, 소리까지 든 변형을 muxed로 못 봐 오디오를 중복으로 받는다
  // H.263(s263·h263)·MPEG-2(mp2v)·Xvid 구형 영상도 마찬가지다. 빠지면 소리까지 든
  // 변형이 오디오 전용으로 밀리고 muxed로 못 봐 오디오를 중복으로 받는다
  const vidCodecRe = /(avc|hvc|hev|dvh|dva|vp0|vp8|vp9|av01|av02|vvc|vvi|evc|mp4v|mp2v|theora|h264|h265|h266|s263|h263|wmv3|vc-?1|divx|xvid|prores|mjpeg)/i;
  const audCodecRe = /(mp4a|ac-3|ec-3|eac3|ac3|ac-?4|mha|mhm|opus|vorbis|flac|alac|aac|dts|mlpa|truehd|samr|sawb|lpcm|ipcm|wma|mp3|speex)/i;
  const nonVideoCodecs = (codecs) => !!codecs && !vidCodecRe.test(codecs) &&
    (audCodecRe.test(codecs) || /(wvtt|stpp|tx3g|c608|c708)/i.test(codecs));
  const parseRange = (v, prevEnd) => {
    // 길이가 숫자가 아니면 범위 끝이 NaN이 돼 깨진 Range 헤더를 보낸다. 유효한 양의 정수
    // 길이·오프셋일 때만 범위를 쓰고, 아니면 범위 없이 전체를 받게 null을 돌려준다.
    // "1,000@2,000" 천 단위 쉼표 표기도 같은 기준으로 읽는다 (못 읽으면 구간마다
    // 파일 전체를 받아 이어 붙인 파일이 깨진다, 깨진 쉼표는 기존대로 null)
    // "1,000 @ 2,000"처럼 @ 앞뒤 공백을 두는 인코더도 같은 기준으로 읽는다
    // (못 읽으면 구간마다 파일 전체를 받아 이어 붙인 파일이 깨진다)
    const [lenS, offS] = String(v).trim().split("@").map((x) => x.trim());
    const numRe = /^(?:\d{1,3}(?:,\d{3})+|\d+)$/;
    if (!numRe.test(lenS) || (offS != null && !numRe.test(offS))) return null;
    const len = +lenS.replace(/,/g, "");
    if (!Number.isSafeInteger(len) || len <= 0) return null;
    const start = offS != null ? +offS.replace(/,/g, "") : prevEnd || 0; // 명시적 @0을 오프셋 없음으로 오인해 이전 끝에서 이어받지 않게
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(start + len - 1)) return null; // 거대한 오프셋은 Infinity가 돼 깨진 Range 헤더를 보낸다
    return [start, start + len - 1];
  };

  const fetchText = async (url, ctrl) => {
    const cached = textCache.get(url);
    // 선택해두고 오래 기다리면 미리 읽은 목록 안 변형·세그먼트 주소의 서명 토큰이
    // 만료돼 403이 난다. 60초 넘은 미리 읽기는 버리고 새로 받는다 (바로 시작하면 그대로 씀)
    if (cached && Date.now() - (cached._at || 0) > 60000) {
      textCache.delete(url);
      cached._ctrl?.abort();
    } else if (cached) {
      textCache.delete(url);
      // 미리 읽기가 응답 없이 멈추면 타임아웃 있는 fetchRetry로 넘어가지 못하고
      // "준비 중"에서 영원히 멈췄다. fetchRetry의 헤더 타임아웃(20초)과 같은 기준으로 끊고 다시 받는다
      let text;
      try {
        text = await Promise.race([cached, sleep(20000).then(() => null),
          new Promise((_, rej) => ctrl.signal.addEventListener("abort", () => rej(new Error("stop")), { once: true }))]);
      } catch (err) { cached._ctrl?.abort(); throw err; } // 취소 뒤에도 미리 읽기 연결이 남아 회선을 쓰지 않게
      if (text) return text;
      cached._ctrl?.abort(); // 타임아웃으로 포기한 미리 읽기가 뒤에서 계속 받아 재시도와 경쟁하지 않게
    }
    // text()로 읽으면 헤더 뒤 본문 멈춤을 감지 못 해 재시도 없이 영원히 걸린다.
    // readAll로 조각마다 idle을 재고, charset 표기는 text()와 같이 존중한다
    return fetchRetry(url, ctrl, async (res) => decodeText(res, await readAll(res)));
  };
  // 다국어 오디오·자막은 DEFAULT가 없으면 첫 번째(엉뚱한 언어일 수 있음)를 받았다.
  // 언어 순위(한국어 먼저, 그 뒤 브라우저 언어)를 DEFAULT 지정보다 먼저 본다
  // 트랙 언어가 ko_KR처럼 밑줄이거나 kor·eng 같은 3글자 코드면 브라우저 언어(ko)와
  // 안 맞아 엉뚱한 언어 트랙을 받았다. 구분자와 흔한 3글자 코드를 같은 언어로 본다.
  // 브라우저·문서 언어가 kor처럼 3글자로 적힌 경우도 2글자로 되돌려 같은 기준으로 맞춘다
  // 흔한 언어만 적어 두면 ukr·nld·swe처럼 목록 밖 3글자 코드 트랙은 브라우저
  // 언어(uk·nl·sv)와 안 맞아 엉뚱한 언어 오디오·자막을 받았다. 자주 나오는
  // ISO 639-2 코드(서지용 변형 포함)를 같은 기준으로 넓힌다
  const lang3 = { ko: "kor", en: "eng", ja: "jpn", zh: "zho|chi", es: "spa", fr: "fra|fre", de: "deu|ger", pt: "por", ru: "rus", it: "ita", ar: "ara", hi: "hin", vi: "vie", th: "tha", id: "ind",
    ms: "msa|may", tl: "fil", uk: "ukr", nl: "nld|dut", sv: "swe", da: "dan", fi: "fin", no: "nor|nob|nno",
    pl: "pol", cs: "ces|cze", el: "ell|gre", he: "heb", fa: "fas|per", ur: "urd", bn: "ben", ta: "tam",
    te: "tel", ml: "mal", kn: "kan", mr: "mar", pa: "pan", gu: "guj", my: "mya|bur", km: "khm", lo: "lao",
    ne: "nep", si: "sin", sw: "swa", am: "amh", az: "aze", kk: "kaz", uz: "uzb", bg: "bul", sr: "srp",
    hr: "hrv", sk: "slk|slo", sl: "slv", lt: "lit", lv: "lav", et: "est", hu: "hun", ro: "ron|rum",
    ca: "cat", eu: "eus|baq", gl: "glg", af: "afr", sq: "sqi|alb", hy: "hye|arm", ka: "kat|geo",
    mn: "mon", ps: "pus", ku: "kur", yi: "yid" };
  // LANGUAGE·lang에 코드 대신 "Korean"·"한국어"·"English (US)"처럼 언어 이름을
  // 적거나, 코드 없이 NAME·Label에만 언어를 적는 인코더도 있다. 이름도 코드와
  // 같은 언어로 보지 않으면 한국어 트랙이 있는데도 엉뚱한 언어를 받는다
  const langName = { korean: "ko", "한국어": "ko", english: "en", "영어": "en", japanese: "ja", "일본어": "ja",
    chinese: "zh", mandarin: "zh", "중국어": "zh", "simplified chinese": "zh", "traditional chinese": "zh",
    spanish: "es", french: "fr", german: "de", portuguese: "pt", "brazilian portuguese": "pt",
    russian: "ru", italian: "it", arabic: "ar", hindi: "hi", vietnamese: "vi", thai: "th",
    indonesian: "id", malay: "ms", filipino: "tl", tagalog: "tl", ukrainian: "uk", dutch: "nl",
    swedish: "sv", danish: "da", finnish: "fi", norwegian: "no", polish: "pl", czech: "cs",
    greek: "el", hebrew: "he", persian: "fa", urdu: "ur", bengali: "bn", tamil: "ta",
    telugu: "te", malayalam: "ml", kannada: "kn", marathi: "mr", punjabi: "pa", gujarati: "gu",
    burmese: "my", khmer: "km", lao: "lo", nepali: "ne", sinhala: "si", swahili: "sw",
    amharic: "am", azerbaijani: "az", kazakh: "kk", uzbek: "uz", bulgarian: "bg", serbian: "sr",
    croatian: "hr", slovak: "sk", slovenian: "sl", lithuanian: "lt", latvian: "lv", estonian: "et",
    hungarian: "hu", romanian: "ro", catalan: "ca", basque: "eu", galician: "gl", afrikaans: "af",
    albanian: "sq", armenian: "hy", georgian: "ka", mongolian: "mn", pashto: "ps", kurdish: "ku",
    yiddish: "yi" };
  const normLang = (v) => {
    // "English (US)"·"Korean [Stereo]"의 괄호 뒤 설명은 언어가 아니고,
    // "Korean 5.1"처럼 이름 뒤에 채널 표기가 붙어도 첫 단어가 언어다
    const full = String(v || "").trim().toLowerCase().replace(/\s*[([][^)\]]*[)\]]\s*$/, "").trim();
    if (langName[full]) return langName[full];
    const first = full.split(/\s+/)[0] || "";
    if (langName[first]) return langName[first];
    const t = (first.split(/[-_]/)[0] || "");
    // nb·nn은 no의 하위 표기, iw·in·ji는 옛 2글자 코드라 같은 언어로 본다
    const alias = t === "nb" || t === "nn" ? "no" : t === "iw" ? "he" : t === "in" ? "id" : t === "ji" ? "yi" : null;
    return alias || Object.keys(lang3).find((k) => lang3[k].split("|").includes(t)) || t;
  };
  // 브라우저 언어는 1순위만 보면, 1순위 트랙이 없을 때 2순위 언어가 있는데도
  // 엉뚱한 언어(첫 트랙)를 받았다. 선호 목록 순서대로 순위를 매겨 고른다
  const prefPairs = [["ko", []]]; // 한국어 트랙을 먼저 고른다 (사용자 결정), 그 뒤는 브라우저 언어 순서
  // [정규화된 언어, 문자·지역 하위 표기] — 같은 언어라도 변형이 다를 수 있다
  for (const raw of (navigator.languages && navigator.languages.length
    ? navigator.languages : [navigator.language || doc.documentElement.lang || ""])) {
    const n = normLang(raw);
    if (n && !prefPairs.some((p) => p[0] === n))
      prefPairs.push([n, String(raw).toLowerCase().split(/[-_]/).slice(1)]);
  }
  const prefLangs = prefPairs.map((p) => p[0]);
  const langRank = (v) => {
    const t = normLang(v);
    const i = t ? prefLangs.indexOf(t) : -1;
    return i < 0 ? Infinity : i;
  };
  const langMatch = (v) => langRank(v) !== Infinity;
  // 언어만 같다고 보면 zh-Hant(번체) 선호인데 먼저 적힌 zh-Hans(간체) 자막을 받거나
  // pt-BR 선호인데 pt-PT 오디오를 받을 수 있다. 같은 언어 순위 안에서는 문자·지역
  // 변형이 맞는 쪽, 변형 표기가 없는 쪽, 다른 변형 순으로 고른다
  // (선호에 변형이 없으면 기존 순서 그대로, 문자 표기가 다르면 지역이 같아도 다른 변형)
  const langSubRank = (v) => {
    const i = langRank(v);
    if (!Number.isFinite(i)) return 0;
    const want = prefPairs[i][1];
    if (!want.length) return 0;
    // 이름 표기의 변형("Brazilian Portuguese"·"Simplified Chinese")도 지역·문자
    // 코드와 같은 변형으로 본다 (안 그러면 변형 없는 쪽에 밀린다)
    const words = String(v || "").toLowerCase().split(/[-_\s()[\]]+/).filter(Boolean);
    const variant = { brazilian: "br", brazil: "br", simplified: "hans", traditional: "hant", taiwan: "tw" };
    const got = [...words.slice(1).map((g) => variant[g] || g),
      ...words.filter((g) => variant[g]).map((g) => variant[g])];
    if (!got.length || (got.length === 1 && langName[got[0]])) return 1;
    const script = (s) => s.find((x) => /^[a-z]{4}$/.test(x));
    if (script(want) && script(got)) return script(want) === script(got) ? 0 : 2;
    return got.some((g) => want.includes(g)) ? 0 : 2;
  };
  // CHARACTERISTICS·Role 없이 이름표(NAME·Label)에만 "English (SDH)"·"Commentary"·
  // "Audio Description"처럼 적는 인코더도 있다. 이름만 보면 부분 트랙이 일반 트랙보다
  // 먼저 적혔을 때 그걸 받으므로, HLS·DASH 같은 기준으로 부분 트랙으로 본다
  // (부분 오디오·자막은 일반 트랙이 없어도 받지 않는다)
  const partialName = (v) => /\b(sdh|forced|commentary|karaoke|captions?)\b|\[cc\]|\(cc\)|audio description|descriptive (audio|video)|described video|enhanced dialogue|dialogue boost|sign language|화면해설|코멘터리|청각장애인|수어/i.test(v || "");
  // CHANNELS·AudioChannelConfiguration의 "5.1/JOC"·"7.1" 표기는 실제 채널이 6·8개다.
  // parseInt로 읽으면 5·7이 돼 "6"으로 적힌 같은 5.1보다 채널이 적다고 밀리고,
  // Atmos(JOC) 트랙이 일반 5.1에 진다. "2.0"(스테레오)·"5.1.2"(높이 채널 포함)처럼
  // LFE가 0이거나 높이 채널이 붙은 표기도 0으로 읽으면 같은 언어에서 밀리므로,
  // 귀·LFE·높이 채널을 합쳐 센다. HLS·DASH 같은 기준으로 실제 채널 수를 센다.
  // "5,1"·"7,1/JOC" 소수점 쉼표 표기도 같은 값이라 구분자를 쉼표로 적어도 센다
  // (둘째 자리는 LFE 0/1뿐이라 천 단위 쉼표와 겹치지 않는다)
  // "5.1ch"·"6ch"·"2 channels"처럼 단위를 붙이는 인코더도 fps·kbps·px 단위 표기와
  // 같은 기준으로 읽는다 (안 읽으면 0이 돼 같은 언어에서 채널 많은 트랙이 밀린다)
  // "5.1-channel"·"2-channel"처럼 하이픈·밑줄로 이어 적는 표기도 같은 기준이다
  const chVal = (v) => {
    const s = String(v || "").trim().split("/")[0].trim().replace(/[\s_-]*(?:ch|channels?)$/i, "");
    if (/^\d+$/.test(s)) return +s;
    const m = s.match(/^(\d+)[.,]([01])(?:[.,](\d+))?$/);
    return m ? +m[1] + +m[2] + (+m[3] || 0) : 0;
  };
  // FRAME-RATE·frameRate의 30000/1001(29.97)·60000/1001 분수 표기는 숫자로 바로
  // 바꾸면 NaN이 돼 0으로 읽히고, 대역폭·해상도 동률에서 먼저 적힌 낮은 프레임이
  // 최고 화질로 뽑힌다. "59.94fps"·"60 fps" 단위 표기와 "29,97" 소수점 쉼표도
  // 같은 이유로 0이 되므로, HLS·DASH 같은 기준으로 함께 읽는다 (깨진 값은 0)
  const frVal = (v) => {
    let t = String(v || "").trim().replace(/\s*(fps|hz)$/i, "");
    if (/^\d+,\d+$/.test(t)) t = t.replace(",", "."); // 소수점 쉼표만 (분수 안 쉼표는 그대로 둬 깨진 값으로)
    const p = t.split("/");
    if (p.length > 2) return 0;
    const n = Number(p[0]), d = p.length > 1 ? Number(p[1]) : 1;
    const fr = n / d;
    return n > 0 && d > 0 && Number.isFinite(fr) ? fr : 0;
  };
  // BANDWIDTH·bandwidth에 "5,000,000" 천 단위 쉼표나 "5000kbps"·"5M" 단위를 붙이는
  // 인코더는 숫자로 바로 바꾸면 NaN이 돼 0으로 읽히고, 해상도까지 없거나 동률이면
  // 먼저 적힌 저화질이 최고 화질로 뽑힌다. HLS·DASH 같은 기준으로 읽는다 (깨진 값은 0).
  // "5,5Mbps"·"0,8M" 소수점 쉼표도 단위가 있을 때만 읽는다 (소수 부분 1~2자리라
  // 천 단위 쉼표와 겹치지 않고, 단위 없는 "5,5"는 깨진 값으로 기존대로 0)
  // "5Mbit/s"·"5000kbit/s" 표기도 같은 기준으로 읽는다 (단 "5MB/s"는 바이트라
  // 8배 차이가 나므로 읽지 않고 깨진 값으로 둔다)
  // "5Mb/s"·"5000Kb/s"처럼 소문자 b(비트)로 줄여 적는 표기도 같은 기준이다
  // (대문자 B/s는 바이트라 아래에서 먼저 거른다)
  // "5 Mbit / s"·"5 Mb / s"처럼 슬래시 양쪽에 공백을 두는 표기도 같은 기준이다
  // (공백을 먼저 붙여야 "5 MB / s" 바이트 표기도 아래에서 걸러진다)
  // "5M bit/s"·"5M b/s"·"5M bps"처럼 접두사와 단위 사이에 공백을 두는 표기도
  // 같은 기준이다 (대문자 B 바이트 표기 "5M B/s"·"5M Bps"는 붙이지 않아 걸러진다)
  const bwVal = (v) => {
    let t = String(v || "").trim().replace(/\s*\/\s*/g, "/")
      .replace(/([gmkGMK])\s+(bits?\/s)/gi, "$1$2")
      .replace(/([gmkGMK])\s+(bps|b\/s)/g, "$1$2");
    if (/B\/s$/.test(t)) return 0; // MB/s·KB/s 바이트 표기 (Mb/s 비트 표기와 구분)
    if (t.includes(",")) {
      if (/^\d{1,3}(,\d{3})+(\.\d+)?\s*(gbps|mbps|kbps|bps|g|m|k|[gmk]?bits?\/s|[gmk]b\/s)?$/i.test(t)) t = t.replace(/,/g, "");
      else if (/^\d+,\d{1,2}\s*(gbps|mbps|kbps|bps|g|m|k|[gmk]?bits?\/s|[gmk]b\/s)$/i.test(t)) t = t.replace(",", ".");
      else return 0;
    }
    const m = t.match(/^(\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*(gbps|mbps|kbps|bps|g|m|k|[gmk]?bits?\/s|[gmk]b\/s)?$/i);
    if (!m) return 0;
    const unit = (m[2] || "").toLowerCase();
    const mul = unit.startsWith("g") ? 1e9 : unit.startsWith("m") ? 1e6 : unit.startsWith("k") ? 1e3 : 1;
    const bw = +m[1] * mul;
    return Number.isFinite(bw) && bw > 0 ? bw : 0;
  };
  // audioSamplingRate에 "48,000" 천 단위 쉼표나 "48kHz"·"44.1k" 단위를 붙이는
  // 인코더는 쉼표에서 쪼개면 48로, 숫자로 바로 바꾸면 NaN이 돼 0으로 읽히고,
  // 대역폭·채널 수 동률에서 44100 트랙에 밀린다. BANDWIDTH와 같은 기준으로
  // 읽되, 목록 표기("44100 48000"·"44100,48000")는 가장 큰 값을 쓴다 (깨진 값은 0)
  const srVal = (v) => {
    const one = (t) => {
      if (t.includes(",")) {
        if (/^\d{1,3}(,\d{3})+(\.\d+)?(khz|hz|k)?$/i.test(t)) t = t.replace(/,/g, "");
        else if (/^\d+,\d{1,2}(khz|k)$/i.test(t)) t = t.replace(",", "."); // "44,1kHz" 소수점 쉼표 (소수 1~2자리라 천 단위와 안 겹침)
        else return 0;
      }
      const m = t.match(/^(\d+(?:\.\d+)?)(khz|hz|k)?$/i);
      if (!m) return 0;
      const sr = +m[1] * ((m[2] || "").toLowerCase().startsWith("k") ? 1e3 : 1);
      return Number.isFinite(sr) && sr > 0 ? sr : 0;
    };
    // "48 kHz"·"48 k"처럼 단위 앞에 공백이 있어도 한 값으로 본다 (안 그러면 "48 k"는
    // 48로 읽혀 대역폭·채널 동률에서 44100 트랙에 밀린다. "48 kbps"는 단위가 달라 안 붙인다)
    const toks = String(v || "").trim().replace(/(\d)\s+(khz|hz|k)\b/gi, "$1$2").split(/[\s;]+/).filter(Boolean);
    // 천 단위 쉼표가 아닌 쉼표는 목록 구분자다 ("44100,48000"). 단, "44,1kHz"처럼
    // 소수점 쉼표로 보이는 값은 쪼개면 44와 1000이 돼 엉뚱하므로 한 값으로 읽는다
    const vals = toks.flatMap((t) => /^\d{1,3}(,\d{3})+(\.\d+)?(khz|hz|k)?$/i.test(t) ? [one(t)]
      : /^\d+,\d{1,2}(khz|k)$/i.test(t) ? [one(t)] : t.split(",").map(one));
    return vals.length ? Math.max(...vals) : 0;
  };
  // DASH width/height에 "1,920" 천 단위 쉼표나 "1920px" 단위를 붙이는 인코더는
  // 숫자로 바로 바꾸면 NaN이 돼 면적이 0으로 읽히고, 대역폭이 없거나 동률이면
  // 먼저 적힌 저화질이 최고 화질로 뽑힌다. 목록 해상도 표시(probe)와 같은
  // 기준으로 읽는다 (음수·깨진 값은 0이라 AdaptationSet 값으로 폴백한다)
  const dimVal = (v) => {
    const m = String(v || "").trim().match(/^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(px)?$/i);
    if (!m) return 0;
    const d = +(m[1].replace(/,/g, "") + (m[2] || ""));
    return Number.isFinite(d) && d > 0 ? d : 0;
  };
  // DASH SegmentTemplate·SegmentTimeline 숫자에 "90,000"(timescale)·"180,180"
  // (duration)처럼 천 단위 쉼표를 붙이는 인코더는 숫자로 바로 바꾸면 NaN이 돼
  // duration이면 트랙이 통째로 빠지고, timescale이면 1로 폴백돼 세그먼트 수와
  // $Time$이 틀어진다. BANDWIDTH·width 쉼표 표기와 같은 기준으로 읽되, 쉼표가
  // 없는 값은 기존 Number 변환 그대로 둔다 (빈 값 0·음수·Infinity 판정은 호출 쪽)
  const commaNum = (v) => {
    const s = String(v ?? "").trim();
    return /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? Number(s.replace(/,/g, "")) : Number(v);
  };
  // 태그 이름만 대문자로 맞춘다. 속성 이름·열거형 값은 이미 대소문자를 가리지 않는데
  // 태그(#ext-x-key·#extinf·#ext-x-endlist 등)만 소문자면 키를 못 봐 암호화된 조각을
  // 그대로 저장하거나 라이브로 오인했다. 주소·속성값은 대소문자가 의미 있어 그대로 둔다
  const hlsLines = (text) => text.split(/\s*\n\s*/).filter(Boolean)
    .map((l) => l.replace(/^#ext(?:-x(?:-[a-z0-9]+)*|m3u|inf)(?=[:\s]|$)/i, (m) => m.toUpperCase()));
  // EXTINF 길이를 "6,006" 소수점 쉼표로 적는 인코더는 parseFloat가 쉼표에서 끊어
  // 6으로 읽고, 예상 용량(대역폭×길이)이 실제보다 작아져 퍼센트 기준이 틀어진다.
  // FRAME-RATE "29,97"·DASH 기간 "PT1,5M" 소수점 쉼표와 같은 기준으로 읽는다.
  // 제목 구분 쉼표 뒤에 숫자가 아닌 제목이 오면("10,제목") 기존대로 정수 길이만 읽는다
  const extinfVal = (line) => {
    const s = line.slice(8);
    const m = s.match(/^\s*(\d+),(\d+)(?=\s*(?:,|$))/);
    const d = m ? +`${m[1]}.${m[2]}` : parseFloat(s);
    return Number.isFinite(d) && d > 0 ? d : 0;
  };
  async function parsePlaylist(url, ctrl, depth = 0, parentVars = {}) {
    const text = await fetchText(url, ctrl);
    const lines = hlsLines(text);
    if (!lines.some((l) => l.startsWith("#EXTM3U"))) fail("bad");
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
    if (lines.some((l) => is(l, "STREAM-INF"))) {
      if (depth > 3) fail("bad");
      const media = [];
      for (const line of lines) {
        if (!is(line, "MEDIA:") || !attr(line, "URI")) continue;
        // TYPE·DEFAULT는 열거형이라 대소문자를 가리지 않는다 (URI·GROUP-ID 같은 값은 그대로 둠)
        media.push({ type: (attr(line, "TYPE") || "").toUpperCase(), group: attr(line, "GROUP-ID"),
          uri: abs(sub(attr(line, "URI")), url),
          // LANGUAGE 없이 ASSOC-LANGUAGE에만 언어를 적는 인코더도 있어 함께 본다 (없으면 언어 일치 선택이 빗나간다)
          // 둘 다 없고 NAME에만 "한국어"·"Korean"으로 적는 경우도 같은 기준으로 본다
          lang: attr(line, "LANGUAGE") || attr(line, "ASSOC-LANGUAGE") || attr(line, "NAME"),
          def: (attr(line, "DEFAULT") || "").toUpperCase() === "YES",
          auto: (attr(line, "AUTOSELECT") || "").toUpperCase() === "YES",
          // 같은 언어·DEFAULT 조건이면 채널 많은 오디오(5.1 등)가 최고 품질이다.
          // CHANNELS를 안 보면 먼저 적힌 스테레오가 5.1을 이긴다 ("6/JOC"처럼 적히기도 함)
          ch: chVal(attr(line, "CHANNELS")),
          // FORCED 자막은 외국어 대사만 든 부분 자막이고, 화면해설 오디오는 해설이
          // 섞인 트랙이라 본편 보조 트랙으로 받으면 안 된다. 소리 설명까지 든
          // SDH 자막(describes-music-and-sound·transcribes-spoken-dialog만 적힌 경우 포함)도
          // 일반 자막이 있으면 그쪽을 받는다.
          // 부분 트랙만 있을 때만 폴백한다
          partial: (attr(line, "FORCED") || "").toUpperCase() === "YES" ||
            /describes-video|describes-music-and-sound|transcribes-spoken-dialog/i.test(attr(line, "CHARACTERISTICS") || "") ||
            partialName(attr(line, "NAME")) });
      }
      // 변형이 AUDIO/SUBTITLES 그룹을 지정하면 그 그룹 안에서만 고른다. 그룹을 무시하면
      // 다국어 오디오가 여러 그룹일 때 엉뚱한 언어 트랙을 받을 수 있다. 그룹 지정이 없으면
      // 기존대로 전체에서, 지정했는데 맞는 그룹이 없으면 GROUP-ID를 생략한 비표준 항목만 폴백
      const pickMedia = (type, group) => {
        const all = media.filter((m) => m.type === type);
        let pool = group ? all.filter((m) => m.group === group) : all;
        if (group && !pool.length) pool = all.filter((m) => !m.group);
        // 부분 자막(SDH·강제·화면해설 등)과 부분 오디오(화면해설·코멘터리 등)는
        // 일반 트랙이 없어도 받지 않는다 (사용자 결정)
        if (type === "SUBTITLES" || type === "AUDIO") pool = pool.filter((m) => !m.partial);
        // 언어 순위(한국어 먼저)가 DEFAULT보다 먼저다. 같은 순위 안에서는 변형·DEFAULT·채널 수 순
        const full = pool.filter((m) => !m.partial);
        const best = (arr) => arr.reduce((a, m) => !a || m.ch > a.ch ? m : a, null);
        const bestLang = (arr) => arr.reduce((a, m) =>
          !a || langRank(m.lang) < langRank(a.lang) ||
          (langRank(m.lang) === langRank(a.lang) &&
            (langSubRank(m.lang) < langSubRank(a.lang) ||
             (langSubRank(m.lang) === langSubRank(a.lang) &&
              ((m.def && !a.def) || (m.def === a.def && m.ch > a.ch))))) ? m : a, null);
        // 언어 일치가 없으면 DEFAULT, 그다음 AUTOSELECT=YES(플레이어가 자동 선택하는 트랙) 순
        const hit = bestLang(full.filter((m) => langMatch(m.lang))) || best(full.filter((m) => m.def)) ||
          best(full.filter((m) => m.auto)) || best(full) ||
          bestLang(pool.filter((m) => langMatch(m.lang))) || best(pool.filter((m) => m.def)) ||
          best(pool.filter((m) => m.auto)) || best(pool);
        return hit ? hit.uri : null;
      };
      const variants = []; // 최고 화질부터 정렬해 두고, 그 변형 목록이 깨졌으면 다음 변형으로 넘어간다
      lines.forEach((line, idx) => {
        if (!is(line, "STREAM-INF")) return;
        const bwRaw = bwVal(attr(line, "BANDWIDTH")); // "5,000,000"·"5000kbps" 표기 포함
        const avgRaw = bwVal(attr(line, "AVERAGE-BANDWIDTH"));
        // 음수 BANDWIDTH면 유일한 변형도 bestBw(-1)를 못 넘어 통째로 빠진다.
        // BANDWIDTH 없이 AVERAGE-BANDWIDTH만 적는 인코더는 전부 0이 돼 해상도까지 없으면
        // 첫 변형(보통 저화질)이 최고 화질로 뽑혔다. 없을 때만 평균값으로 대신 비교한다
        const bw = bwRaw || avgRaw; // bwVal이 음수·깨진 값을 0으로 거른다
        const res = (attr(line, "RESOLUTION") || "").match(/^\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\s*px)?\s*[x×*]\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\s*px)?(?![\d,])/i); // 1920X1080·1920×1080·공백·"1,920x1,080"·px 표기 인코더도 (목록 해상도 표시와 같은 기준, "19,20x1080" 같은 깨진 쉼표는 부분 일치로 새지 않게 처음부터 읽음)
        const areaRaw = res ? +res[1].replace(/,/g, "") * +res[2].replace(/,/g, "") : 0; // BANDWIDTH 없거나 동률이면 해상도 면적으로 최고 화질 판정
        const area = Number.isFinite(areaRaw) ? areaRaw : 0; // 거대한 해상도는 Infinity 면적이 돼 이후 변형과 비교가 깨진다 (DASH areaOf와 같은 기준)
        const fr = frVal(attr(line, "FRAME-RATE")); // 대역폭·해상도까지 같으면 프레임레이트 높은 쪽이 최고 화질이다 (안 보면 먼저 적힌 30fps가 60fps를 이긴다, 30000/1001 분수 표기 포함)
        // STREAM-INF와 주소 사이에 주석 줄(#로 시작하되 #EXT가 아닌 줄)이 끼면 그 변형이 통째로
        // 빠졌다. 주석만 건너뛰고, 다른 #EXT 태그가 오면 주소 없는 변형으로 보고 멈춘다
        let next = null;
        for (let j = idx + 1; j < lines.length; j++) {
          if (!lines[j].startsWith("#")) { next = lines[j]; break; }
          if (lines[j].startsWith("#EXT")) break;
        }
        if (!next) return;
        const codecs = attr(line, "CODECS") || "";
        variants.push({ bw, area, fr, url: abs(sub(next), url),
          audioGroup: attr(line, "AUDIO"), subGroup: attr(line, "SUBTITLES"),
          videoGroup: attr(line, "VIDEO"),
          // 영상+오디오 코덱이 함께 적힌 변형은 소리까지 든 파일이다
          muxed: vidCodecRe.test(codecs) && audCodecRe.test(codecs),
          nonVideo: nonVideoCodecs(codecs) });
      });
      // 영상 변형 먼저(오디오 전용은 영상 변형이 없을 때만), 그 안에서 최고 화질 순.
      // 최고 화질 변형의 목록만 404·손상인 서버는 낮은 변형이면 받을 수 있는데도
      // 전체가 실패했다. 같은 주소 중복은 한 번만, 서버가 통째로 죽은 경우를 위해
      // 시도는 4개까지만 하고, 전부 실패하면 최고 화질의 실패 이유를 그대로 알린다
      // CODECS가 오디오뿐이어도 VIDEO 그룹이 있으면 영상은 그 렌디션에 따로 있어
      // 오디오 전용 변형으로 밀어내면 안 된다 (아래에서 영상 렌디션을 본편으로 받음)
      const ordered = [...new Map(variants
        .sort((a, b) => ((a.nonVideo && !a.videoGroup) - (b.nonVideo && !b.videoGroup)) || (b.bw - a.bw) || (b.area - a.area) || (b.fr - a.fr))
        .map((v) => [v.url, v])).values()].slice(0, 4);
      if (!ordered.length) fail("no");
      let v = null, chosen = null, firstErr = null;
      for (const candVar of ordered) {
        try { v = await parsePlaylist(candVar.url, ctrl, depth + 1, vars); chosen = candVar; break; }
        catch (err) { if (ctrl.signal.aborted) throw err; firstErr = firstErr || err; }
      }
      if (!v) throw firstErr;
      if (chosen.bw && v.dur) v.est = chosen.bw / 8 * v.dur; // 예상 용량: 대역폭×길이 (조각 평균으로 보정됨)
      // AUDIO 그룹을 지정하지 않은 muxed 변형은 이미 소리가 들어 있어, 다른 변형용
      // 오디오 렌디션을 또 받으면 같은 소리가 중복 파일로 저장된다 (자막은 이득이라 유지).
      // CODECS 표기가 없어 muxed인지 모르면 기존대로 오디오를 받는다
      const audioUrl = chosen.muxed && !chosen.audioGroup ? null : pickMedia("AUDIO", chosen.audioGroup);
      const subUrl = pickMedia("SUBTITLES", chosen.subGroup);
      // 보조 트랙 목록을 못 읽으면 조용히 빼지 않고 세어 완료 문구에 알린다
      // (다운로드 단계 실패만 세면 오디오 없는 파일이 그냥 "완료"로 보인다). 취소는 그대로 던진다
      v.auxFailed = v.auxFailed || 0;
      // 변형 자체는 오디오뿐이고 영상은 VIDEO 그룹 렌디션에 따로 있는 마스터는
      // 변형 세그먼트만 받으면 소리만 있는 파일이 완료로 저장된다. 영상 렌디션을
      // 본편으로 받고 변형 세그먼트는 오디오로 돌린다 (AUDIO 그룹이 따로 있으면 그쪽 우선,
      // 영상 렌디션을 못 읽으면 오디오만이라도 받고 빠졌음을 완료 문구에 알린다)
      const videoUrl = chosen.nonVideo && chosen.videoGroup ? pickMedia("VIDEO", chosen.videoGroup) : null;
      if (videoUrl) {
        try {
          const vv = await parsePlaylist(videoUrl, ctrl, depth + 1, vars);
          if (!audioUrl) v.audio = vv.audio || v.segs;
          if (vv.subs && !v.subs) v.subs = vv.subs;
          v.live = v.live || vv.live;
          v.auxFailed += vv.auxFailed || 0;
          v.segs = vv.segs;
        } catch (err) { if (ctrl.signal.aborted) throw err; v.auxFailed++; }
      }
      if (audioUrl && !v.audio) {
        try { const ap = await parsePlaylist(audioUrl, ctrl, depth + 1, vars); v.audio = ap.segs; v.audioEst = ap.est || 0; }
        catch (err) { if (ctrl.signal.aborted) throw err; v.auxFailed++; }
      }
      if (subUrl && !v.subs) {
        try { const sp = await parsePlaylist(subUrl, ctrl, depth + 1, vars); v.subs = sp.segs; v.subEst = sp.est || 0; }
        catch (err) { if (ctrl.signal.aborted) throw err; v.auxFailed++; }
      }
      return v;
    }
    let keyUrl = null, keyIv = null, keyBad = false, mapUrl = null, mapRange = null, seq = 0, dur = 0;
    let segRangeRaw = null, prevEnd = 0, prevUri = null, gapNext = false, segIdx = 0;
    const segs = [];
    for (const line of lines) {
      if (!line.startsWith("#")) {
        const idx = segIdx++; // IV 파생용 미디어 시퀀스는 건너뛴 구간까지 세어야 한다
        // EXT-X-GAP은 다음 구간이 없음을 알리는 표시라 주소가 있어도 받을 수 없다.
        // 받으려 하면 404 재시도 끝에 전체가 실패하므로 건너뛰고 나머지를 받는다
        if (gapNext) { gapNext = false; segRangeRaw = null; prevUri = null; prevEnd = 0; continue; }
        if (keyBad) fail("enc"); // FairPlay 등 KEYFORMAT이 identity가 아닌 키는 원본 키가 아니라 복호화에 쓸 수 없음
        const uri = abs(sub(line), url);
        // BYTERANGE 오프셋 생략은 같은 파일의 이전 구간 바로 뒤를 뜻한다.
        // 파일이 바뀌었는데 이전 파일 끝에서 이어받으면 엉뚱한 구간을 받는다
        const range = segRangeRaw ? parseRange(segRangeRaw, uri === prevUri ? prevEnd : 0) : null;
        segs.push({ u: uri, k: keyUrl, v: keyIv, n: seq + idx, m: mapUrl, mr: mapRange, r: range });
        prevUri = uri;
        prevEnd = range ? range[1] + 1 : 0;
        segRangeRaw = null;
      } else if (line.startsWith("#EXTINF:")) dur += extinfVal(line); // "6,006" 소수점 쉼표 표기 포함
      else if (line === "#EXT-X-GAP" || is(line, "GAP:")) gapNext = true;
      else if (is(line, "MEDIA-SEQUENCE:")) {
        const seqRaw = commaNum(line.split(":")[1]); // "1,000" 천 단위 쉼표도 (못 읽으면 0이 돼 IV 파생이 틀어진다)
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
        else if (keyFormat && keyFormat.toLowerCase() !== "identity") { keyUrl = keyIv = null; keyBad = true; } // IDENTITY처럼 대문자로 적는 인코더도 원본 키로 본다
        else if (method === "AES-128") {
          if (!attr(line, "URI")) fail("enc"); // 키 주소가 없으면 "null"을 키로 받아 복호화가 깨진다
          keyUrl = abs(sub(attr(line, "URI")), url); keyIv = attr(line, "IV"); keyBad = false;
        }
        else fail("enc"); // SAMPLE-AES 등 미지원 암호화 — 원문 대신 사람 말로 표시
      }
    }
    if (!segs.length) fail("no");
    // ENDLIST가 없으면 라이브·이벤트 방송이라 지금 목록에 있는 구간만 받는다.
    // 그냥 "완료"로 표시하면 전체를 받은 줄 알게 되므로 완료 문구에 알린다
    return { segs, audio: null, subs: null, dur, live: !lines.some((l) => l.startsWith("#EXT-X-ENDLIST")) };
  }


  // ================= DASH (mpd) =================
  async function parseDash(url, ctrl) {
    const text = await fetchText(url, ctrl);
    if (!/<(?:[A-Za-z_][\w.-]*:)?mpd[\s>]/i.test(text)) fail("bad"); // <mpd 소문자·<mpd:MPD 접두사 루트도 같은 기준
    const xml = new DOMParser().parseFromString(text, "text/xml");
    // 요소 이름을 <period> 소문자나 <mpd:Period> 접두사로 적는 MPD도 같은 기준으로 읽는다
    // (XML은 대소문자를 가려 tagName 통째 비교로는 Period부터 통째로 빠진다)
    const tagIs = (el, name) => (el.localName || el.tagName || "").toLowerCase() === name.toLowerCase();
    const hasTag = (el, name) => [...el.getElementsByTagName("*")].some((c) => tagIs(c, name));
    // 속성 이름도 MimeType·BANDWIDTH·mpd:lang처럼 대소문자·접두사로 적는 MPD가 있어
    // 요소 이름과 같은 기준으로 읽는다 (정확한 표기가 있으면 그쪽 우선, 없으면 null)
    const ga = (el, name) => {
      const exact = el.getAttribute(name);
      if (exact != null) return exact;
      const want = name.toLowerCase();
      for (const a of el.attributes || [])
        if ((a.localName || a.name.split(":").pop()).toLowerCase() === want) return a.value;
      return null;
    };
    const hasA = (el, name) => ga(el, name) != null;
    const baseOf = (node, parentBase) => {
      const b = [...node.children].find((c) => tagIs(c, "BaseURL"));
      return b ? abs(b.textContent.trim(), parentBase) : parentBase;
    };
    const mpdBase = baseOf(xml.documentElement, url);
    const parseDur = (v) => {
      // PT30M·PT1H처럼 초가 없거나 일·주 단위, PT1.5M처럼 소수 단위여도 길이를 읽게
      // (못 읽으면 0이 돼 SegmentTemplate 세그먼트 수를 못 셈). 연·월은 길이가 일정하지 않아 제외.
      // PT1,5M 소수점 쉼표(ISO 8601 허용 표기)·pt30m 소문자·앞뒤 공백도 같은 기준으로 읽는다
      // (기간은 소수 필드라 쉼표는 천 단위가 아니라 소수점이다)
      // P0Y0M0DT1H처럼 0인 연·월을 붙여 적는 인코더도 같은 기준으로 읽는다
      // (0은 길이가 일정해 연·월 제외와 충돌이 없고, 0이 아닌 연·월은 기존대로 제외)
      const num = "(\\d+(?:[.,]\\d*)?|[.,]\\d+)"; // 1.2.3·1,2,3 같은 값은 숫자가 아니라 0 길이가 된다
      const zero = "0+(?:[.,]0+)?";
      const m = String(v || "").trim().match(new RegExp(`^P(?:${zero}Y)?(?:${zero}M)?(?:${num}W)?(?:${num}D)?(?:T(?:${num}H)?(?:${num}M)?(?:${num}S)?)?$`, "i"));
      const n = (s) => +(s || "0").replace(",", ".");
      const total = m ? n(m[1]) * 604800 + n(m[2]) * 86400 + n(m[3]) * 3600 + n(m[4]) * 60 + n(m[5]) : 0;
      return Number.isFinite(total) ? total : 0; // 거대한 길이는 Infinity가 돼 세그먼트 루프가 끝나지 않는다
    };
    const dur = parseDur(ga(xml.documentElement, "mediaPresentationDuration"));
    // 라이브(dynamic)인데 mediaPresentationDuration이 없으면 availabilityStartTime부터
    // 지금까지 나온 구간을 계산한다. publishTime 이후 구간은 아직 없을 수 있어 끝을 그 시각으로 묶고,
    // timeShiftBufferDepth가 있으면 그 창 밖의 옛 구간은 이미 사라졌으므로 시작을 당긴다.
    // availabilityStartTime이 없으면 publishTime·창 길이만으로는 세그먼트 번호 기준을 알 수 없어 계산하지 않는다
    const isLive = (ga(xml.documentElement, "type") || "").toLowerCase() === "dynamic";
    const astMs = Date.parse(ga(xml.documentElement, "availabilityStartTime") || "");
    const pubMs = Date.parse(ga(xml.documentElement, "publishTime") || "");
    const tsbd = parseDur(ga(xml.documentElement, "timeShiftBufferDepth"));
    const liveEnd = isLive && Number.isFinite(astMs)
      ? (Math.min(Date.now(), Number.isFinite(pubMs) ? pubMs : Date.now()) - astMs) / 1000 : 0;
    const liveStart = liveEnd > 0 && tsbd ? Math.max(0, liveEnd - tsbd) : 0;
    const periods = [...xml.getElementsByTagName("*")].filter((c) => tagIs(c, "Period"));
    // Period 길이가 생략된 MPD는 다음 Period 시작 시각과의 차이, 마지막 Period는
    // 전체 길이에서 시작 시각을 뺀 값으로 구한다. 안 그러면 duration 기반
    // SegmentTemplate에서 Period마다 전체 길이만큼 세그먼트를 세어 뒷부분이
    // 중복되거나 없는 주소를 요청한다 (시작 시각 정보가 없으면 0으로 두고 호출 쪽 폴백 유지)
    const periodDur = (period) => {
      const explicit = parseDur(ga(period, "duration"));
      if (explicit) return explicit;
      const idx = periods.indexOf(period);
      if (idx > 0 && !hasA(period, "start")) return 0; // 시작을 모르면 차이도 못 구한다
      const start = parseDur(ga(period, "start")); // 첫 Period는 생략하면 0
      const next = periods[idx + 1];
      if (next && hasA(next, "start")) {
        const diff = parseDur(ga(next, "start")) - start;
        if (diff > 0) return diff;
      }
      return idx === periods.length - 1 && dur > start ? dur - start : 0;
    };
    const buildSegs = (adapt, adaptBase, period) => {
      // ContentProtection은 Representation마다 다를 수 있다 (고화질만 DRM이고
      // 낮은 화질은 열려 있는 경우). 보호된 것만 빼고 받을 수 있는 것 중에서 고른다.
      // AdaptationSet 자체에 붙은 보호는 호출 쪽에서 트랙 전체를 제외한다
      const openReps = [...adapt.children].filter((c) => tagIs(c, "Representation") &&
        !hasTag(c, "ContentProtection"));
      // dependencyId가 있는 Representation은 다른 층(기본 층) 없이는 재생이 안 되는
      // 보강 층이라, 대역폭이 크다고 그걸 고르면 못 여는 파일이 된다. 기본 층이 있으면 그쪽만 본다
      const baseReps = openReps.filter((c) => !ga(c, "dependencyId"));
      const reps = baseReps.length ? baseReps : openReps;
      if (!reps.length) return null;
      // BANDWIDTH가 없거나 동률이면 해상도 면적으로 판정 (HLS 변형 선택과 같은 기준).
      // width/height는 Representation이 아니라 AdaptationSet에만 있는 MPD도 있어 둘 다 본다
      const areaOf = (r) => { // 음수 너비·높이가 곱해지면 양수 면적이 돼 엉뚱한 Representation이 최고 화질로 뽑힌다
        // AdaptationSet에는 width/height 대신 maxWidth/maxHeight만 적는 MPD도 있다
        const w = dimVal(ga(r, "width")) || dimVal(ga(adapt, "width")) || dimVal(ga(adapt, "maxWidth"));
        const h = dimVal(ga(r, "height")) || dimVal(ga(adapt, "height")) || dimVal(ga(adapt, "maxHeight"));
        const area = w > 0 && h > 0 ? w * h : 0;
        return Number.isFinite(area) ? area : 0; // 거대한 너비·높이는 Infinity 면적이 돼 비교가 NaN으로 깨진다
      };
      // 음수·Infinity bandwidth는 정렬 비교를 NaN으로 만들어 엉뚱한 Representation을 뽑는다.
      // "5,000,000"·"5000kbps" 표기도 HLS BANDWIDTH와 같은 기준으로 읽는다
      const bwOf = (r) => bwVal(ga(r, "bandwidth"));
      // Representation 쪽 값이 0·빈 값·깨진 표기면 AdaptationSet 쪽 값으로 폴백한다
      // (areaOf와 같은 기준). 안 그러면 세트에 적힌 60fps·5.1·48kHz가 0으로 읽혀
      // 대역폭 동률에서 낮은 쪽이 최고 품질로 뽑힌다
      const frOf = (r) => { // HLS FRAME-RATE와 같은 기준: 대역폭·해상도 동률이면 프레임레이트 높은 쪽 (30000/1001 같은 분수 표기도 읽는다)
        for (const v of [ga(r, "frameRate"), ga(adapt, "frameRate"), ga(adapt, "maxFrameRate")]) {
          const fr = frVal(v);
          if (fr) return fr;
        }
        return 0;
      };
      const chOf = (r) => { // HLS CHANNELS와 같은 기준: 대역폭 동률이면 채널 많은 오디오(5.1 등)가 최고 품질이다
        for (const el of [...r.children, ...adapt.children]) {
          if (!tagIs(el, "AudioChannelConfiguration")) continue;
          const ch = chVal(ga(el, "value"));
          if (ch > 0) return ch;
        }
        return 0;
      };
      const srOf = (r) => { // 대역폭·채널 수까지 같으면 샘플링 레이트 높은 오디오가 최고 품질이다 (목록 표기면 가장 큰 값, "48,000"·"48kHz" 표기 포함)
        for (const v of [ga(r, "audioSamplingRate"), ga(adapt, "audioSamplingRate")]) {
          const sr = srVal(v);
          if (sr) return sr;
        }
        return 0;
      };
      // 같은 세트(같은 언어) 오디오는 채널 많은 쪽이 대역폭보다 먼저다 (둘 다 채널 정보가 있을 때만)
      const rep = reps.sort((a, b) => ((chOf(a) && chOf(b)) ? chOf(b) - chOf(a) : 0) ||
        (bwOf(b) - bwOf(a)) || (areaOf(b) - areaOf(a)) || (frOf(b) - frOf(a)) || (chOf(b) - chOf(a)) || (srOf(b) - srOf(a)))[0];
      const repBase = baseOf(rep, adaptBase);
      // SegmentTemplate/List는 Period 자식으로만 있을 수도 있다 (없으면 단일 파일로 오인해 엉뚱한 주소를 받음)
      const tmpls = [rep, adapt, period]
        .map((n) => [...n.children].find((c) => tagIs(c, "SegmentTemplate"))).filter(Boolean);
      const tAttr = (name) => { // 하위 요소가 일부 속성만 덮어써도 상위 속성이 빠지지 않게 속성별로 상속
        for (const t of tmpls) if (hasA(t, name)) return ga(t, name);
        return null;
      };
      const list = [...rep.children, ...adapt.children, ...period.children]
        .find((c) => tagIs(c, "SegmentList"));
      // 세그먼트 정보는 가장 낮은 단계(Representation>AdaptationSet>Period)의 것이 이긴다.
      // 단계와 무관하게 Template부터 보면, Representation에 SegmentList·SegmentBase가
      // 있는데도 AdaptationSet Template 주소로 받아 없는 파일을 요청한다
      const segKind = [rep, adapt, period]
        .map((n) => { const c = [...n.children].find((x) =>
          ["SegmentTemplate", "SegmentList", "SegmentBase"].some((k) => tagIs(x, k)));
        return c && ["SegmentTemplate", "SegmentList", "SegmentBase"].find((k) => tagIs(c, k)); })
        .find(Boolean);
      // %0Nd 자리 채움은 Number만이 아니라 Time·Bandwidth에도 붙을 수 있고, $$는 이스케이프된 $다.
      // 한 번에 치환해야 "$$Number$"의 안쪽이나 RepresentationID 값 안의 $Number$가
      // 자리표시자로 다시 치환되지 않는다. 자리 채움 폭은 20으로 제한: %0999999999d면
      // padStart가 RangeError로 전체가 실패한다. Bandwidth는 숫자로 정규화해 공백·소수
      // 표기가 주소에 들어가지 않게, Time은 정수 단위로(duration/timescale 부동소수점 오차 방지)
      // 자리표시자를 $number$·$time$처럼 소문자로 적거나 %05D로 적는 인코더도
      // 같은 기준으로 치환한다 (안 그러면 글자 그대로 요청해 404가 난다)
      const fill = (pattern, num, time) => pattern.replace(
        /\$\$|\$RepresentationID\$|\$(Bandwidth|Number|Time)(?:%0(\d+)d)?\$/gi,
        (m, name, w) => m === "$$" ? "$"
          : name == null ? ga(rep, "id") || ""
          : String(name.toLowerCase() === "bandwidth" ? bwOf(rep) || ""
              : name.toLowerCase() === "number" ? num : Math.round(time))
              .padStart(Math.min(+w || 0, 20), "0"));
      const segs = [];
      const byteRange = (v) => {
        // "0-1,000" 천 단위 쉼표·"0 - 1,000" 공백 표기도 HLS BYTERANGE와 같은 기준으로 읽는다
        const m = (v || "").match(/^\s*(\d{1,3}(?:,\d{3})+|\d+)\s*-\s*(\d{1,3}(?:,\d{3})+|\d+)\s*$/);
        if (!m) return null;
        const a = +m[1].replace(/,/g, ""), b = +m[2].replace(/,/g, "");
        return Number.isSafeInteger(a) && Number.isSafeInteger(b) && b >= a ? [a, b] : null; // 거대한 범위는 Infinity Range 헤더가 된다
      };
      if (segKind === "SegmentTemplate") {
        const init = tAttr("initialization");
        const media = tAttr("media");
        if (!media) return null;
        const timescaleRaw = commaNum(tAttr("timescale"));
        const timescale = Number.isFinite(timescaleRaw) && timescaleRaw > 0 ? timescaleRaw : 1; // 음수 timescale이면 세그먼트 수가 음수가 돼 전부 빠진다
        const startAttr = tAttr("startNumber");
        const startRaw = startAttr == null ? 1 : commaNum(startAttr);
        const startNumber = Number.isSafeInteger(startRaw) && startRaw >= 0 ? startRaw : 1; // 명시적 0은 유지, 문자·음수·소수는 $Number$에 그대로 들어가 404가 난다
        // presentationTimeOffset이 있으면 $Time$·타임라인 t는 0이 아니라 그 값부터 시작한다
        const ptoRaw = commaNum(tAttr("presentationTimeOffset"));
        const pto = Number.isFinite(ptoRaw) && ptoRaw > 0 ? ptoRaw : 0;
        const timeline = tmpls.flatMap((t) => [...t.children])
          .find((c) => tagIs(c, "SegmentTimeline"));
        const times = [];
        let numBase = 0; // 라이브 창이 밀렸으면 $Number$도 그만큼부터 시작한다
        const periodStart = periods.indexOf(period) === 0 ? 0
          : hasA(period, "start") ? parseDur(ga(period, "start")) : null;
        if (timeline) {
          let t = 0;
          const sEls = [...timeline.children];
          sEls.forEach((seg, si) => {
            const tRaw = ga(seg, "t") ? commaNum(ga(seg, "t")) : NaN;
            if (Number.isFinite(tRaw) && tRaw >= 0) t = tRaw; // 문자 t면 이후 $Time$이 전부 NaN 주소가 된다
            const d = commaNum(ga(seg, "d"));
            if (!Number.isFinite(d) || d <= 0) return; // d가 없거나 0·음수면 같은 세그먼트를 중복으로 받는다
            const rRaw = commaNum(ga(seg, "r"));
            let r = rRaw > 0 ? Math.floor(rRaw) : rRaw === -1 ? -1 : 0; // -2 같은 잘못된 음수면 세그먼트가 통째로 빠진다
            if (r === -1) { // r=-1은 다음 S 시작이나 Period 끝까지 반복한다는 뜻이라 그대로 두면 구간이 통째로 빠진다
              const nextT = sEls.slice(si + 1).map((s) => commaNum(ga(s, "t")))
                .find((v) => Number.isFinite(v) && v > t);
              // 끝 시각은 t와 같은 기준(presentationTimeOffset 포함)으로 맞춰야 한다.
              // 오프셋을 빼면 그만큼 세그먼트가 모자란 채 "완료"로 저장된다
              const pd = periodDur(period);
              const livePd = !pd && liveEnd > 0 && periodStart != null ? Math.max(0, liveEnd - periodStart) : 0;
              const endT = nextT ?? (pd ? pto + pd * timescale : livePd ? pto + livePd * timescale : 0);
              r = endT > t ? Math.ceil((endT - t) / d) - 1 : 0; // 끝을 모르면 최소 1개는 받는다
            }
            for (let i = 0; i <= r && times.length < 20000; i++) {
              if (!Number.isFinite(t)) break; // 거대한 d를 더하면 t가 Infinity가 돼 $Time$ 주소가 깨진다
              times.push(t); t += d;
            }
          });
        } else {
          const segDurRaw = commaNum(tAttr("duration"));
          const segDur = Number.isFinite(segDurRaw) && segDurRaw > 0 ? segDurRaw / timescale : 0; // 음수·Infinity duration이면 세그먼트가 비거나 루프가 끝나지 않는다
          const totalDur = periodDur(period) || dur; // Period 길이를 구할 수 없으면 기존대로 전체 길이로 셈
          if (!Number.isFinite(segDurRaw) || segDurRaw <= 0 || segDur <= 0) return null; // duration 자체가 잘못됐으면 기존대로 제외
          let count;
          if (totalDur) {
            // segDur가 0으로 언더플로하거나 Infinity로 넘치면 세그먼트가 통째로 빠졌다.
            // $Time$은 timescale 단위라 i*duration이 정확하고, 개수는 최소 1개·상한 20000으로 묶는다
            count = Math.max(1, Math.min(Math.ceil(totalDur / segDur) || 1, 20000));
          } else if (liveEnd > 0 && periodStart != null) {
            // 라이브: 지금까지 나온 부분만. 아직 안 끝난 마지막 구간은 세지 않고(floor),
            // timeShiftBufferDepth 창 밖 구간은 건너뛴다
            const availEnd = liveEnd - periodStart, availStart = Math.max(0, liveStart - periodStart);
            if (availEnd <= 0) return null;
            numBase = Math.floor(availStart / segDur);
            count = Math.min(Math.floor(availEnd / segDur) - numBase, 20000);
            if (count <= 0) return null;
          } else return null;
          // $Time$은 presentationTimeOffset부터 시작한다. 무시하면 첫 세그먼트부터
          // 없는 주소를 요청해 404가 난다
          for (let i = 0; i < count && Number.isFinite(pto + (numBase + i) * segDurRaw); i++)
            times.push(pto + (numBase + i) * segDurRaw); // 거대한 duration이면 $Time$이 Infinity가 되지 않게
        }
        times.forEach((t, i) => segs.push({
          u: abs(fill(media, startNumber + numBase + i, t), repBase),
          m: init ? abs(fill(init, startNumber, 0), repBase) : null,
          mr: null, k: null, v: null, n: i, r: null,
        }));
      } else if (segKind === "SegmentList" && list) {
        // mediaRange/range를 무시하면 범위 지정된 단일 파일을 세그먼트마다 전체로 중복 다운로드한다.
        // 서버가 Range를 무시해 200으로 전체를 줘도 fetchBuf가 범위를 잘라내므로 중복 적재는 없다
        const initEl = [...list.children].find((c) => tagIs(c, "Initialization"));
        const initSrc = initEl && ga(initEl, "sourceURL");
        const init = initSrc ? abs(initSrc, repBase) : null;
        const initRange = init ? byteRange(ga(initEl, "range")) : null;
        [...list.children].filter((c) => tagIs(c, "SegmentURL") && ga(c, "media"))
          .forEach((seg, i) => segs.push({
            u: abs(ga(seg, "media"), repBase),
            m: init, mr: initRange, k: null, v: null, n: i,
            r: byteRange(ga(seg, "mediaRange")),
          }));
      } else {
        // SegmentBase는 단일 파일이지만 초기화 구간이 별도 파일(sourceURL)에 있을 수 있다.
        // 그걸 빼고 본문만 저장하면 플레이어가 못 여는 파일이 된다 (같은 파일 안 구간이면
        // 전체를 받으므로 그대로 둔다)
        const segBase = [rep, adapt, period]
          .map((n) => [...n.children].find((c) => tagIs(c, "SegmentBase"))).find(Boolean);
        const initEl = segBase && [...segBase.children].find((c) => tagIs(c, "Initialization"));
        const initSrc = initEl && ga(initEl, "sourceURL");
        const initUrl = initSrc ? abs(initSrc, repBase) : null;
        const init = initUrl && initUrl !== repBase ? initUrl : null; // 본문과 같은 파일이면 전체에 이미 포함돼 중복으로 붙이지 않는다
        segs.push({ u: repBase, m: init, mr: init ? byteRange(ga(initEl, "range")) : null,
          k: null, v: null, n: 0, r: null });
      }
      if (segs.length) { segs.bw = bwOf(rep); segs.area = areaOf(rep); segs.fr = frOf(rep); segs.ch = chOf(rep); segs.sr = srOf(rep); } // AdaptationSet이 여러 개면 세트끼리도 대역폭·해상도·프레임레이트·채널 수로 비교한다
      return segs.length ? segs : null;
    };
    let video = null, audio = null, subs = null, drmVideo = false, auxFailed = 0;
    let est = 0, audioEst = 0, subEst = 0; // 예상 용량: 대역폭×Period 길이
    // 자막 mimeType이 application/dfxp+xml(TTML 프로파일)·application/webvtt·
    // application/x-srt로 오는 MPD는 text·ttml 표기가 없어 자막 세트가 종류 모름
    // 폴백으로 동영상 자리를 차지하거나 DRM 자막이 본편 DRM으로 표시됐다
    const isSubMime = (m) => /text|ttml|dfxp|webvtt|subrip|x-srt/.test(m);
    // Role 없이 Accessibility로만 부분 트랙을 알리는 MPD도 있다. AudioPurposeCS
    // 값 1=시각장애인용(화면해설)·2=청각장애인용(SDH·대사 강조)·8=대사 강조라
    // 본편 트랙이 아니고, Accessibility 값에 Role 단어를 그대로 적는 경우도 같은 기준으로 본다
    const accessPartial = (adapt, words) => [...adapt.children].some((c) => {
      if (!tagIs(c, "Accessibility")) return false;
      const v = (ga(c, "value") || "").trim();
      if (/AudioPurposeCS/i.test(ga(c, "schemeIdUri") || "") && /^[128]$/.test(v)) return true;
      return words.test(v);
    });
    // Role·Accessibility로 본편(main, AudioPurposeCS 0)이라고 알리는 세트가 있으면
    // 같은 언어의 alternate(다른 버전) 세트가 대역폭만으로 본편을 이기지 않게 한다.
    // alternate 자체는 다른 언어 본편일 수 있어 부분 트랙으로 빼지는 않는다
    const mainRole = (adapt) => [...adapt.children].some((c) => {
      const v = (ga(c, "value") || "").trim();
      if (tagIs(c, "Role")) return /^main$/i.test(v);
      return tagIs(c, "Accessibility") &&
        (/^main$/i.test(v) || (/AudioPurposeCS/i.test(ga(c, "schemeIdUri") || "") && v === "0"));
    });
    // Label에만 부분 트랙임을 적는 MPD도 HLS NAME과 같은 기준으로 본다
    const labelPartial = (adapt) => [...adapt.children].some((c) =>
      tagIs(c, "Label") && partialName(c.textContent));
    // lang 없이 Label에만 "한국어"·"Korean"으로 언어를 적는 MPD도 같은 기준으로 본다
    const labelOf = (adapt) => {
      for (const c of adapt.children) if (tagIs(c, "Label") && c.textContent.trim()) return c.textContent.trim();
      return null;
    };
    // Period가 여러 개인 MPD(광고 삽입·이어 붙인 본편 등)는 Period가 시간 순서대로
    // 이어진다. 첫 Period에서 멈추면 뒷부분이 통째로 빠진 채 "완료"로 저장되므로,
    // Period마다 영상·오디오를 하나씩 골라 뒤에 이어 붙인다
    for (const period of periods) {
      const periodBase = baseOf(period, mpdBase);
      const periodVideoCands = []; let periodDrmAudio = false; // kind 2=영상 명시, 1=종류 모름 폴백
      const periodAudioCands = []; // 다국어 오디오는 Period 안에서 언어까지 보고 고른다 (HLS와 같은 기준)
      const periodSubCands = []; let periodDrmSub = false; // DASH 자막도 HLS처럼 받아 따로 저장한다 (전에는 text 세트를 버려 자막이 통째로 빠졌다)
      for (const adapt of period.children) {
        if (!tagIs(adapt, "AdaptationSet")) continue;
        // mimeType이 AdaptationSet이 아니라 Representation에만 있는 MPD도 많아 둘 다 봄 (없으면 오디오가 동영상으로 오인될 수 있음).
        // mimeType이 application/mp4처럼 종류를 안 알려주고 contentType에만 audio/video가
        // 적힌 MPD도 있어, 하나만 고르지 않고 전부 합쳐서 본다. 안 그러면 오디오가
        // 종류 모름 폴백으로 동영상 자리를 차지해 진짜 동영상이 무시된다
        const repEls0 = [...adapt.children].filter((c) => tagIs(c, "Representation"));
        // Representation에만 적힌 속성은 첫 번째가 비어 있고 뒤쪽에만 있는 MPD도 있어,
        // 첫 Representation만 보면 종류·언어를 놓친다. 값이 있는 첫 Representation을 본다
        const repAttr = (name) => {
          for (const r of repEls0) { const v = ga(r, name); if (v) return v; }
          return null;
        };
        let mime = [ga(adapt, "mimeType"), ga(adapt, "contentType"),
          repAttr("mimeType")]
          .filter(Boolean).join(" ").toLowerCase();
        // contentType이 AdaptationSet이 아니라 Representation에만 있는 MPD도 있어,
        // 종류를 아직 모를 때만 보탠다 (세트 쪽 표기가 명시적이면 그걸 우선한다)
        if (!/audio|video|text|image/.test(mime))
          mime += " " + (repAttr("contentType") || "").toLowerCase();
        // mimeType이 application/mp4뿐이고 contentType도 없으면 종류를 모르는 세트로
        // 취급돼, 오디오(mp4a)·자막(stpp) 세트가 동영상 자리를 차지하거나
        // DRM 오디오가 본편 DRM으로 표시됐다. codecs로 종류를 보탠다
        // (영상+오디오가 함께 든 muxed 세트는 영상 코덱을 먼저 봐 동영상으로 둔다)
        if (!/audio|video|text|image/.test(mime)) {
          const codecs = ga(adapt, "codecs") || repAttr("codecs") || "";
          if (vidCodecRe.test(codecs)) mime += " video";
          else if (audCodecRe.test(codecs)) mime += " audio";
          else if (/(stpp|wvtt|tx3g|subt|c608|c708)/i.test(codecs)) mime += " text";
        }
        // ContentProtection은 트랙별로 붙는다. 오디오·자막만 DRM인 MPD까지 통째로
        // 실패하면 받을 수 있는 본편도 못 받는다. 보호된 트랙만 건너뛰고, 본편이
        // 보호됐을 때만(다른 본편 후보가 없을 때) DRM으로 알린다.
        // Representation 일부만 보호된 경우는 buildSegs가 그 것만 빼고 고르므로,
        // 여기서는 AdaptationSet 자체의 보호나 전부 보호된 경우만 건너뛴다
        const repEls = [...adapt.children].filter((c) => tagIs(c, "Representation"));
        if ([...adapt.children].some((c) => tagIs(c, "ContentProtection")) ||
            (repEls.length && repEls.every((r) => hasTag(r, "ContentProtection")))) {
          if (/audio/.test(mime)) periodDrmAudio = true; // 받을 수 있는 오디오가 뒤이어 있으면 아래에서 세지 않는다
          else if (isSubMime(mime)) periodDrmSub = true;
          else if (!/image/.test(mime) && !periodVideoCands.length) drmVideo = true;
          continue;
        }
        const segs = buildSegs(adapt, baseOf(adapt, periodBase), period);
        if (!segs) continue;
        if (/audio/.test(mime)) {
          // Role이 description(화면해설)·commentary(코멘터리)·supplementary(보조)·
          // enhanced-audio-intelligibility(대사 강조)·emergency·karaoke인 오디오는
          // 본편 오디오가 아니다. 언어·대역폭만 보면 그런 트랙을 받을 수 있어
          // HLS의 화면해설 회피와 같은 기준으로 부분 트랙으로 표시해 둔다
          // (alternate는 다른 언어 본편일 수 있어 언어 선택에 맡기고 제외하지 않는다)
          const partial = [...adapt.children].some((c) => tagIs(c, "Role") &&
            /^(description|commentary|supplementary|enhanced-audio-intelligibility|emergency|karaoke)$/i.test((ga(c, "value") || "").trim())) ||
            accessPartial(adapt, /^(description|commentary|supplementary|enhanced-audio-intelligibility|emergency|karaoke)$/i) ||
            labelPartial(adapt);
          periodAudioCands.push({ segs, lang: ga(adapt, "lang") || repAttr("lang") || labelOf(adapt), partial, main: mainRole(adapt) }); // lang을 Representation에만 적는 MPD도 있다
        } else if (isSubMime(mime)) {
          // 강제 자막(forced-subtitle)은 외국어 대사만 든 부분 자막이고, caption은
          // 소리 설명까지 든 SDH라 HLS FORCED·SDH와 같은 기준으로 일반 자막이
          // 있을 때 피하고, 없을 때만 폴백한다
          const partial = [...adapt.children].some((c) => tagIs(c, "Role") &&
            (/forced/i.test(ga(c, "value") || "") ||
             /^captions?$/i.test((ga(c, "value") || "").trim()))) ||
            accessPartial(adapt, /forced|^captions?$/i) || labelPartial(adapt);
          periodSubCands.push({ segs, lang: ga(adapt, "lang") || repAttr("lang") || labelOf(adapt), partial, main: mainRole(adapt) });
        } else if (!/image/.test(mime)) {
          // 코덱·화질별로 AdaptationSet이 나뉜 MPD는 첫 세트만 쓰면 낮은 화질을 받는다.
          // 영상 명시 세트를 종류 모름 폴백보다 먼저, 같은 종류끼리는 대역폭 큰 쪽을
          // 고른다 (자막·썸네일 세트는 위 조건으로 제외 유지, 동률이면 먼저 나온 쪽).
          // Role이 supplementary(수어·보조 화면)·sign·commentary·alternate(다른 각도)인
          // 영상은 본편이 아니다. 대역폭만 보면 보조 화면을 본편 대신 받을 수 있어
          // 오디오 화면해설 회피와 같은 기준으로 본편 안에서 먼저 고르고 없을 때만 폴백한다
          const partial = [...adapt.children].some((c) => tagIs(c, "Role") &&
            /^(supplementary|sign|commentary|alternate)$/i.test((ga(c, "value") || "").trim())) ||
            accessPartial(adapt, /^(supplementary|sign|commentary|alternate)$/i) || labelPartial(adapt);
          periodVideoCands.push({ segs, kind: /video/.test(mime) ? 2 : 1, partial });
        }
      }
      const fullVideo = periodVideoCands.filter((c) => !c.partial);
      const periodVideo = (fullVideo.length ? fullVideo : periodVideoCands)
        // 세트 안에서는 해상도 면적까지 보면서 세트끼리는 빼면, 대역폭이 같은
        // 720p60 세트가 1080p30 세트를 이겨 최고 화질이 아니게 된다 (HLS 변형과 같은 순서)
        .sort((a, b) => (b.kind - a.kind) || (b.segs.bw - a.segs.bw) || ((b.segs.area || 0) - (a.segs.area || 0)) || ((b.segs.fr || 0) - (a.segs.fr || 0)))[0]?.segs;
      if (periodVideo) { video = video ? video.concat(periodVideo) : periodVideo;
        if (periodVideo.bw) est += periodVideo.bw / 8 * (periodDur(period) || dur); }
      // 같은 언어 오디오 세트가 화질별로 나뉘면 대역폭 큰 쪽을 받는다 (언어 일치가 먼저).
      // 화면해설·코멘터리만 있을 때만 그걸 쓰고, 본편 오디오가 있으면 그 안에서 고른다
      // 부분 오디오(화면해설·코멘터리 등)는 본편 오디오가 없어도 받지 않는다 (HLS와 같은 기준)
      const audioPool = periodAudioCands.filter((c) => !c.partial);
      const langPool = audioPool.filter((c) => langMatch(c.lang));
      const periodAudio = (langPool.length ? langPool : audioPool)
        .sort((a, b) => (langRank(a.lang) - langRank(b.lang)) || (langSubRank(a.lang) - langSubRank(b.lang)) || ((b.main ? 1 : 0) - (a.main ? 1 : 0)) ||
          // 같은 언어면 채널 수(5.1 등)가 대역폭보다 먼저, 다른 언어끼리는 기존대로 대역폭 먼저
          (normLang(a.lang) === normLang(b.lang)
            ? ((b.segs.ch || 0) - (a.segs.ch || 0)) || (b.segs.bw - a.segs.bw)
            : (b.segs.bw - a.segs.bw) || ((b.segs.ch || 0) - (a.segs.ch || 0))) ||
          ((b.segs.sr || 0) - (a.segs.sr || 0)))[0];
      if (periodAudio) { audio = audio ? audio.concat(periodAudio.segs) : periodAudio.segs;
        if (periodAudio.segs.bw) audioEst += periodAudio.segs.bw / 8 * (periodDur(period) || dur); }
      // 이 Period 오디오만 DRM이라 빠졌으면 다른 Period 오디오가 있어도 조용히 빼지 않는다.
      // 같은 Period에 받을 수 있는 오디오가 뒤이어 있으면 빠진 게 아니므로 세지 않는다
      if (periodDrmAudio && !periodAudio) auxFailed++;
      // 부분 자막은 일반 자막이 없어도 받지 않는다 (HLS와 같은 기준)
      const subPool = periodSubCands.filter((c) => !c.partial);
      const subLangPool = subPool.filter((c) => langMatch(c.lang));
      const periodSub = (subLangPool.length ? subLangPool : subPool)
        .sort((a, b) => (langRank(a.lang) - langRank(b.lang)) || (langSubRank(a.lang) - langSubRank(b.lang)) || ((b.main ? 1 : 0) - (a.main ? 1 : 0)) || (b.segs.bw - a.segs.bw))[0];
      if (periodSub) { subs = subs ? subs.concat(periodSub.segs) : periodSub.segs;
        if (periodSub.segs.bw) subEst += periodSub.segs.bw / 8 * (periodDur(period) || dur); }
      if (periodDrmSub && !periodSub) auxFailed++; // DRM 자막만 빠진 것도 조용히 넘기지 않는다
    }
    if (!video) fail(drmVideo ? "DRM" : "no");
    // 보호된 오디오를 건너뛰었으면 조용히 빼지 않고 완료 문구에 알린다 (HLS 보조 트랙과 같은 기준)
    // type="dynamic"인 MPD도 라이브라 지금 나온 구간만 받는다 (HLS ENDLIST 없음과 같은 기준)
    return { segs: video, audio, subs, auxFailed, live: isLive, est, audioEst, subEst };
  }

  let savedBytes = 0;
  // 파일명: 261222225700_도메인_제목.mp4 (날짜시간_도메인_제목, 날짜 뒤에 또 붙이지 않음).
  // 시간은 무조건 다운로드 버튼 누른 순간으로 통일한다 (한 번의 다운로드에서 전부 같은 시간)
  let runStampTag = "";
  const makeRunTags = (now = new Date()) => ({
    stamp: String(now.getFullYear()).slice(2) +
      String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0") + // 261222 = 2026년 12월 22일
      [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, "0")).join(""), // 225700 시분초
  });
  const stampRun = () => { runStampTag = makeRunTags().stamp; };
  const resumeCache = new Map(); // 실패 시 받은 세그먼트를 들고 있다가 같은 후보 재시도 때 이어받기
  const saveBlob = (parts, ext, suffix = "") => {
    const total = parts.reduce((sum, part) => sum + (part.size ?? part.byteLength ?? 0), 0);
    if (!total) fail("empty"); // 빈 파일을 저장하고 "완료"로 표시하지 않게
    savedBytes += total;
    const a = doc.createElement("a");
    a.href = URL.createObjectURL(new File(parts, "video", { lastModified: Date.now() })); // 생성날짜를 다운로드 받은 날짜로
    // 글자 수가 아닌 바이트 기준: 한글 제목은 120자여도 255바이트 파일명 한도를 넘을 수 있다
    let name = ((location.hostname.replace(/^www\./, "") || "video") + "_" + // file:// 등 hostname 없는 페이지는 _제목으로 시작하지 않게
      // 방향 제어 문자(U+202E 등)가 제목에 있으면 파일명 확장자가 거꾸로 보여
      // 다른 파일로 오인할 수 있어 함께 지운다 (이모지 결합용 U+200D는 남긴다)
      (title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, "").trim() || "video")).slice(0, 120);
    const enc = new TextEncoder();
    if (!runStampTag) stampRun();
    // 날짜시간_도메인_제목 + 번호/보조 표시(_1·_a·_sub) + 확장자
    while (enc.encode(runStampTag + "_" + name + suffix + ext).length > 240) name = name.slice(0, -1);
    a.download = runStampTag + "_" + name.replace(/[\uD800-\uDBFF]$/, "").replace(/[\s.]+$/, "") + suffix + ext; // 서로게이트를 먼저 지워야 그 앞의 마침표·공백도 함께 정리됨
    (doc.body || doc.documentElement).append(a); // body 없는 페이지(프레임셋 등)에서도 저장되게
    a.click();
    a.remove();
    parts.length = 0; // 저장용 Blob이 이미 만들어졌으니 세그먼트 버퍼 참조를 바로 놓아 메모리 누적 완화
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };

  const fmtSize = (n) => n >= 1073741824 ? (n / 1073741824).toFixed(2) + "GB" // 크면 GB, 1MB 미만은 0.0MB로 뭉개지지 않게 KB (속도와 같은 기준)
    : n >= 1023488 ? (n / 1048576).toFixed(1) + "MB" : Math.round(n / 1024) + "KB";
  let etaSmooth = 0; // 남은 시간 보정: 속도 출렁임에 숫자가 뛰지 않게 천천히 따라간다
  const fmtEta = (sec) => {
    // 멈췄다 1바이트만 온 구간은 속도가 극단적으로 작아 남은 시간이 수년·Infinity가 되고,
    // 한 번 들어가면 보정값(etaSmooth)이 그 값에 붙잡혀 이후 정상 속도에서도 안 내려온다
    if (!Number.isFinite(sec)) sec = sec > 0 ? 359995 : etaSmooth || 0;
    sec = Math.min(sec, 359995); // 5초 단위 올림 후에도 99:59:55를 넘지 않게
    etaSmooth = !etaSmooth ? sec : etaSmooth * .75 + sec * .25; // 보정을 조금 더 강하게
    const shown = etaSmooth > 60 ? Math.ceil(etaSmooth / 5) * 5 : Math.ceil(etaSmooth); // 1분 넘으면 5초 단위
    return "남은 " + Math.floor(shown / 3600) + ":" + String(Math.floor(shown / 60) % 60).padStart(2, "0") + ":" + String(shown % 60).padStart(2, "0");
  };
  // 느리면 KB/s가 변화가 잘 보이고, 1GB/s를 넘으면 크기(fmtSize)와 같은 기준으로 GB/s.
  // 경계에서 1024KB/s·1024.0MB/s로 표시되지 않게 올림 직전에서 단위를 올린다
  const fmtSpeed = (mbps) => mbps < 1023.5 / 1024 ? Math.round(mbps * 1024) + "KB/s"
    : mbps < 1023.95 ? mbps.toFixed(1) + "MB/s" : (mbps / 1024).toFixed(2) + "GB/s";
  // 키 파일 끝에 줄바꿈이 붙어 17바이트로 오거나(echo로 만든 키 등) 16진수 32자·
  // base64 텍스트로 오는 서버는 원본 키가 맞아도 importKey·복호화가 깨져 암호화
  // 실패로 끝났다. 공백을 떼어 16바이트가 되거나 16진수 32자·base64(패딩 있는
  // 24자 또는 패딩 없는 22자)일 때만 정규화하고, 그 외(원본 16·24·32바이트 등)는
  // 그대로 둔다 — 원본 키의 첫·끝 바이트가 공백 값이어도 건드리지 않는다
  const normKey = (k) => {
    const b = new Uint8Array(k);
    let s = 0, e = b.length;
    const ws = (c) => c === 9 || c === 10 || c === 13 || c === 32;
    while (s < e && ws(b[s])) s++;
    while (e > s && ws(b[e - 1])) e--;
    const t = b.slice(s, e);
    if (t.length === 16) return t;
    if (t.length === 32 && [...t].every((c) => /[0-9a-fA-F]/.test(String.fromCharCode(c)))) {
      const out = new Uint8Array(16);
      for (let i = 0; i < 16; i++) out[i] = parseInt(String.fromCharCode(t[i * 2], t[i * 2 + 1]), 16);
      return out;
    }
    // base64 텍스트 키: 16바이트는 패딩 있는 24자(==로 끝남)나 패딩 없는 22자다.
    // 패딩 없는 24자는 원본 24바이트 키일 수 있어 건드리지 않는다
    const s64 = String.fromCharCode(...t);
    if ((t.length === 24 && /^[A-Za-z0-9+/]{22}==$/.test(s64)) ||
        (t.length === 22 && /^[A-Za-z0-9+/_-]{22}$/.test(s64))) {
      try {
        const bin = atob(s64.replace(/-/g, "+").replace(/_/g, "/") + (t.length === 22 ? "==" : ""));
        if (bin.length === 16) return Uint8Array.from(bin, (c) => c.charCodeAt(0));
      } catch {}
    }
    return b;
  };
  async function downloadHls(segs, ctrl, suffix = "", cacheKey = "", jobKey = "", est0 = 0) {
    const tasks = [], keyCache = {};
    let lastMap = null;
    for (const seg of segs) {
      // 구분자 없이 붙이면 init1의 2-30 구간과 init의 12-30 구간이 같은 키가 돼
      // 바뀐 초기화 파일이 빠진 채 손상 파일이 저장된다
      const mapKey = seg.m + "|" + (seg.mr ? seg.mr.join("-") : "");
      if (seg.m && mapKey !== lastMap) { tasks.push({ u: seg.m, r: seg.mr }); lastMap = mapKey; }
      tasks.push(seg);
    }
    // 보관분은 세그먼트 주소·구간이 전부 같을 때만 이어받는다. 개수만 같고 목록이 바뀐
    // 경우(라이브·토큰 갱신) 옛 조각이 섞이면 파일이 조용히 손상된다
    const sig = tasks.map((t) => t.u + "|" + (t.r ? t.r.join("-") : "")).join("\n");
    const cached = cacheKey && resumeCache.get(cacheKey);
    const parts = cached && cached.sig === sig ? cached.parts : new Array(tasks.length);
    let next = 0, done = parts.filter(Boolean).length,
      doneBytes = parts.reduce((sum, part) => sum + (part ? part.size : 0), 0),
      bytes = doneBytes;
    // 구간 길이가 전부 적혀 있으면 예상 용량이 정확하다 (BYTERANGE·SegmentList)
    const rangeSum = tasks.length && tasks.every((t) => t.r)
      ? tasks.reduce((sum, t) => sum + (t.r[1] - t.r[0] + 1), 0) : 0;
    const rangeEst = Number.isFinite(rangeSum) && rangeSum > 0 ? rangeSum : 0; // 구간 합이 넘치면 조각 평균 추정으로 폴백
    if (jobKey) { jobAdd(jobKey, rangeEst || est0, !!rangeEst); jobSetGot(jobKey, bytes); }
    if (done) setStatus(`이어받기 · ${done}/${tasks.length}부터 계속`, jobKey ? jobFrac() : done / tasks.length, true);
    let limit = 3, active = 0, lastErr = 0;
    const prog = () => {
      // 한 워커가 실패해 전체가 끝난 뒤에도 복호화 중이던 다른 워커가 늦게 끝나
      // prog를 부르면 실패·취소 문구를 진행 문구로 덮는다
      if (panel._paused || ctrl.signal.aborted) return; // 일시정지 표시 고정 (재개하면 다음 진행에서 갱신)
      if (!jobKey) return;
      // 예상 용량: 구간 합이 정확하면 그 값, 아니면 끝난 조각 평균×전체 조각 수
      // (첫 조각 전에는 대역폭×길이 추정 유지). 전체 퍼센트는 jobReport가 합산한다
      const estTotal = rangeEst || (done >= 1 ? (doneBytes / done) * tasks.length : 0);
      if (estTotal) jobEst(jobKey, estTotal, !!rangeEst);
      jobSetGot(jobKey, bytes);
      jobReport(done >= tasks.length);
    };
    const ramp = setInterval(() => {
      // 일시정지 중에는 오류가 없다고 동시 개수를 올리지 않는다. 오래 멈췄다 재개하면
      // 적응형 시작값과 달리 곧바로 8개가 몰려 서버 제한에 걸릴 수 있다
      if (!panel._paused && performance.now() - lastErr > 8000 && limit < 8) { limit++; prog(); }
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
                crypto.subtle.importKey("raw", normKey(k), { name: "AES-CBC" }, false, ["decrypt"]))),
              buf
            ); } catch { fail(ctrl.signal.aborted ? "stop" : "enc"); } // 키 받는 중 취소하면 stop이 enc로 바뀌어 취소 대신 암호화 실패로 표시됐다
          }
          if (!buf.byteLength) fail("empty"); // 패딩만 든 세그먼트는 복호화 뒤 0바이트가 돼 빈 조각이 섞인 손상 파일이 완료로 저장됐다
          parts[idx] = new Blob([buf]);
          doneBytes += parts[idx].size;
          done++;
          prog();
        }
      }));
    } catch (err) {
      if (cacheKey) resumeCache.set(cacheKey, { sig, parts }); // 실패해도 받은 만큼 보관
      ctrl.abort();
      throw err;
    } finally {
      clearInterval(ramp);
    }
    if (ctrl.signal.aborted) { if (cacheKey) resumeCache.set(cacheKey, { sig, parts }); fail("stop"); }
    if (cacheKey) resumeCache.delete(cacheKey);
    const first = segs[0];
    // 오디오(aac·mp3·m4a)·자막(webvtt 포함) 세그먼트를 .ts로 저장하면 플레이어가 못 여는 파일이 된다.
    // mp4a·cmfa(CMAF 오디오)는 m4a로, cmfv(CMAF 영상)는 mp4로 바꿔 저장한다
    // srt·ass·smi 자막, wav·mka 오디오, webm·avi·flv·3gp 등 영상 세그먼트를
    // .ts/.mp4로 저장하면 플레이어가 못 연다. 쿼리 값의 .aac 등을 확장자로
    // 오인하지 않게 경로만 보고, 세그먼트에 확장자가 없으면 초기화 파일
    // (init.m4a·init.ttml 등) 확장자를 같은 기준으로 따른다
    const extRe = /\.(webvtt|vtt|srt|ass|ssa|ttml|dfxp|stl|xml|smi|sami|sbv|aac|mp3|mp2|m4a|m4b|mp4a|cmfa|cmfv|ac3|eac3|opus|ogg|oga|flac|wav|aiff|aif|mka|wma|webm|mkv|mov|m4v|avi|ogv|flv|wmv|asf|f4v|mpeg|mpg|3gp|3g2|m2ts|mts|vob|divx|rmvb|m2v)(?:\/.*)?$/i; // 확장자 뒤 추가 경로가 있어도 같은 확장자
    const extM = first.u.split(/[?#]/)[0].match(extRe)
      || (first.m ? first.m.split(/[?#]/)[0].match(extRe) : null);
    const extMap = { webvtt: "vtt", mp4a: "m4a", cmfa: "m4a", cmfv: "mp4", sami: "smi", aif: "aiff" };
    let ext = extM ? "." + (extMap[extM[1].toLowerCase()] || extM[1].toLowerCase())
      : "." + (first.m || /\.(m4s|mp4)$/i.test(first.u.split(/[?#]/)[0]) ? "mp4" : "ts"); // 쿼리 값의 .mp4를 확장자로 오인하면 ts가 mp4로 저장됨
    if (jobKey) { jobDone(jobKey, doneBytes); jobReport(true); } // 실제 크기로 보정
    if (ext === ".xml") ext = /_sub$/.test(suffix) ? ".ttml" : ".ts"; // TTML 자막 세그먼트는 .xml로 오기도 한다 (자막이 아니면 기존대로 ts)
    if (ext === ".mp4" && /_a$/.test(suffix)) ext = ".m4a"; // fMP4 오디오 트랙(_a)은 영상 파일로 보이지 않게
    saveBlob(parts, ext, suffix);
  }

  async function downloadFile(candItem, ctrl, suffix = "", jobKey = "") {
    let bytes = 0, shown = 0, total = 0;
    const samples = [];
    const parts = [];
    // 일시정지하면 실제로 전송을 끊고, 재개하면 받은 지점부터 이어받는다
    for (;;) {
      const startAt = bytes;
      const snapParts = parts.length;
      const res2 = await fetchRetry(candItem.u, ctrl, async (res) => {
        parts.length = snapParts; bytes = startAt; // 재시도하면 이번 시도분을 되돌려 이중으로 붙지 않게
        if (startAt && res.status === 200) { /* Range 무시 서버: 받은 만큼 버리고 이어받는다 */ }
        else if (startAt && res.status !== 206) fail(res.status);
        else if (startAt) { // 206이어도 구간 시작이 다르면 이어 붙인 파일이 조용히 손상된다
          const cr = crParse(res.headers.get("content-range"));
          if (!cr || cr[0] !== startAt) { try { res.body?.cancel(); } catch {} fail("416"); }
        }
        const cl = clVal(res.headers.get("content-length"));
        if (cl) { total = startAt && res.status === 206 ? startAt + cl : cl;
          if (jobKey) jobEst(jobKey, total, true); } // 직접 파일은 Content-Length가 예상 용량
        const reader = res.body?.getReader();
        if (!reader) {
          const b = new Uint8Array(await res.arrayBuffer());
          const take = startAt && res.status === 200 ? b.slice(startAt) : b;
          parts.push(take); bytes += take.byteLength;
          if (jobKey) { jobSetGot(jobKey, bytes); jobReport(true); }
          return "done";
        }
        let skip = startAt && res.status === 200 ? startAt : 0;
        for (;;) {
          if (panel._paused && !ctrl.signal.aborted) { try { await reader.cancel(); } catch {} return "paused"; }
          const { done, value } = await withIdle(reader.read(), () => reader.cancel());
          if (done) return "done";
          let v = value;
          if (skip) { if (v.byteLength <= skip) { skip -= v.byteLength; continue; } v = v.slice(skip); skip = 0; }
          parts.push(v); bytes += v.byteLength;
          onFileBytes(v.byteLength);
        }
      }, 0, startAt ? [startAt] : null);
      if (res2 === "done") break;
      while (panel._paused && !ctrl.signal.aborted) await sleep(200);
      if (ctrl.signal.aborted) fail("stop");
      samples.length = 0;
    }
    const buf = new Uint8Array(bytes);
    { let off = 0; for (const p of parts) { buf.set(p, off); off += p.byteLength; } }
    function onFileBytes(d) {
      // 일시정지·취소 뒤 늦게 온 바이트가 그 문구를 진행 문구로 덮지 않게
      if (panel._paused || ctrl.signal.aborted) return;
      if (!jobKey) return;
      jobSetGot(jobKey, bytes); // 전체 퍼센트는 영상+이미지 합산으로 jobReport가 표시
      jobReport();
    }
    const head = new TextDecoder().decode(buf.slice(0, 64)).trimStart().toLowerCase();
    if (/^(<[!?a-z]|[{[]|#extm3u)/.test(head)) fail("html"); // <Error> XML·주석으로 시작하는 HTML·플레이리스트 텍스트를 영상 파일로 저장하고 완료로 표시하지 않게 (probe와 같은 기준)
    let ext = fileExt(candItem.u);
    if (ext === "mp4") {
      // 확장자가 없거나 .mp4로 뭉뚱그려진 파일은 실제 컨테이너 표식을 본다.
      // WebM·Ogg 등을 .mp4로 저장하면 플레이어가 못 여는 파일이 된다
      const b = new Uint8Array(buf.slice(0, 564)); // TS 동기 바이트(188 간격)까지 보려면 64바이트로는 모자란다
      const tag = (o, n) => String.fromCharCode(...b.slice(o, o + n));
      if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
        ext = tag(0, 64).includes("matroska") ? "mkv" : "webm"; // EBML DocType로 WebM·MKV 구분
      else if (tag(0, 4) === "OggS") ext = "ogv";
      else if (tag(0, 4) === "RIFF" && tag(8, 4) === "AVI ") ext = "avi";
      else if (tag(0, 3) === "FLV") ext = "flv";
      else if (b[0] === 0x30 && b[1] === 0x26 && b[2] === 0xb2 && b[3] === 0x75) ext = "asf";
      else if (!b[0] && !b[1] && b[2] === 1 && b[3] === 0xba) ext = "mpg";
      else if (tag(4, 4) === "ftyp" && tag(8, 2) === "qt") ext = "mov";
      else if (tag(4, 4) === "ftyp" && /^M4[VP]/.test(tag(8, 3))) ext = "m4v";
      else if (tag(4, 4) === "ftyp" && /^M4[AB]/.test(tag(8, 3))) ext = "m4a"; // 오디오 브랜드를 .mp4로 저장하면 영상 파일로 보인다
      else if (tag(4, 4) === "ftyp" && /^3g/.test(tag(8, 3))) ext = tag(8, 3) === "3g2" ? "3g2" : "3gp";
      // 확장자 없이 .ts 본문을 주는 주소는 동기 바이트(0x47, 188 간격)로 알아본다.
      // M2TS는 앞에 4바이트 타임코드가 붙어 동기 위치가 4·196·388이다
      else if (b[0] === 0x47 && b[188] === 0x47 && b[376] === 0x47) ext = "ts";
      else if (b[4] === 0x47 && b[196] === 0x47 && b[388] === 0x47) ext = "m2ts";
    }
    if (jobKey) { jobDone(jobKey, bytes); jobReport(true); } // 실제 크기로 보정
    saveBlob([buf], "." + ext, suffix);
  }

  primaryBtn.onclick = async (e) => {
    if (panel._choosing) { panel._confirmSelected?.(); return; } // 선택 행에서 한 번 더 누르면 선택 항목만 다운로드
    if (panel._r || !list.length) return;
    stampRun(); // 파일명 시간은 확인·선택 대기가 아니라 다운로드 버튼 누른 순간
    if (!selected.size && !selectedImgs.size && list.length > 1) { // 아무것도 안 골랐으면 전체 다운로드 (이미지 포함)
      list.forEach((_, i) => { if (probeOk[i] !== false) selected.add(i); });
      setImgsSelected(true);
      refreshSelection();
    }
    if (!probeDone && selected.size) { // 확인 전에 시작하면 받을 수 없는 후보까지 받으려다 실패한다 (이미지만 저장은 기다리지 않음)
      panel._choosing = true;
      try { await probePromise; } finally { panel._choosing = false; }
      if (!panel.isConnected || panel._r) return;
      [...selected].forEach((i) => { if (!probeOk[i]) selected.delete(i); });
      refreshSelection();
      if (!selected.size && !selectedImgs.size) return;
    }
    const already = [...selected].filter((i) => histHas(list[i].u));
    const alreadyImgs = [...selectedImgs].filter((u) => histHas(u)); // 받은 이미지만 섞여도 같은 선택을 거친다
    if (panel._autoAll) { // 다중 자동 다운로드: 이미 받은 영상·이미지는 빼고 안 받은 것만 전부 받는다
      panel._autoAll = false;
      already.forEach((i) => selected.delete(i));
      [...selectedImgs].forEach((u) => { if (histHas(u)) selectedImgs.delete(u); });
      refreshSelection();
      if (!selected.size && !selectedImgs.size) return;
    } else if (already.length || alreadyImgs.length) {
      const choice = await askAlready();
      if (choice === "cancel" || panel._r) return;
      if (choice === "new") {
        // 선택 행이 떠 있는 동안 새로 고른 받은 항목도 함께 뺀다 (행·전체 선택은 그동안 눌린다)
        [...selected].forEach((i) => { if (histHas(list[i].u)) selected.delete(i); });
        [...selectedImgs].forEach((u) => { if (histHas(u)) selectedImgs.delete(u); }); // 안 받은 것만이면 받은 이미지도 함께 뺀다
        refreshSelection(); // 빠진 항목의 선택 표시·버튼 개수를 실제 선택과 맞춤
      }
      if (!selected.size && !selectedImgs.size) return;
    }
    miniThumbs.replaceChildren();
    miniThumbs.style.display = "none";
    const thumbUrls = [...(thumbSrc ? [thumbSrc] : []), ...selectedImgs];
    thumbUrls.slice(0, 8).forEach((u) => {
      const im = el("img", "width:48px;height:27px;object-fit:cover;border-radius:6px;flex:none;box-sizing:border-box");
      im.alt = ""; im.onerror = () => { im.remove(); if (!miniThumbs.children.length) miniThumbs.style.display = "none"; }; im.src = u;
      miniThumbs.append(im);
    });
    if (miniThumbs.children.length) miniThumbs.style.display = "flex";
    const keyboardStart = !e.detail && root.activeElement === primaryBtn; // 키보드로 시작하면 비활성화로 포커스가 사라짐
    const focusHidden = root.activeElement === closeBtn || root.activeElement === retryBtn; // 자동 시작 등으로 닫기·다시 받기가 숨겨지면 그 포커스가 사라진다 (확인·선택 대기 중 옮긴 경우 포함)
    queuedImgs.clear(); selectedImgs.forEach((u) => queuedImgs.add(u));
    vidQueue.length = 0; vidQueued.clear();
    [...selected].sort((a, b) => a - b).forEach((i) => { vidQueued.add(i); vidQueue.push(i); });
    jobStart(); // 영상+이미지 전체를 하나의 작업으로 예상 용량 기준 퍼센트 계산
    // 시작 전에 크기·목록 추정을 최대한 채워 분모가 처음부터 전체 용량에 가깝게 한다.
    // HLS/DASH는 목록을 미리 읽어 대역폭×길이 추정을 넣고, 결과는 60초 안에 시작하면 재사용한다
    const parsedCache = new Map();
    const sizeWaits = [];
    let parseActive = 0; const parseWait = []; // 목록 미리 읽기도 한 번에 6개까지만
    const parseGate = async (fn) => {
      if (parseActive >= 6) await new Promise((r) => parseWait.push(r));
      parseActive++;
      try { return await fn(); } finally { parseActive--; parseWait.shift()?.(); }
    };
    vidQueue.forEach((i) => {
      if (list[i].type === "FILE") { sizeWaits.push(jobAddSized("v:" + i, list[i].u)); return; }
      jobAdd("v:" + i);
      sizeWaits.push(parseGate(async () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 4000);
        try {
          const p = list[i].type === "HLS" ? await parsePlaylist(list[i].u, ctrl) : await parseDash(list[i].u, ctrl);
          parsedCache.set(i, { p, at: Date.now() });
          if (p.est) jobEst("v:" + i, p.est);
          if (p.audio) jobAdd("v:" + i + "_a", p.audioEst || 0); // 보조 트랙도 분모에 미리 포함
          if (p.subs) jobAdd("v:" + i + "_sub", p.subEst || 0);
        } catch {} finally { clearTimeout(timer); } // 미리 읽기 실패는 실제 시작 때 다시 읽어 판단
      }));
    });
    queuedImgs.forEach((u) => sizeWaits.push(jobAddSized("i:" + u, u)));
    panel._r = true;
    failedAux = []; retryBtn.hidden = true;
    if (selected.size > 1) collapse(); // 다중 다운로드도 축소 패널로
    primaryBtn.disabled = true;
    primaryBtn.style.opacity = "1"; // disabled 기본 흐림으로 "받는 중…"이 옅어지지 않게
    primaryBtn.textContent = "받는 중…";
    cancelBtn.hidden = false;
    pauseBtn.hidden = false;
    subRow.style.display = "flex";
    if (keyboardStart || focusHidden) (miniOpen ? mini : pauseBtn).focus(); // 포커스를 잃지 않게 이동 (마우스·자동 시작은 건드리지 않되 숨겨지는 버튼에 있던 포커스는 옮김, 다중 접힘은 축소 패널)
    closeBtn.style.display = "none";
    panel._paused = false;
    pauseBtn.textContent = "일시정지";
    pauseBtn.setAttribute("aria-pressed", "false");
    // 영상·이미지는 다운로드 시작 때 함께 받는다
    controller = new AbortController();
    savedBytes = 0;
    // 다운로드 중엔 페이지의 모든 영상을 일시정지해 회선을 아낀다 (주소를 떼면 받아둔 버퍼까지 버려져 유지).
    // 끝나면 각 영상의 preload·재생 상태를 원래대로 되돌린다
    const pageVids = [...doc.querySelectorAll("video")].map((v) =>
      ({ v, preload: v.preload, playing: !v.paused && !v.ended }));
    pageVids.forEach(({ v }) => { try { v.pause(); v.preload = "none"; } catch {} });
    barEl.getAnimations && barEl.getAnimations().forEach((a) => a.cancel()); // 이전 취소 때 멈춘 바 정리
    barEl.style.transform = "";
    setStatus("준비 중…", 0, true);
    resetImgJob();
    await startBackground();
    await jobPrefill(sizeWaits); // 최대 1.5초만 기다리고 시작 (크기 확인은 뒤에서 계속 채워짐)
    jobReport(true);
    enqueueImgs([...queuedImgs]); // 이미지도 영상과 동시에 병렬로 받기 시작 (영상 완료를 기다리지 않음)
    let imgSaved = 0, imgOpened = 0; // 취소 문구(catch)에서도 저장·새 탭 이미지를 알리게 try 밖에 둔다
    let rowFocusHidden = false; // 실패로 숨겨지는 행에 포커스가 있었는지 (숨긴 뒤엔 activeElement가 초기화돼 finally에서 알 수 없음)
    try {
      const items = [];
      if (!vidQueue.length && !queuedImgs.size) throw new Error("no"); // 선택이 비면 완료로 끝내지 않음
      const results = [];
      let auxFailed = 0, livePartial = false;
      // 본편을 이미 저장한 뒤 오디오·자막만 실패하면 항목 전체가 실패로 표시되고
      // "받음" 기록도 안 남아 본편까지 다시 받게 된다. 보조 트랙 실패는 따로 세어
      // 완료 문구에 알리고, 사용자 취소(부모 abort)일 때만 그대로 던진다
      const downloadAux = async (segs, suffix, cacheKey, jobKey, est) => {
        if (!segs) return;
        jobAdd(jobKey, est || 0); // 보조 오디오/자막도 예상 총량에 포함
        // 트랙마다 자식 컨트롤러를 따로 쓴다. downloadHls가 실패 시 자기 컨트롤러를
        // abort하므로, 공유하면 오디오 실패가 뒤의 자막까지 stop으로 막는다
        const auxCtrl = new AbortController();
        const stopAux = () => auxCtrl.abort();
        if (controller.signal.aborted) auxCtrl.abort();
        else controller.signal.addEventListener("abort", stopAux, { once: true });
        try { await downloadHls(segs, auxCtrl, suffix, cacheKey, jobKey, est || 0); }
        catch (err) { jobFail(jobKey); if (controller.signal.aborted) throw err; auxFailed++; failedAux.push({ segs, suffix, cacheKey, est: est || 0 }); }
        finally { controller.signal.removeEventListener("abort", stopAux); }
      };
      let imgFailed = 0, imgCancelled = false;
      for (let n = 0; vidQueue.length; n++) { // 영상은 1개씩 순서대로 (이미지는 병렬로 동시 진행)
        const itemIdx = vidQueue.shift();
        const item = list[itemIdx];
        items.push(item);
        vidLabel = vidQueued.size > 1 ? `영상 ${n + 1}/${vidQueued.size}` : ""; // 남은 시간 보정은 전체 작업 기준으로 유지
        const tag = vidQueued.size > 1 ? "_" + (n + 1) : "";
        // 항목마다 자식 컨트롤러를 쓴다. downloadHls는 실패 시 형제 워커를 멈추려고
        // 자기 컨트롤러를 abort하는데, 공유 컨트롤러를 쓰면 그 abort가 다음 항목과
        // 뒤에 queued된 이미지까지 전부 "stop"으로 막아 중간 실패를 넘기지 못한다.
        // 사용자 취소(부모 abort)는 자식에게 그대로 전파된다
        const itemCtrl = new AbortController();
        const stopItem = () => itemCtrl.abort();
        if (controller.signal.aborted) itemCtrl.abort();
        else controller.signal.addEventListener("abort", stopItem, { once: true });
        try {
          if (item.type === "HLS" || item.type === "DASH") {
            const cachedP = parsedCache.get(itemIdx);
            const { segs, audio, subs, auxFailed: auxParseFailed = 0, live, est, audioEst, subEst } =
              cachedP && Date.now() - cachedP.at < 60000 ? cachedP.p // 미리 읽은 목록 재사용 (오래됐으면 토큰 만료 우려로 다시 읽음)
              : item.type === "HLS" ? await parsePlaylist(item.u, itemCtrl)
              : await parseDash(item.u, itemCtrl);
            auxFailed += auxParseFailed; // 목록 단계에서 빠진 오디오·자막도 완료 문구에 반영
            if (live) livePartial = true; // 라이브면 지금까지 나온 부분만 저장됨을 완료 문구에 알린다
            if (est) jobEst("v:" + itemIdx, est);
            if (audio) jobAdd("v:" + itemIdx + "_a", audioEst || 0); // 보조 트랙도 분모에 미리 포함
            if (subs) jobAdd("v:" + itemIdx + "_sub", subEst || 0);
            // 이어받기 키에 파일명 태그(_1 등)를 넣으면 선택 개수가 달라질 때 키가 바뀌어
            // 보관해둔 세그먼트를 못 찾는다. 후보 주소는 목록 안에서 유일하니 주소만으로 충분
            await downloadHls(segs, itemCtrl, tag, item.u, "v:" + itemIdx, est || 0);
            await downloadAux(audio, tag + "_a", item.u + "_a", "v:" + itemIdx + "_a", audioEst || 0);
            await downloadAux(subs, tag + "_sub", item.u + "_sub", "v:" + itemIdx + "_sub", subEst || 0);
          } else {
            await downloadFile(item, itemCtrl, tag, "v:" + itemIdx);
          }
          if (controller.signal.aborted) throw new Error("stop"); // 취소 뒤에는 받음 기록을 남기지 않음
          results.push({ status: "fulfilled" });
          markDone(item.u, rows[itemIdx] && rows[itemIdx]._doneEl); // 완료 즉시 "다운로드 받음" 표시
        } catch (err) {
          jobFail("v:" + itemIdx); jobFail("v:" + itemIdx + "_a"); jobFail("v:" + itemIdx + "_sub"); // 실패 항목은 분모에서 제외
          results.push({ status: "rejected", reason: err });
          if (err && err.message === "stop" && controller.signal.aborted) break; // 사용자 취소일 때만 전체 중단
        } finally {
          controller.signal.removeEventListener("abort", stopItem);
        }
      }
      vidLabel = "";
      const imgRes2 = await waitImgs(); // 영상과 병렬로 받은 이미지 전부 끝날 때까지
      imgFailed = imgRes2.failed; imgOpened = imgRes2.opened; imgSaved = imgRes2.saved;
      imgCancelled = controller.signal.aborted; // 취소하면 남은 이미지는 저장 안 함 (병렬 큐가 중단)
      if (job) job.label = "";
      const failedIdx = results.map((r, n) => r.status === "rejected" ? n : -1).filter((n) => n >= 0);
      items.forEach((item, n) => { // 다운로드 불가능한 파일은 표시하지 않음
        const row = rows[list.indexOf(item)];
        // 취소(stop)는 받을 수 없는 파일이 아니다. 행까지 숨기면 선택 개수에만
        // 남고 다시 눌러 이어받을 길이 없어지므로 취소한 항목은 행을 남긴다
        const cancelledItem = results[n] && results[n].reason && results[n].reason.message === "stop";
        const hideRow = failedIdx.includes(n) && !cancelledItem;
        // 숨기는 순간 그 행에 있던 포커스가 사라지므로 종료 정리에서 보이는 쪽으로 옮긴다
        // (썸네일 확인으로 이미지 행이 빠질 때와 같은 기준)
        if (row && hideRow && root.activeElement === row) rowFocusHidden = true;
        if (row) row.style.display = hideRow ? "none" : "grid";
      });
      // 영상이 전부 실패해도 병렬로 저장된 이미지가 있으면 실패로만 덮지 않고 부분 완료로 알린다
      if (items.length && failedIdx.length === items.length && !imgSaved && !imgOpened) throw results[failedIdx[0]].reason;
      try {
        // 다시 받은 항목은 최신으로 옮겨 20000개 제한에서 먼저 지워지지 않게
        items.forEach((item, n) => { // 부분 실패 시 실패한 항목까지 "받음"으로 기록하지 않음
          if (!results[n] || results[n].status !== "fulfilled") return;
          histStoreKeys(item.u).forEach((k) => { doneHist.delete(k); doneHist.add(k); });
        });
        saveHist();
      } catch {}
      // 이미지 저장 중 취소하면 남은 이미지가 안 저장됐는데도 "완료"로 덮였다.
      // 받음 기록을 남긴 뒤 취소로 던져, 저장된 게 있을 때만 완료로 표시하는 기존 규칙을 따른다
      if (imgCancelled) throw new Error("stop");
      // 이미지가 전부 실패·새 탭으로 넘어갔는데도 영상만 보고 "완료"로 표시하지 않게
      // (이미지만 저장하는 흐름은 이미 개수를 나눠 표시한다)
      const notes = [livePartial && "라이브면 지금까지 나온 부분만 저장됨",
        failedIdx.length && `영상 ${failedIdx.length}개 실패`,
        failedIdx.length && failedIdx.length === items.length && imgSaved && `이미지 ${imgSaved}개 저장`, // 전부 실패한 경우에만 저장된 이미지를 함께 알림 (일부 성공 시 기존 문구 유지)
        auxFailed && "오디오/자막 일부 실패",
        imgOpened && `이미지 ${imgOpened}개는 새 탭에서 직접 저장`,
        imgFailed && `이미지 ${imgFailed}개 실패`].filter(Boolean);
      const partial = failedIdx.length || auxFailed || imgFailed || imgOpened;
      setStatus(notes.length ? "완료 · " + notes.join(" · ") : "완료", partial ? null : 1, true); // 부분 실패·새 탭은 실패 알림 경로 (setStatus)
      // 부분 실패면 이유·다시 받기 버튼이 보이게 펼친다. 다중은 시작 때 접혀 있어
      // "접지 않기"만으로는 축소 패널에 "완료"만 보이고 버튼이 숨은 채 남았다.
      // 라이브 부분 저장도 실패는 아니지만(완료 알림·초록 바 유지) 안내가 축소
      // 패널에 숨으면 전부 받은 줄 알게 되므로 펼친 채로 남긴다
      if (!partial && !failedAux.length && !livePartial) collapse(); else expand();
    } catch (err) {
      expand();
      const ERRMSG = {
        "404": "서버에서 파일을 못 찾았어요 (404). 영상을 재생한 뒤 다시 눌러보세요",
        "401": "로그인이 필요해요 (401). 로그인한 뒤 다시 눌러보세요",
        "403": "서버가 접근을 거부했어요 (403). 재생 중인지 확인해 주세요",
        "410": "파일이 사라졌어요 (410). 영상을 재생한 뒤 다시 눌러보세요",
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
      setStatus(msg === "stop" ? "취소했어요" + (savedBytes ? " · 일부 저장됨" : imgSaved ? ` · 이미지 ${imgSaved}개 저장됨` : "") + (imgOpened ? ` · 이미지 ${imgOpened}개는 새 탭에서 직접 저장` : "") // 취소 후 일부 저장도 완료 문구·알림 금지, 저장·새 탭 이미지도 숨기지 않음
        : "실패: " + (ERRMSG[msg]
          // 큰 파일을 한 번에 메모리에 담다 나는 RangeError는 원문(Invalid typed
          // array length 등)만으로는 원인을 알 수 없어 사람 말로 바꾼다
          || (err && err.name === "RangeError" ? "파일이 너무 커서 브라우저 메모리에 담지 못했어요"
          : /^\d{3}$/.test(msg) ? `서버가 요청을 처리하지 못했어요 (${msg})`
            : `알 수 없는 오류예요${safeMsg ? ` (${safeMsg})` : ""}`)), null, true); // 원문은 주소 제거·길이 제한 후 괄호로만 남김
    } finally {
      panel._cleanup?.();
      pageVids.forEach(({ v, preload, playing }) => {
        try { v.preload = preload; if (playing) v.play().catch(() => {}); } catch {}
      });
      if (failedAux.length) retryBtn.hidden = false; // 실패했을 때만 다시 받기 버튼을 띄운다
      panel._r = false;
      if (barAnim) { barAnim.pause(); barAnim = null; } // 취소·실패 시 진행 바를 진행 중이던 위치에 그대로 멈춤
      controller = null;
      // 다운로드 실패로 행이 숨겨져 항목이 1개 이하로 줄면 전체 선택 행이 항목
      // 자체와 겹친다 (확인·이미지 제외 때와 같은 기준). 선택·주 버튼 재시도는 그대로
      const selFocus = selBtnRow.contains(root.activeElement);
      if (probeDone && rows.filter((r) => r.style.display !== "none").length + imgUrls.length <= 1) selBtnRow.remove();
      refreshSelection(); // 영상 행이 전부 숨겨졌으면 이미지 전체 선택 중복도 뺀다
      syncPrimaryBtn(); // 이미지만 선택한 경우도 다시 누를 수 있게
      // 숨겨지는 버튼에 포커스가 있으면 닫기 버튼으로 옮겨 포커스를 잃지 않게 (숨긴 뒤엔 activeElement가 초기화됨)
      const focusLost = miniFocused || rowFocusHidden || root.activeElement === pauseBtn || root.activeElement === cancelBtn ||
        (selFocus && !selBtnRow.contains(root.activeElement));
      miniFocused = false;
      cancelBtn.hidden = true;
      pauseBtn.hidden = true;
      subRow.style.display = "none";
      closeBtn.style.display = "";
      // 예약된 펼침이 축소 패널을 숨기면 그때 보이는 버튼으로 마저 옮긴다
      if (focusLost && miniOpen && morphPending === "expand") morphFocus = true;
      if (focusLost) (miniOpen ? mini : closeBtn).focus(); // 접힌 채 끝나면 닫기가 숨겨져 있어 축소 패널로
    }
  };
  try { imgBtn.onclick(); } catch {} // 이미지도 자동으로 추출해서 영상과 함께 보여준다. 추출 실패가 영상 다운로드를 막지 않게
  if (list.length > 1) { // 다중일 때도 이미지를 포함해 전부 자동으로 다운로드 (이미 받은 건 제외)
    panel._autoAll = true;
    primaryBtn.click();
  } else if (list.length === 1 && !histHas(list[0].u)) {
    panel._autoAll = true; // 단일도 이미지를 함께 자동으로 받는다 (이미 받은 이미지는 제외)
    setImgsSelected(true);
    refreshSelection();
    if (list[0].sure) primaryBtn.click(); // 다중 선택과 같은 로직으로 바로 시작 (중복 검증 제거)
    else probePromise.then((oks) => {
      if (!panel.isConnected || panel._r || panel._choosing) return; // 직접 시작한 저장·선택 행은 건드리지 않음
      if (oks[0]) { primaryBtn.click(); return; }
      // 확인에서 빠진 영상 때문에 안 받은 이미지까지 자동 다운로드에서 빠지지 않게
      // (다중은 확인 뒤 실패 후보만 빼고 이미지를 마저 받는다). 확인을 기다리는 동안
      // 사용자가 직접 뺀 이미지는 다시 고르지 않고, 받은 이미지만 빼고 시작한다
      [...selectedImgs].forEach((u) => { if (histHas(u)) selectedImgs.delete(u); });
      refreshSelection();
      if (selectedImgs.size) primaryBtn.click();
    });
  } else if (list.length === 1 && imgUrls.some((u) => !histHas(u))) {
    // 단일 영상을 이미 받았어도 안 받은 이미지는 자동으로 받는다 (받은 영상은 다시 안 받음)
    panel._autoAll = true;
    selected.clear();
    setImgsSelected(true);
    [...selectedImgs].forEach((u) => { if (histHas(u)) selectedImgs.delete(u); });
    refreshSelection();
    primaryBtn.click();
  } else if (!list.length && imgUrls.some((u) => !histHas(u))) { // 이미지만 있어도 자동으로 다운로드 (이미 받은 건 제외)
    setImgsSelected(true);
    [...selectedImgs].forEach((u) => { if (histHas(u)) selectedImgs.delete(u); });
    refreshSelection();
    primaryBtn.click();
  }
})();
