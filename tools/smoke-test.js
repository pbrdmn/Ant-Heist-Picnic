'use strict';
/* Headless smoke test: loads game.js in a VM with DOM/canvas stubs and runs
   gameplay-logic assertions via tools/test-driver.js.
   Run: node tools/smoke-test.js */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ---------- DOM / canvas stubs ---------- */

function makeCtx() {
  return new Proxy({}, {
    get(t, p) {
      if (p === 'createPattern') return () => ({ pattern: true });
      if (typeof p === 'string' && !(p in t)) t[p] = () => {};
      return t[p];
    },
    set(t, p, v) { t[p] = v; return true; },
  });
}

function makeEl(tag) {
  return {
    tagName: (tag || 'div').toUpperCase(),
    children: [],
    style: {},
    className: '',
    disabled: false,
    title: '',
    _text: '',
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); },
    set innerHTML(v) { this.children = []; },
    get innerHTML() { return ''; },
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, f) { if (f === undefined) f = !this._s.has(c); if (f) this._s.add(c); else this._s.delete(c); return f; },
      contains(c) { return this._s.has(c); },
    },
    appendChild(ch) { this.children.push(ch); return ch; },
    addEventListener() {},
    querySelector(sel) {
      if (sel === '.count') return this.children.find((c) => c.className === 'count') || makeEl('span');
      return makeEl('div');
    },
  };
}

function makeCanvasStub() {
  return {
    width: 0,
    height: 0,
    style: {},
    getContext() { return makeCtx(); },
    addEventListener() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 1040, height: 1040 }; },
  };
}

const elCache = {};
const documentStub = {
  querySelector(sel) {
    if (!elCache[sel]) elCache[sel] = sel === '#board' ? makeCanvasStub() : makeEl('div');
    return elCache[sel];
  },
  createElement(tag) { return tag === 'canvas' ? makeCanvasStub() : makeEl(tag); },
  addEventListener() {},
  removeEventListener() {},
};

const raf = { cb: null };
const localStorageStub = {
  _d: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; },
};

const sandbox = {
  console,
  Math,
  JSON,
  Date,
  process,
  setTimeout,
  clearTimeout,
  document: documentStub,
  window: { addEventListener() {}, AudioContext: undefined, webkitAudioContext: undefined },
  localStorage: localStorageStub,
  navigator: {},
  confirm: () => false,
  requestAnimationFrame(cb) { raf.cb = cb; return 1; },
  __raf: raf,
};

vm.createContext(sandbox);

const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
const driver = fs.readFileSync(path.join(__dirname, 'test-driver.js'), 'utf8');

try {
  vm.runInContext(src + '\n;' + driver, sandbox, { filename: 'game+test.js', timeout: 60000 });
} catch (err) {
  console.error('TEST HARNESS ERROR:', err);
  process.exitCode = 1;
}