/**
 * In-app PDF reader that runs pdf.js inside a WebView.
 * The page itself is tiny; pdf.js and the PDF bytes are streamed in afterwards with
 * injectJavaScript in acknowledged chunks, so nothing is loaded from the network or file://.
 */

/** Gives the page a real origin so blob: module workers are allowed. CSP blocks every network request. */
export const READER_BASE_URL = "https://reader.campusos.invalid/";

/** Raw bytes per injected chunk (multiple of 3, so every chunk is clean base64). */
export const PDF_CHUNK_BYTES = 3 * 256 * 1024;

const SOURCE_CHUNK_CHARS = 512 * 1024;

let sourceChunks: { key: "lib" | "worker"; json: string }[] | null = null;

/** pdf.js sources as JSON string literals, ready to inject. Built once per app session. */
export function pdfjsChunks() {
  if (sourceChunks) return sourceChunks;
  const mod = require("./pdfjs-sources.generated") as typeof import("./pdfjs-sources.generated");
  const out: { key: "lib" | "worker"; json: string }[] = [];
  for (const [key, src] of [
    ["lib", mod.PDFJS_LIB],
    ["worker", mod.PDFJS_WORKER],
  ] as const) {
    for (let i = 0; i < src.length; i += SOURCE_CHUNK_CHARS) out.push({ key, json: JSON.stringify(src.slice(i, i + SOURCE_CHUNK_CHARS)) });
  }
  sourceChunks = out;
  return out;
}

const B64 = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", (c) => c.charCodeAt(0));

export function bytesToBase64(bytes: Uint8Array) {
  const len = bytes.length;
  const out = new Uint8Array(Math.ceil(len / 3) * 4);
  let o = 0;
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out[o++] = B64[n >> 18];
    out[o++] = B64[(n >> 12) & 63];
    out[o++] = B64[(n >> 6) & 63];
    out[o++] = B64[n & 63];
  }
  if (i < len) {
    const two = i + 1 < len;
    const n = (bytes[i] << 16) | (two ? bytes[i + 1] << 8 : 0);
    out[o++] = B64[n >> 18];
    out[o++] = B64[(n >> 12) & 63];
    out[o++] = two ? B64[(n >> 6) & 63] : 61;
    out[o++] = 61;
  }
  let s = "";
  for (let k = 0; k < out.length; k += 0x8000) {
    s += String.fromCharCode.apply(null, out.subarray(k, k + 0x8000) as unknown as number[]);
  }
  return s;
}

export type ReaderMessage =
  | { t: "ready" }
  | { t: "ack" }
  | { t: "booted" }
  | { t: "loaded"; pages: number }
  | { t: "page"; page: number; pages: number }
  | { t: "error"; code: "script" | "unsupported" | "load" | "password"; message: string };

export function parseReaderMessage(raw: string): ReaderMessage | null {
  try {
    const m = JSON.parse(raw) as ReaderMessage;
    return m && typeof m === "object" && typeof m.t === "string" ? m : null;
  } catch {
    return null;
  }
}

const VIEWER_JS = String.raw`
(function () {
  "use strict";
  var RN = window.ReactNativeWebView;
  function post(m) { try { RN.postMessage(JSON.stringify(m)); } catch (e) {} }
  window.addEventListener("error", function (e) { post({ t: "error", code: "script", message: String(e.message || "Script error") }); });
  window.addEventListener("unhandledrejection", function (e) { var r = e.reason; post({ t: "error", code: "script", message: String((r && r.message) || r) }); });

  var GAP = 8, MAX_PX = 8000000;
  var root = document.getElementById("pages");
  var texts = {}, buf = null, filled = 0, lib = null, doc = null;
  var pages = [], total = 0, current = 0, reported = -1, startPage = 1, zoom = 1, busy = false, lastWidth = 0, io = null;

  var api = (window.__reader = {});
  api.text = function (key, part) { texts[key] = (texts[key] || "") + part; post({ t: "ack" }); };
  api.boot = function () {
    try {
      var libUrl = URL.createObjectURL(new Blob([texts.lib], { type: "text/javascript" }));
      var workerUrl = URL.createObjectURL(new Blob([texts.worker], { type: "text/javascript" }));
      texts = {};
      import(libUrl).then(function (ns) {
        lib = ns && ns.getDocument ? ns : window.pdfjsLib;
        if (!lib || !lib.getDocument) throw new Error("pdf.js did not load");
        lib.GlobalWorkerOptions.workerSrc = workerUrl;
        post({ t: "booted" });
      }).catch(function (e) { post({ t: "error", code: "unsupported", message: String((e && e.message) || e) }); });
    } catch (e) { post({ t: "error", code: "unsupported", message: String((e && e.message) || e) }); }
  };
  api.open = function (size, page) { buf = new Uint8Array(size); filled = 0; startPage = page || 1; post({ t: "ack" }); };
  api.bin = function (b64) {
    var s = atob(b64), n = s.length;
    for (var i = 0; i < n; i++) buf[filled + i] = s.charCodeAt(i);
    filled += n;
    post({ t: "ack" });
  };
  api.done = function () {
    var data = filled === buf.length ? buf : buf.subarray(0, filled);
    buf = null;
    var task = lib.getDocument({ data: data, useSystemFonts: true, useWorkerFetch: false, enableXfa: false, stopAtErrors: false });
    task.promise.then(function (d) {
      doc = d; total = d.numPages;
      return d.getPage(1);
    }).then(function (p1) {
      var v = p1.getViewport({ scale: 1 });
      build(v.height / v.width);
      post({ t: "loaded", pages: total });
      goTo(startPage);
    }).catch(function (e) {
      post({ t: "error", code: e && e.name === "PasswordException" ? "password" : "load", message: String((e && e.message) || e) });
    });
  };
  api.goto = function (n) { goTo(n); };

  function pageWidth() { return Math.max(120, document.documentElement.clientWidth - GAP * 2); }
  function scrollTop() { return window.visualViewport ? window.visualViewport.pageTop : window.scrollY; }
  function viewHeight() { return window.visualViewport ? window.visualViewport.height : window.innerHeight; }

  function build(ratio) {
    var w = pageWidth(), frag = document.createDocumentFragment();
    lastWidth = document.documentElement.clientWidth;
    for (var i = 0; i < total; i++) {
      var el = document.createElement("div");
      el.className = "page";
      el.style.width = w + "px";
      el.style.height = Math.round(w * ratio) + "px";
      var num = document.createElement("span");
      num.className = "num";
      num.textContent = String(i + 1);
      el.appendChild(num);
      frag.appendChild(el);
      pages.push({ i: i, el: el, ratio: ratio, canvas: null, task: null, zoom: 0, near: false, failed: false });
    }
    root.appendChild(frag);
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var p = pages[Number(e.target.getAttribute("data-i"))];
        p.near = e.isIntersecting;
        if (!p.near) release(p);
      });
      pump();
    }, { rootMargin: "150% 0px" });
    pages.forEach(function (p) { p.el.setAttribute("data-i", String(p.i)); io.observe(p.el); });
  }

  function wantedZoom(p) { return Math.abs(p.i - current) <= 1 ? zoom : 1; }

  function pump() {
    if (busy || !doc) return;
    var best = null;
    for (var i = 0; i < pages.length; i++) {
      var p = pages[i];
      if (!p.near || p.failed || p.task || (p.canvas && p.zoom === wantedZoom(p))) continue;
      if (!best || Math.abs(p.i - current) < Math.abs(best.i - current)) best = p;
    }
    if (best) render(best);
  }

  function dropCanvas(c) { c.width = 0; c.height = 0; if (c.parentNode) c.parentNode.removeChild(c); }

  function release(p) {
    if (p.task) { p.task.cancel(); p.task = null; }
    if (p.canvas) { dropCanvas(p.canvas); p.canvas = null; }
    p.zoom = 0;
  }

  function resize(p, ratio) {
    var before = p.el.offsetHeight, above = p.el.offsetTop < scrollTop();
    p.ratio = ratio;
    var h = Math.round(p.el.clientWidth * ratio);
    p.el.style.height = h + "px";
    if (above) window.scrollBy(0, h - before);
  }

  function render(p) {
    busy = true;
    var z = wantedZoom(p);
    doc.getPage(p.i + 1).then(function (page) {
      if (!p.near) return;
      var v1 = page.getViewport({ scale: 1 });
      var ratio = v1.height / v1.width;
      if (Math.abs(ratio - p.ratio) > 0.002) resize(p, ratio);
      var scale = (p.el.clientWidth / v1.width) * (window.devicePixelRatio || 1) * z;
      var px = v1.width * v1.height * scale * scale;
      if (px > MAX_PX) scale = scale * Math.sqrt(MAX_PX / px);
      var vp = page.getViewport({ scale: scale });
      var c = document.createElement("canvas");
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      p.task = page.render({ canvas: c, canvasContext: c.getContext("2d", { alpha: false }), viewport: vp });
      return p.task.promise.then(function () {
        p.task = null;
        if (!p.near) { dropCanvas(c); return; }
        if (p.canvas) dropCanvas(p.canvas);
        p.canvas = c;
        p.zoom = z;
        p.el.appendChild(c);
        page.cleanup();
      });
    }).catch(function (e) {
      p.task = null;
      if (!e || e.name !== "RenderingCancelledException") {
        p.failed = true;
        p.el.querySelector(".num").textContent = "Page " + (p.i + 1) + " couldn't be shown";
      }
    }).then(function () { busy = false; pump(); });
  }

  function onScroll() {
    if (!total) return;
    var top = scrollTop(), h = viewHeight(), idx;
    if (top + h >= document.documentElement.scrollHeight - 4) idx = total - 1;
    else {
      var y = top + h * 0.4, lo = 0, hi = total - 1;
      while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (pages[mid].el.offsetTop <= y) lo = mid; else hi = mid - 1; }
      idx = lo;
    }
    if (idx !== current) { current = idx; pump(); }
    if (current !== reported) { reported = current; post({ t: "page", page: current + 1, pages: total }); }
  }

  function goTo(n) {
    if (!total) return;
    var i = Math.min(total, Math.max(1, Math.round(Number(n) || 1))) - 1;
    current = i;
    window.scrollTo(0, Math.max(0, pages[i].el.offsetTop - GAP));
    reported = -1;
    onScroll();
    pump();
  }

  var ticking = false;
  function onScrollEvent() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () { ticking = false; onScroll(); });
  }
  window.addEventListener("scroll", onScrollEvent, { passive: true });

  var zoomTimer = 0;
  if (window.visualViewport) {
    window.visualViewport.addEventListener("scroll", onScrollEvent);
    window.visualViewport.addEventListener("resize", function () {
      clearTimeout(zoomTimer);
      zoomTimer = setTimeout(function () {
        var s = window.visualViewport.scale || 1;
        var z = s >= 2.5 ? 3 : s >= 1.6 ? 2 : 1;
        if (z !== zoom) { zoom = z; pump(); }
        onScroll();
      }, 300);
    });
  }

  window.addEventListener("resize", function () {
    var width = document.documentElement.clientWidth;
    if (!total || width === lastWidth) return;
    lastWidth = width;
    var keep = current + 1, w = pageWidth();
    pages.forEach(function (p) {
      release(p);
      p.el.style.width = w + "px";
      p.el.style.height = Math.round(w * p.ratio) + "px";
    });
    goTo(keep);
  });

  post({ t: "ready" });
})();
`;

export function readerHtml(background: string) {
  return `<!doctype html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=4, user-scalable=yes">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; connect-src blob: data:">
<style>
html,body{margin:0;padding:0;background:${background};-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}
body{padding:${8}px 0 32px}
.page{position:relative;margin:0 auto 8px;background:#fff;border-radius:3px;box-shadow:0 1px 6px rgba(0,0,0,.4);overflow:hidden}
.page canvas{position:absolute;top:0;left:0;width:100%;height:100%;display:block}
.num{position:absolute;left:0;right:0;top:45%;text-align:center;font:600 14px sans-serif;color:#9a95ab}
</style>
</head><body><div id="pages"></div><script>${VIEWER_JS}</script></body></html>`;
}
