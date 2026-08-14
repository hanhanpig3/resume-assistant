/* =========================================================
 * core.js —— 基础工具层
 * 提供：DOM 选择器、事件、Toast、Modal、剪贴板、防抖、文本工具
 * 全局命名空间：window.JD2CV
 * 无任何外部依赖，classic script（file:// 直接双击可运行）
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV = global.JD2CV || {};

  /* ---------------- DOM ---------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  /**
   * 创建元素
   * @param {string} tag 支持 "div.class#id"
   * @param {object} attrs 属性；key 为 text/html 时特殊处理
   * @param {Array|Node|string} children
   */
  function el(tag, attrs, children) {
    var m = /^([a-zA-Z0-9-]+)?(\.[^#]+)?(#.+)?$/.exec(tag) || [];
    var node = document.createElement(m[1] || 'div');
    if (m[2]) node.className = m[2].slice(1).split('.').join(' ');
    if (m[3]) node.id = m[3].slice(1);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'text') node.textContent = v;
        else if (k === 'html') node.innerHTML = v;
        else if (k === 'class') node.className += (node.className ? ' ' : '') + v;
        else if (k.indexOf('on') === 0 && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v);
      });
    }
    if (children != null) {
      (Array.isArray(children) ? children : [children]).forEach(function (c) {
        if (c == null) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  /** 事件委托 */
  function delegate(root, evt, sel, fn) {
    root.addEventListener(evt, function (e) {
      var t = e.target.closest(sel);
      if (t && root.contains(t)) fn.call(t, e, t);
    });
  }

  /* ---------------- 文本 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  /** 多行文本 → 数组（去空行、去项目符号；不误删行首纯数字） */
  function lines(text) {
    return String(text || '').split(/\r?\n/).map(function (s) {
      var t = String(s).trim();
      t = t.replace(/^\s*[-•·*]+\s*/, '')                                  // " - " / "• "
        .replace(/^\s*\d+\s*[\.、)．:：]\s*/, '')                            // "1. " / "1、"
        .replace(/^\s*[一二三四五六七八九十]+\s*[、.．)）:：]\s*/, '');        // "一、" / "①"
      return t.trim();
    }).filter(Boolean);
  }
  function nonEmpty(v) { return v != null && String(v).trim() !== ''; }
  function joinBy(arr, sep) { return (arr || []).filter(nonEmpty).join(sep || ' · '); }
  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

  function debounce(fn, wait) {
    var t;
    function d() {
      var ctx = this, args = arguments;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(ctx, args); }, wait || 300);
    }
    d.cancel = function () { clearTimeout(t); };
    return d;
  }

  /* ---------------- Toast ---------------- */
  function toast(msg, type, ms) {
    var host = $('#toastHost'); if (!host) return;
    var n = el('div.toast' + (type ? '.' + type : ''), { text: msg });
    host.appendChild(n);
    setTimeout(function () {
      n.style.transition = 'opacity .25s, transform .25s';
      n.style.opacity = '0'; n.style.transform = 'translateY(-8px)';
      setTimeout(function () { n.remove(); }, 260);
    }, ms || 2400);
  }

  /* ---------------- Modal ---------------- */
  /**
   * 通用弹窗
   * @param {object} opt {title, body(Node|string html), buttons:[{text,type,onClick(close)}], width}
   * @returns {function} close
   */
  function modal(opt) {
    opt = opt || {};
    var host = $('#modalHost');
    var mask = el('div.mask');
    var box = el('div.modal');
    if (opt.width) box.style.width = opt.width;

    var head = el('div.modal-head', null, [
      el('h3', { text: opt.title || '提示' }),
      el('button.btn.btn-ghost', { text: '✕', onclick: close })
    ]);
    var body = el('div.modal-body');
    if (typeof opt.body === 'string') body.innerHTML = opt.body;
    else if (opt.body) body.appendChild(opt.body);

    var foot = el('div.modal-foot');
    (opt.buttons || [{ text: '知道了' }]).forEach(function (b) {
      foot.appendChild(el('button.btn' + (b.type === 'primary' ? '.btn-primary' : b.type === 'ghost' ? '.btn-ghost' : ''), {
        text: b.text,
        onclick: function () { if (b.onClick) b.onClick(close, box); else close(); }
      }));
    });

    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    mask.appendChild(box); host.appendChild(mask);
    mask.addEventListener('mousedown', function (e) { if (e.target === mask && opt.maskClose !== false) close(); });
    document.addEventListener('keydown', onKey);
    var input = box.querySelector('input,textarea');
    if (input) setTimeout(function () { input.focus(); input.select && input.select(); }, 30);

    function onKey(e) { if (e.key === 'Escape') close(); }
    function close() { document.removeEventListener('keydown', onKey); mask.remove(); }
    return close;
  }

  /** 输入型弹窗 */
  function prompt(title, defVal, onOk, placeholder) {
    var input = el('input', { value: defVal || '', placeholder: placeholder || '' });
    var wrap = el('div.field', null, [input]);
    var close = modal({
      title: title,
      body: wrap,
      buttons: [
        { text: '取消', type: 'ghost' },
        { text: '确定', type: 'primary', onClick: function (c) { onOk(input.value.trim()); c(); } }
      ]
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { onOk(input.value.trim()); close(); }
    });
  }

  function confirm(title, message, onOk) {
    modal({
      title: title,
      body: '<p style="font-size:13.5px;line-height:1.8">' + esc(message) + '</p>',
      buttons: [
        { text: '取消', type: 'ghost' },
        { text: '确定', type: 'primary', onClick: function (c) { onOk(); c(); } }
      ]
    });
  }

  /* ---------------- 剪贴板 ---------------- */
  function copy(text) {
    if (navigator.clipboard && global.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; });
    }
    return new Promise(function (res) {
      var ta = el('textarea', { value: text });
      ta.style.cssText = 'position:fixed;top:-9999px';
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove(); res(ok);
    });
  }
  function readClipboard() {
    if (navigator.clipboard && navigator.clipboard.readText && global.isSecureContext) {
      return navigator.clipboard.readText();
    }
    return Promise.reject(new Error('当前环境不支持读取剪贴板，请手动粘贴'));
  }

  /** 触发文件下载 */
  function download(filename, content, mime) {
    var blob = new Blob([content], { type: (mime || 'text/plain') + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = el('a', { href: url, download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  /* ---------------- 带超时的 fetch ---------------- */
  function fetchWithTimeout(url, opt, ms) {
    opt = opt || {};
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ctrl) opt.signal = ctrl.signal;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms || 20000);
    return fetch(url, opt).then(function (r) { clearTimeout(timer); return r; },
      function (e) { clearTimeout(timer); throw e; });
  }

  App.dom = { $: $, $$: $$, el: el, delegate: delegate };
  App.util = {
    esc: esc, lines: lines, nonEmpty: nonEmpty, joinBy: joinBy, uid: uid, clamp: clamp,
    debounce: debounce, copy: copy, readClipboard: readClipboard, download: download,
    fetchWithTimeout: fetchWithTimeout
  };
  App.ui = { toast: toast, modal: modal, prompt: prompt, confirm: confirm };

})(window);
