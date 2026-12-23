// send.js — 다운크릿 보내기: 페이지에서 영상·이미지 주소를 추출해 Muse에게 보낼 텍스트를 만든다.
// 추출 기준은 서버형 v1.3.50(북마크릿과 동일)에서 빌드 시점에 그대로 가져왔다. 직접 고치지 말고 build.mjs로 다시 만든다.
(() => {
  const old = document.getElementById("_ds");
  if (old) old.remove();
  const media = (() => {
  const doc = document;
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
    root.querySelectorAll(dataAttrs.map((a) => "[" + a + "]").join(","))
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

  return list.map((c) => ({ url: c.u, type: c.type.toLowerCase() }));
})();
  const images = (() => {
  const doc = document;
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
    let curBase = doc.baseURI; const addUrl = (u) => { // 넣었으면 true: 가짜·광고 주소면 호출 쪽이 다음 후보를 시도한다
      if (!u || u.startsWith("data:")) return false;
      if (/banner|(?:^|[^a-z0-9])ad[sx]?[._/-]|promo|logo|icon|sprite|tracking|pixel/i.test(u)) return false;
      // 영상 후보와 같은 기준: 프래그먼트만 다른 같은 이미지가 중복으로 뜨지 않게 떼어 합친다
      // 상대 주소(og:image·data-src·srcset 등)는 영상 후보와 같은 기준으로 문서
      // 기준 주소(<base href> 포함)로 푼다. location.href로 풀면 base가 있는
      // 페이지에서 엉뚱한 곳을 요청해 멀쩡한 이미지가 깨진 것으로 빠진다
      try { const xu = new URL(u, curBase || doc.baseURI || location.href);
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
        try { const x = new URL(u, curBase || doc.baseURI || location.href);
          if (/^(?:javascript|vbscript|data|about|chrome):$/.test(x.protocol)) return false;
          x.hash = ""; return !thumbSet.has(x.href); } catch { return false; }
      });
      real.sort((a, b) => b[1] - a[1]);
      return real.length ? real[0][0] : "";
    };
    const imgRoots = []; const seenDocs = new Set();
    const collectRoots = (root, depth) => {
      imgRoots.push(root);
      if (depth >= 3) return;
      root.querySelectorAll("*").forEach((el) => { if (el.shadowRoot) collectRoots(el.shadowRoot, depth + 1); });
      root.querySelectorAll("iframe,frame").forEach((fr) => { try {
        const inner = fr.contentDocument;
        if (inner && !seenDocs.has(inner)) { seenDocs.add(inner); collectRoots(inner, depth + 1); }
      } catch {} }); // 교차 출처 iframe은 접근 불가 (북마크릿과 동일)
    };
    seenDocs.add(doc); collectRoots(doc, 0);
    imgRoots.flatMap((r) => [...r.querySelectorAll("img")]).forEach((im) => {
      curBase = im.ownerDocument?.baseURI || doc.baseURI;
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
  return [...urls];
})();
  const lines = [
    "다운크릿 보내기 v1",
    "페이지: " + location.href,
    "영상 " + media.length + "개",
    ...media.map((m) => "- [" + m.type + "] " + m.url),
    "이미지 " + images.length + "개",
    ...images.map((u) => "- " + u),
    "위 영상·이미지를 전부 다운로드해줘. 페이지 주소는 Referer로 써줘.",
  ];
  const payload = lines.join("\n");

  const panel = document.createElement("div");
  panel.id = "_ds";
  panel.style.cssText = "position:fixed;top:72px;left:50%;transform:translateX(-50%);z-index:2147483647;width:min(92vw,380px);padding:18px;border-radius:30px;background:rgba(28,28,30,.82);color:#fff;font:15px/1.45 -apple-system,system-ui,sans-serif;backdrop-filter:blur(24px) saturate(1.6);-webkit-backdrop-filter:blur(24px) saturate(1.6);box-shadow:0 18px 50px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.25)";
  const title = document.createElement("div");
  title.textContent = "다운크릿 보내기";
  title.style.cssText = "font-size:17px;font-weight:700;margin-bottom:6px";
  const info = document.createElement("div");
  info.id = "_ds_info";
  info.textContent = media.length || images.length
    ? "영상 " + media.length + "개 · 이미지 " + images.length + "개를 찾았어요. Muse에게 보내면 전부 받아드려요."
    : "영상·이미지를 찾지 못했어요.";
  info.style.cssText = "opacity:.85;margin-bottom:14px";
  panel.append(title, info);

  const btn = (label, primary, onClick) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = "display:block;width:100%;min-height:44px;margin-top:8px;border:0;border-radius:14px;font-size:16px;font-weight:600;cursor:pointer;" +
      (primary ? "background:#0a84ff;color:#fff" : "background:rgba(255,255,255,.16);color:#fff");
    b.onclick = onClick;
    panel.append(b);
    return b;
  };
  const done = (msg) => { info.textContent = msg; };

  if (media.length || images.length) {
    btn("Muse에게 보내기", true, async () => {
      try {
        if (navigator.share) { await navigator.share({ title: "다운크릿 보내기", text: payload }); done("보냈어요. Muse가 받기 시작하면 알려드릴게요."); return; }
        throw 0;
      } catch (e) {
        if (e && e.name === "AbortError") return;
        try { await navigator.clipboard.writeText(payload); done("복사했어요. Muse 채팅에 붙여넣어 주세요."); }
        catch { done("복사가 막혔어요. 아래 복사 버튼을 눌러주세요."); }
      }
    });
    btn("주소 복사", false, async () => {
      try { await navigator.clipboard.writeText(payload); done("복사했어요. Muse 채팅에 붙여넣어 주세요."); }
      catch {
        const ta = document.createElement("textarea");
        ta.value = payload; ta.style.cssText = "width:100%;height:120px;margin-top:8px;border-radius:10px";
        panel.append(ta); ta.select();
        done("아래 칸을 길게 눌러 전체 복사해 주세요.");
      }
    });
  }
  btn("닫기", false, () => panel.remove());
  document.documentElement.append(panel);
})();
