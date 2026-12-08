/* =====================================================================
   public/compat/prelude.js — 老内核兼容垫片（ES5 ONLY，必须是 <head> 第一个脚本）
   拼装来源：.devtools/forensics/compat-prelude.js（ES2015+ API 垫片）
           + .devtools/forensics/oldwebview-shim.js 的第 2、4 段（RegExp \\p{...} / globalThis / Symbol.asyncIterator）
   为什么要它：安卓 8.1 的 WebView 是 Chromium 6x。
     1) docx 在模块顶层执行 new RegExp("^\\p{L}...","u")，Chromium<64 无 Unicode 属性转义，抛 SyntaxError；
     2) zod v4 在模块顶层执行 BigInt("-9223372036854775808")，Chromium<67 无 BigInt，抛 ReferenceError；
     两条都会让 System.import 的整张模块图 reject，index.html 的启动遮罩永远不消失 = 白屏。
   本文件不得使用任何 ES2015+ 语法（箭头函数/const/let/模板串/class），它要比 legacy 包更早跑起来。
   ===================================================================== */
/* =====================================================================
   compat-prelude.js  —  ES5-only compatibility shim for old Android WebView
   Target: Chromium 53+ (Android 8.1 stock WebView). Must be the FIRST
   script in <head>, before any module or legacy bundle executes.
   No ES2015+ syntax inside this file (runs even on Chrome 49-).
   ===================================================================== */
(function (w) {
  'use strict';
  if (!w) { return; }
  var d = w.document;

  /* ---------- BigInt (Chrome 67+) -------------------------------------
     zod v4's module top level computes BigInt("-9223372036854775808")
     => ReferenceError on Chrome <67, at import time, uncatchable.     */
  if (typeof w.BigInt === 'undefined') {
    var FakeBigInt = function (v) { return Number(v); };
    FakeBigInt.asIntN = function (b, v) { return Number(v); };
    FakeBigInt.asUintN = function (b, v) { return Number(v); };
    w.BigInt = FakeBigInt;
  }

  /* ---------- Proxy (Chrome 49+) --------------------------------------
     @capacitor/core registerPlugin() does new Proxy({}, {get}) inside
     the function body, but every plugin module calls registerPlugin at
     module top level. Our shim covers the "empty target + get trap"
     shape Capacitor uses (and idb's get/set/has shape).              */
  if (typeof w.Proxy === 'undefined') {
    w.Proxy = function (target, handler) {
      if (!target || typeof target !== 'object') { return target; }
      var h = handler || {};
      var gt = h.get, st = h.set;
      var out = {};
      var k;
      for (k in target) {
        if (Object.prototype.hasOwnProperty.call(target, k)) { out[k] = target[k]; }
      }
      var names = Object.getOwnPropertyNames(target);
      for (var i = 0; i < names.length; i++) {
        (function (p) {
          try {
            Object.defineProperty(out, p, {
              configurable: true, enumerable: true,
              get: function () { return gt ? gt.call(h, target, p, target) : target[p]; },
              set: function (v) { if (st) { st.call(h, target, p, v, target); } else { target[p] = v; } }
            });
          } catch (e) {}
        })(names[i]);
      }
      if (gt) {
        ['toJSON', '$$typeof', 'addListener', 'removeListener'].forEach(function (p) {
          try {
            Object.defineProperty(out, p, {
              configurable: true, enumerable: false,
              get: function () { return gt.call(h, target, p, target); }
            });
          } catch (e) {}
        });
        try { Object.defineProperty(out, '__isProxyShim', { value: true }); } catch (e) {}
      }
      return out;
    };
    try {
      Object.defineProperty(w, 'Proxy', { value: w.Proxy, writable: true, configurable: true, enumerable: false });
    } catch (e) {}
  }
  if (typeof w.Reflect === 'undefined') { w.Reflect = {}; }
  if (typeof w.Reflect.ownKeys === 'undefined') {
    w.Reflect.ownKeys = function (o) {
      var ks = Object.getOwnPropertyNames(o);
      return Object.getOwnPropertySymbols ? ks.concat(Object.getOwnPropertySymbols(o)) : ks;
    };
  }
  if (typeof w.Reflect.getOwnPropertyDescriptor === 'undefined') {
    w.Reflect.getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  }

  /* ---------- AbortController / AbortSignal (Chrome 66+) ------------- */
  if (typeof w.AbortController === 'undefined') {
    var Sig = function () { this.aborted = false; this.onabort = null; this._ls = []; this.reason = undefined; };
    Sig.prototype.addEventListener = function (t, fn) { if (t === 'abort') { this._ls.push(fn); } };
    Sig.prototype.removeEventListener = function (t, fn) { var i = this._ls.indexOf(fn); if (i > -1) { this._ls.splice(i, 1); } };
    Sig.prototype._fire = function () {
      var ev = { type: 'abort', target: this };
      for (var i = 0; i < this._ls.length; i++) { try { this._ls[i].call(this, ev); } catch (e) {} }
      if (typeof this.onabort === 'function') { try { this.onabort.call(this, ev); } catch (e) {} }
    };
    Sig.prototype.dispatchEvent = function () { this._fire(); return true; };
    Sig.prototype.throwIfAborted = function () {
      if (this.aborted) { var e = new Error('The operation was aborted.'); e.name = 'AbortError'; throw e; }
    };
    var Ctrl = function () { this.signal = new Sig(); };
    Ctrl.prototype.abort = function (reason) {
      if (this.signal.aborted) { return; }
      this.signal.aborted = true; this.signal.reason = reason;
      this.signal._fire();
    };
    Sig.abort = function (reason) { var s = new Sig(); s.aborted = true; s.reason = reason; return s; };
    Sig.timeout = function (ms) {
      var s = new Sig();
      setTimeout(function () { s.aborted = true; s._fire(); }, ms);
      return s;
    };
    w.AbortSignal = Sig;
    w.AbortController = Ctrl;
  } else {
    if (!w.AbortSignal.abort) { w.AbortSignal.abort = function () { var c = new w.AbortController(); c.abort(); return c.signal; }; }
    if (!w.AbortSignal.timeout) { w.AbortSignal.timeout = function (ms) { var c = new w.AbortController(); setTimeout(function () { c.abort(); }, ms); return c.signal; }; }
    if (!w.AbortSignal.prototype.throwIfAborted) {
      w.AbortSignal.prototype.throwIfAborted = function () {
        if (this.aborted) { var e = new Error('The operation was aborted.'); e.name = 'AbortError'; throw e; }
      };
    }
  }

  /* ---------- Array ---------------------------------------------- */
  if (![].includes) {
    Array.prototype.includes = function (x) {
      for (var i = 0; i < this.length; i++) {
        if (this[i] === x || (x !== x && this[i] !== this[i])) { return true; }
      }
      return false;
    };
  }
  if (![].flat) {
    Array.prototype.flat = function (depth) {
      var dd = depth === undefined ? 1 : depth, out = [];
      (function walk(a, lv) {
        for (var i = 0; i < a.length; i++) {
          if (Object.prototype.toString.call(a[i]) === '[object Array]' && lv > 0) { walk(a[i], lv - 1); }
          else { out.push(a[i]); }
        }
      })(this, dd);
      return out;
    };
  }
  if (![].flatMap) {
    Array.prototype.flatMap = function (fn, thisArg) {
      var r = [];
      for (var i = 0; i < this.length; i++) {
        var v = fn.call(thisArg, this[i], i, this);
        if (Object.prototype.toString.call(v) === '[object Array]') {
          for (var j = 0; j < v.length; j++) { r.push(v[j]); }
        } else { r.push(v); }
      }
      return r;
    };
  }
  if (![].at) {
    Array.prototype.at = function (n) {
      n = Math.trunc ? Math.trunc(n) || 0 : (n | 0);
      if (n < 0) { n += this.length; }
      return (n < 0 || n >= this.length) ? undefined : this[n];
    };
  }
  if (![].findLast) {
    Array.prototype.findLast = function (fn, t) {
      for (var i = this.length - 1; i >= 0; i--) { if (fn.call(t, this[i], i, this)) { return this[i]; } }
      return undefined;
    };
  }
  if (![].findLastIndex) {
    Array.prototype.findLastIndex = function (fn, t) {
      for (var i = this.length - 1; i >= 0; i--) { if (fn.call(t, this[i], i, this)) { return i; } }
      return -1;
    };
  }

  /* ---------- String ---------------------------------------------- */
  if (!String.prototype.at) {
    String.prototype.at = function (n) {
      var s = String(this);
      n = Math.trunc ? Math.trunc(n) || 0 : (n | 0);
      if (n < 0) { n += s.length; }
      return (n < 0 || n >= s.length) ? undefined : s.charAt(n);
    };
  }
  if (!String.prototype.padStart) {
    String.prototype.padStart = function (len, pad) {
      var s = String(this); pad = pad === undefined ? ' ' : String(pad);
      if (pad === '') { return s; }
      while (s.length < len) { s = pad + s; }
      return s.length > len ? s.slice(s.length - len) : s;
    };
  }
  if (!String.prototype.padEnd) {
    String.prototype.padEnd = function (len, pad) {
      var s = String(this); pad = pad === undefined ? ' ' : String(pad);
      if (pad === '') { return s; }
      while (s.length < len) { s = s + pad; }
      return s.length > len ? s.slice(0, len) : s;
    };
  }
  if (!String.prototype.startsWith) {
    String.prototype.startsWith = function (s, p) { return String(this).substr(p || 0, s.length) === s; };
  }
  if (!String.prototype.endsWith) {
    String.prototype.endsWith = function (s, l) {
      var str = String(this); l = l === undefined ? str.length : l;
      return str.substring(l - s.length, l) === s;
    };
  }
  if (!String.prototype.includes) {
    String.prototype.includes = function (s, p) { return String(this).indexOf(s, p || 0) !== -1; };
  }
  if (!String.prototype.trimStart) {
    String.prototype.trimStart = function () { return String(this).replace(/^\s+/, ''); };
  }
  if (!String.prototype.trimEnd) {
    String.prototype.trimEnd = function () { return String(this).replace(/\s+$/, ''); };
  }
  if (!String.prototype.replaceAll) {
    String.prototype.replaceAll = function (a, b) {
      var s = String(this);
      if (Object.prototype.toString.call(a) === '[object RegExp]') {
        if (!a.global) { throw new TypeError('replaceAll must be called with a global RegExp'); }
        return s.replace(a, b);
      }
      return s.split(String(a)).join(String(b));
    };
  }
  if (!String.prototype.matchAll) {
    String.prototype.matchAll = function (re) {
      var s = String(this), out = [];
      var flags = re.flags || '';
      if (flags.indexOf('g') < 0) { flags += 'g'; }
      var r2 = new RegExp(re.source, flags), m;
      while ((m = r2.exec(s)) !== null) {
        m.input = s; out.push(m);
        if (m.index === r2.lastIndex) { r2.lastIndex++; }
      }
      return out;
    };
  }
  if (!String.prototype.codePointAt) {
    String.prototype.codePointAt = function (i) {
      var s = String(this), c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        var c2 = s.charCodeAt(i + 1);
        return ((c - 0xd800) * 0x400) + (c2 - 0xdc00) + 0x10000;
      }
      return c;
    };
  }
  if (!String.fromCodePoint) {
    String.fromCodePoint = function () {
      var out = '';
      for (var i = 0; i < arguments.length; i++) {
        var c = Number(arguments[i]);
        if (c <= 0xffff) { out += String.fromCharCode(c); }
        else { c -= 0x10000; out += String.fromCharCode((c >> 10) + 0xd800, (c % 0x400) + 0xdc00); }
      }
      return out;
    };
  }

  /* ---------- Object ---------------------------------------------- */
  if (!Object.assign) {
    Object.assign = function (t) {
      for (var i = 1; i < arguments.length; i++) {
        var s = arguments[i];
        if (s) { for (var k in s) { if (Object.prototype.hasOwnProperty.call(s, k)) { t[k] = s[k]; } } }
      }
      return t;
    };
  }
  if (!Object.entries) {
    Object.entries = function (o) {
      var r = [], k;
      for (k in o) { if (Object.prototype.hasOwnProperty.call(o, k)) { r.push([k, o[k]]); } }
      return r;
    };
  }
  if (!Object.values) {
    Object.values = function (o) {
      var r = [], k;
      for (k in o) { if (Object.prototype.hasOwnProperty.call(o, k)) { r.push(o[k]); } }
      return r;
    };
  }
  if (!Object.fromEntries) {
    Object.fromEntries = function (it) {
      var r = {}, a = it;
      if (a && typeof a[Symbol.iterator] === 'function') { a = Array.prototype.slice.call(a); }
      for (var i = 0; i < a.length; i++) { r[a[i][0]] = a[i][1]; }
      return r;
    };
  }
  if (!Object.getOwnPropertyDescriptors) {
    Object.getOwnPropertyDescriptors = function (o) {
      var r = {}, ks = Object.getOwnPropertyNames(o);
      for (var i = 0; i < ks.length; i++) { r[ks[i]] = Object.getOwnPropertyDescriptor(o, ks[i]); }
      return r;
    };
  }
  if (!Object.hasOwn) {
    Object.hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  }

  /* ---------- Promise --------------------------------------------- */
  if (w.Promise) {
    if (!Promise.allSettled) {
      Promise.allSettled = function (list) {
        return Promise.all(Array.prototype.map.call(list, function (p) {
          return Promise.resolve(p).then(
            function (v) { return { status: 'fulfilled', value: v }; },
            function (e) { return { status: 'rejected', reason: e }; }
          );
        }));
      };
    }
    if (!Promise.any) {
      Promise.any = function (list) {
        return new Promise(function (res, rej) {
          var n = 0, total = list.length;
          if (total === 0) { rej(new Error('All promises were rejected')); return; }
          Array.prototype.forEach.call(list, function (p) {
            Promise.resolve(p).then(res, function () { if (++n === total) { rej(new Error('All promises were rejected')); } });
          });
        });
      };
    }
    if (!Promise.prototype['finally']) {
      Promise.prototype['finally'] = function (fn) {
        return this.then(
          function (v) { fn(); return v; },
          function (e) { fn(); throw e; }
        );
      };
    }
    if (!Promise.withResolvers) {
      Promise.withResolvers = function () {
        var resolve, reject;
        var promise = new Promise(function (a, b) { resolve = a; reject = b; });
        return { promise: promise, resolve: resolve, reject: reject };
      };
    }
  }
  if (!w.queueMicrotask) {
    w.queueMicrotask = function (fn) { Promise.resolve().then(fn); };
  }
  if (!w.requestIdleCallback) {
    w.requestIdleCallback = function (cb) {
      var t0 = Date.now();
      return setTimeout(function () {
        cb({ didTimeout: false, timeRemaining: function () { return Math.max(0, 50 - (Date.now() - t0)); } });
      }, 1);
    };
    w.cancelIdleCallback = function (id) { clearTimeout(id); };
  }

  /* ---------- crypto --------------------------------------------- */
  if (w.crypto) {
    if (!w.crypto.randomUUID) {
      w.crypto.randomUUID = function () {
        var b = new Uint8Array(16);
        if (w.crypto.getRandomValues) { w.crypto.getRandomValues(b); }
        else { for (var i = 0; i < 16; i++) { b[i] = Math.floor(Math.random() * 256); } }
        b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
        var h = [];
        for (var j = 0; j < 16; j++) { h.push((b[j] + 0x100).toString(16).substr(1)); }
        return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') + '-' + h.slice(8, 10).join('') + '-' + h.slice(10, 16).join('');
      };
    }
    if (!w.crypto.getRandomValues && w.msCrypto) { w.crypto.getRandomValues = function (a) { return w.msCrypto.getRandomValues(a); }; }
  }

  /* ---------- structuredClone (Chrome 98+) ------------------------ */
  if (!w.structuredClone) {
    w.structuredClone = function (v) {
      if (v === undefined) { return v; }
      if (v === null || typeof v !== 'object') { return v; }
      try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
    };
  }

  /* ---------- Observers ------------------------------------------- */
  if (!w.ResizeObserver) {
    var RO = function (cb) { this._cb = cb || function () {}; this._els = []; };
    RO.prototype.observe = function (el) { this._els.push(el); };
    RO.prototype.unobserve = function (el) { var i = this._els.indexOf(el); if (i > -1) { this._els.splice(i, 1); } };
    RO.prototype.disconnect = function () { this._els = []; };
    w.ResizeObserver = RO;
  }
  if (!w.IntersectionObserver) {
    var IO = function (cb, opts) { this._cb = cb || function () {}; this._opts = opts || {}; this._els = []; };
    IO.prototype.observe = function (el) {
      var self = this;
      this._els.push(el);
      setTimeout(function () {
        var r = el.getBoundingClientRect ? el.getBoundingClientRect() : { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 };
        self._cb([{ target: el, isIntersecting: true, intersectionRatio: 1, boundingClientRect: r, intersectionRect: r, rootBounds: r, time: Date.now() }], self);
      }, 0);
    };
    IO.prototype.unobserve = function (el) { var i = this._els.indexOf(el); if (i > -1) { this._els.splice(i, 1); } };
    IO.prototype.disconnect = function () { this._els = []; };
    IO.prototype.takeRecords = function () { return []; };
    w.IntersectionObserver = IO;
  }
  if (!w.MutationObserver && w.WebKitMutationObserver) { w.MutationObserver = w.WebKitMutationObserver; }

  /* ---------- CSS -------------------------------------------------- */
  if (typeof w.CSS === 'undefined') { w.CSS = {}; }
  if (!w.CSS.supports) {
    w.CSS.supports = function (a, b) {
      try {
        var prop, val;
        if (b === undefined) { var parts = String(a).split(':'); prop = parts[0]; val = parts.slice(1).join(':'); }
        else { prop = String(a); val = String(b); }
        prop = (prop || '').replace(/^\s+|\s+$/g, '');
        var e = d.createElement('div');
        if (e.style[prop] === undefined) { return false; }
        e.style[prop] = val;
        return e.style[prop] !== '' && e.style[prop] !== undefined;
      } catch (err) { return false; }
    };
  }
  if (!w.CSS.escape) {
    w.CSS.escape = function (s) { return String(s).replace(/([^\w-])/g, '\\$1'); };
  }

  /* ---------- Element / DOM --------------------------------------- */
  if (w.Element) {
    if (w.Element.prototype.closest && !w.Element.prototype.matches) {
      w.Element.prototype.matches = w.Element.prototype.msMatchesSelector || w.Element.prototype.webkitMatchesSelector;
    }
    if (!w.Element.prototype.closest) {
      w.Element.prototype.closest = function (sel) {
        var e = this;
        while (e && e.nodeType === 1) {
          var fn = e.matches || e.msMatchesSelector || e.webkitMatchesSelector;
          if (fn && fn.call(e, sel)) { return e; }
          e = e.parentElement;
        }
        return null;
      };
    }
    if (!w.Element.prototype.remove) {
      w.Element.prototype.remove = function () { if (this.parentNode) { this.parentNode.removeChild(this); } };
    }
    if (!w.Element.prototype.append) {
      w.Element.prototype.append = function () {
        for (var i = 0; i < arguments.length; i++) {
          var n = arguments[i];
          this.appendChild(typeof n === 'string' ? d.createTextNode(n) : n);
        }
      };
    }
    if (!w.Element.prototype.prepend) {
      w.Element.prototype.prepend = function () {
        for (var i = arguments.length - 1; i >= 0; i--) {
          var n = arguments[i];
          this.insertBefore(typeof n === 'string' ? d.createTextNode(n) : n, this.firstChild);
        }
      };
    }
  }
  if (w.NodeList && !w.NodeList.prototype.forEach) {
    w.NodeList.prototype.forEach = Array.prototype.forEach;
  }
  if (w.HTMLCollection && !w.HTMLCollection.prototype.forEach) {
    w.HTMLCollection.prototype.forEach = Array.prototype.forEach;
  }
  if (w.DOMTokenList && !w.DOMTokenList.prototype.forEach) {
    w.DOMTokenList.prototype.forEach = Array.prototype.forEach;
  }
  if (w.HTMLCanvasElement && !w.HTMLCanvasElement.prototype.toBlob) {
    w.HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
      try {
        var durl = this.toDataURL(type || 'image/png', q);
        var b64 = durl.split(',')[1];
        var bin = w.atob(b64);
        var u8 = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) { u8[i] = bin.charCodeAt(i); }
        cb(new Blob([u8], { type: type || 'image/png' }));
      } catch (e) { cb(null); }
    };
  }

  /* ---------- encoders ------------------------------------------- */
  if (!w.TextEncoder) {
    w.TextEncoder = function () {};
    w.TextEncoder.prototype.encode = function (s) {
      var b = w.unescape(w.encodeURIComponent(s));
      var u = new Uint8Array(b.length);
      for (var i = 0; i < b.length; i++) { u[i] = b.charCodeAt(i); }
      return u;
    };
  }
  if (!w.TextDecoder) {
    w.TextDecoder = function () {};
    w.TextDecoder.prototype.decode = function (b) {
      var s = ''; b = b || [];
      for (var i = 0; i < b.length; i++) { s += String.fromCharCode(b[i]); }
      try { return w.decodeURIComponent(w.escape(s)); } catch (e) { return s; }
    };
  }
  if (!w.btoa) { w.btoa = function (s) { return Buffer.from(s, 'binary').toString('base64'); }; }

  /* ---------- Intl (Chrome 24+ has it; guards for exotic ROMs) ---- */
  if (!w.Intl) { w.Intl = {}; }
  if (!w.Intl.NumberFormat) {
    w.Intl.NumberFormat = function () {
      return { format: function (n) { return String(n); }, resolvedOptions: function () { return {}; } };
    };
  }
  if (!w.Intl.DateTimeFormat) {
    w.Intl.DateTimeFormat = function () {
      return { format: function (x) { return String(x); }, resolvedOptions: function () { return {}; } };
    };
  }

  /* ---------- misc guards ---------------------------------------- */
  if (!w.URL) { w.URL = function () {}; }
  if (w.URL && !w.URL.createObjectURL && w.webkitURL) { w.URL.createObjectURL = w.webkitURL.createObjectURL; }
  if (w.performance && !w.performance.now) {
    var _t0 = Date.now();
    w.performance.now = function () { return Date.now() - _t0; };
  }
  if (!w.matchMedia) {
    w.matchMedia = function (q) {
      return { matches: false, media: q, addListener: function () {}, removeListener: function () {}, addEventListener: function () {}, removeEventListener: function () {} };
    };
  }
  /* ---------- scrollTo / scrollBy with options object (Chrome 61+) ----
     Chrome <61 throws: "Failed to execute 'scrollTo' on 'Window':
     No function was found that matched the signature provided."
     react-router / ScrollRestoration and several libs call the object form. */
  (function () {
    function fix(name) {
      var orig = w[name];
      if (typeof orig !== 'function') { return; }
      w[name] = function (a, b) {
        if (a !== null && typeof a === 'object') {
          var top = typeof a.top === 'number' ? a.top : (w.pageYOffset || 0);
          var left = typeof a.left === 'number' ? a.left : (w.pageXOffset || 0);
          return orig.call(w, left, top);
        }
        if (arguments.length >= 2) { return orig.call(w, a, b); }
        return orig.call(w, a, 0);
      };
    }
    fix('scrollTo');
    fix('scrollBy');
    function fixEl(proto, name) {
      if (!proto) { return; }
      var orig = proto[name];
      if (typeof orig !== 'function') { return; }
      proto[name] = function (a, b) {
        if (a !== null && typeof a === 'object') {
          var top = typeof a.top === 'number' ? a.top : this.scrollTop;
          var left = typeof a.left === 'number' ? a.left : this.scrollLeft;
          return orig.call(this, left, top);
        }
        if (arguments.length >= 2) { return orig.call(this, a, b); }
        return orig.call(this, a, 0);
      };
    }
    fixEl(w.Element && w.Element.prototype, 'scrollTo');
    fixEl(w.Element && w.Element.prototype, 'scrollBy');
    fixEl(w.Element && w.Element.prototype, 'scrollIntoView');
  })();
  if (!w.scrollTo) { w.scrollTo = function () {}; }
  if (!w.Element.prototype.scrollIntoView) { w.Element.prototype.scrollIntoView = function () {}; }

  w.__PS_COMPAT_PRELUDE__ = true;
})(typeof window !== 'undefined' ? window : this);

/* ===== 以下两段来自 oldwebview-shim.js：RegExp Unicode 属性转义 + 少量全局对象 ===== */
(function (w) {
  'use strict';
  if (!w) { return; }
  var NativeRegExp = w.RegExp;
  var escapeOK;
  try { new NativeRegExp('\\p{L}', 'u'); escapeOK = true; } catch (e) { escapeOK = false; }
  if (!escapeOK) {
    var PROP = /\\[pP]\{[^}]*\}/g;
    var rewrite = function (pattern) {
      if (typeof pattern !== 'string') { return pattern; }
      if (pattern.indexOf('\\p{') < 0 && pattern.indexOf('\\P{') < 0) { return pattern; }
      return pattern.replace(PROP, function (m) { return m.charAt(1) === 'P' ? '\\W' : '\\w'; });
    };
    var PatchedRegExp = function (pattern, flags) {
      var p = rewrite(pattern);
      var f = flags;
      if (typeof f === 'string' && f.indexOf('u') >= 0) {
        // The rewritten pattern never needs 'u'; drop it so the engine
        // cannot reject a now-legal pattern over some other 'u' rule.
        try { new NativeRegExp(p, f); } catch (e2) { f = f.replace(/u/g, ''); }
      }
      return new NativeRegExp(p, f);
    };
    PatchedRegExp.prototype = NativeRegExp.prototype;
    // Preserve the statics that legacy code occasionally reads.
    PatchedRegExp.$1 = NativeRegExp.$1;
    PatchedRegExp.$2 = NativeRegExp.$2;
    PatchedRegExp.$3 = NativeRegExp.$3;
    PatchedRegExp.input = NativeRegExp.input;
    try { w.RegExp = PatchedRegExp; } catch (e3) { /* locked down: ignore */ }
  }

  /* ---------------- 4. Other top-level-evaluated gaps (Chrome < 61) --- */
  // globalThis (Chrome 71+). Some UMD wrappers branch on it at load time.
  if (typeof w.globalThis === 'undefined') {
    try { w.globalThis = w; } catch (e4) {}
  }
  // Symbol.asyncIterator (Chrome 63+) — generators/async iterators use it.
  if (w.Symbol && !w.Symbol.asyncIterator) {
    try { w.Symbol.asyncIterator = w.Symbol('Symbol.asyncIterator'); } catch (e5) {}
  }
  w.__PS_OLDWEBVIEW_SHIM__ = true;
})(typeof window !== 'undefined' ? window : this);
