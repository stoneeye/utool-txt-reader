/**
 * TXT 阅读器 (uTools 插件) — 前端主逻辑
 * 负责：书架 / 阅读器 / 书源管理 / 在线搜索 / 设置 等界面与交互。
 */
(function () {
  'use strict';

  const S = window.services;
  const E = window.TxtReaderEngine;

  const $ = (id) => document.getElementById(id);

  const FONTS = {
    default: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    serif: '"Songti SC", SimSun, "Times New Roman", serif',
    hei: '"PingFang SC", "Microsoft YaHei", "Heiti SC", sans-serif',
    kai: 'KaiTi, "STKaiti", "Kaiti SC", serif'
  };

  // 护眼配色（背景色）
  const THEMES = {
    white: { label: '纯白', bg: '#ffffff', color: '#333333' },
    sepia: { label: '羊皮纸', bg: '#f5f0e6', color: '#4a3f2f' },
    rice: { label: '米黄', bg: '#faf3e0', color: '#4a4030' },
    bean: { label: '豆沙绿', bg: '#c7edcc', color: '#2f3b2f' },
    green: { label: '浅绿', bg: '#d8e8d8', color: '#2f3a2f' },
    mint: { label: '青瓷', bg: '#d5ede3', color: '#234039' },
    blue: { label: '浅蓝', bg: '#e8f1fb', color: '#2b3a4a' },
    gray: { label: '浅灰', bg: '#e9e9e9', color: '#333333' },
    pink: { label: '浅粉', bg: '#fdeef1', color: '#4a2f33' },
    dark: { label: '夜间', bg: '#1a1a1e', color: '#c9c9cf' }
  };

  const state = {
    books: [],
    sources: [],
    settings: null,
    currentBook: null,
    currentToc: [],
    currentIndex: 0,
    tocActiveIndex: -1,
    searchResults: []
  };

  /* ============================ 基础工具 ============================ */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toast(msg) {
    const c = $('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    c.appendChild(el);
    setTimeout(function () { el.remove(); }, 2400);
  }

  function resolveUrl(base, rel) {
    if (!rel) return '';
    try { return new URL(rel, base).toString(); } catch (e) { return rel; }
  }

  function fillTemplate(tpl, vars) {
    return String(tpl || '').replace(/\{\{\s*([\w]+)\s*\}\}/g, function (m, k) {
      return vars[k] != null ? vars[k] : m;
    });
  }

  function htmlToParagraphs(html) {
    if (!html) return '';
    if (!/<[a-zA-Z][^>]*>/.test(html)) return html;
    let s = String(html);
    s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
    s = s.replace(/<br\s*\/?>/gi, '\n');
    s = s.replace(/<\/(p|div|li|h[1-6]|tr|dd|dt)>/gi, '\n');
    s = s.replace(/<[^>]+>/g, '');
    const ta = document.createElement('textarea');
    ta.innerHTML = s;
    return ta.value;
  }

  /* ============================ 视图切换 ============================ */

  function showView(name) {
    ['shelf', 'reader', 'sources', 'search'].forEach(function (v) {
      $('view-' + v).classList.toggle('hidden', v !== name);
    });
    if (name === 'reader') {
      setExpendHeight(state.settings.winHeight || 560);
    } else if (name === 'shelf') {
      releaseReaderState();
      if (S.clearTextCache) S.clearTextCache();
      setExpendHeight(520);
      renderShelf();
    }
  }

  function setExpendHeight(h) {
    try {
      if (window.utools && typeof window.utools.setExpendHeight === 'function') {
        window.utools.setExpendHeight(h);
      }
    } catch (e) { /* ignore */ }
  }

  /* ============================ 设置 ============================ */

  function loadSettings() {
    state.settings = S.getSettings();
  }

  function applySettings() {
    const s = state.settings;
    const sc = $('reader-scroll');
    const c = $('reader-content');
    const theme = THEMES[s.theme] || THEMES.sepia;
    sc.style.setProperty('--reader-bg', theme.bg);
    sc.style.setProperty('--reader-color', theme.color);
    c.style.setProperty('--reader-font', (s.fontSize || 18) + 'px');
    c.style.setProperty('--reader-line-height', s.lineHeight || 1.9);
    c.style.setProperty('--reader-width', (s.width || 720) + 'px');
    c.style.setProperty('--reader-indent', s.textIndent || '2em');
    c.style.fontFamily = FONTS[s.fontFamily] || FONTS.default;
  }

  function saveSettings(patch) {
    Object.assign(state.settings, patch);
    S.saveSettings(patch);
    applySettings();
  }

  function buildSettingsPanel() {
    const s = state.settings;
    const body = $('settings-body');

    let html = '';
    html += rowHtml('窗口高度', '<input type="range" id="set-winheight" min="420" max="1000" step="10" value="' + s.winHeight + '"><span id="set-winheight-val">' + s.winHeight + '</span>');
    html += rowHtml('阅读宽度', '<input type="range" id="set-width" min="480" max="1100" step="20" value="' + s.width + '"><span id="set-width-val">' + s.width + '</span>');
    html += rowHtml('字号', '<input type="range" id="set-font" min="14" max="30" step="1" value="' + s.fontSize + '"><span id="set-font-val">' + s.fontSize + '</span>');
    html += rowHtml('行距', '<input type="range" id="set-line" min="1.4" max="2.8" step="0.1" value="' + s.lineHeight + '"><span id="set-line-val">' + s.lineHeight + '</span>');
    html += '<div class="setting-row"><span class="label">背景色</span><span class="value"><span class="theme-dots">' +
      Object.keys(THEMES).map(function (t) {
        return '<span class="td' + (s.theme === t ? ' active' : '') + '" data-theme="' + t + '" title="' + THEMES[t].label + '" style="background:' + THEMES[t].bg + '"></span>';
      }).join('') + '</span></span></div>';
    html += '<div class="setting-row"><span class="label">字体</span><span class="value"><select id="set-fontfamily">' +
      '<option value="default"' + (s.fontFamily === 'default' ? ' selected' : '') + '>系统默认</option>' +
      '<option value="serif"' + (s.fontFamily === 'serif' ? ' selected' : '') + '>宋体</option>' +
      '<option value="hei"' + (s.fontFamily === 'hei' ? ' selected' : '') + '>黑体</option>' +
      '<option value="kai"' + (s.fontFamily === 'kai' ? ' selected' : '') + '>楷体</option>' +
      '</select></span></div>';
    html += '<div class="setting-row"><span class="label">段落缩进</span><span class="value"><select id="set-indent">' +
      '<option value="2em"' + (s.textIndent === '2em' ? ' selected' : '') + '>两字符</option>' +
      '<option value="0"' + (s.textIndent === '0' ? ' selected' : '') + '>无</option>' +
      '</select></span></div>';
    body.innerHTML = html;

    bindRange('set-winheight', 'set-winheight-val', function (v) { saveSettings({ winHeight: v }); setExpendHeight(v); });
    bindRange('set-font', 'set-font-val', function (v) { saveSettings({ fontSize: v }); });
    bindRange('set-line', 'set-line-val', function (v) { saveSettings({ lineHeight: v }); });
    bindRange('set-width', 'set-width-val', function (v) { saveSettings({ width: v }); });
    body.querySelectorAll('.td').forEach(function (d) {
      d.addEventListener('click', function () {
        saveSettings({ theme: d.getAttribute('data-theme') });
        buildSettingsPanel();
      });
    });
    $('set-fontfamily').addEventListener('change', function (e) { saveSettings({ fontFamily: e.target.value }); });
    $('set-indent').addEventListener('change', function (e) { saveSettings({ textIndent: e.target.value }); });
  }

  function rowHtml(label, value) {
    return '<div class="setting-row"><span class="label">' + label + '</span><span class="value">' + value + '</span></div>';
  }

  function bindRange(inputId, valId, onChange) {
    const input = $(inputId);
    const val = $(valId);
    input.addEventListener('input', function () {
      val.textContent = input.value;
      onChange(Number(input.value));
    });
  }

  /* ============================ 书架 ============================ */

  function renderShelf() {
    state.books = S.listBooks();
    const grid = $('book-grid');
    grid.innerHTML = '';
    const q = ($('shelf-search').value || '').trim().toLowerCase();
    const list = state.books.filter(function (b) {
      return !q || (b.title || '').toLowerCase().indexOf(q) >= 0 || (b.author || '').toLowerCase().indexOf(q) >= 0;
    });
    $('shelf-empty').classList.toggle('hidden', state.books.length !== 0);
    list.forEach(function (b) { grid.appendChild(bookCard(b)); });
  }

  function bookCard(b) {
    const el = document.createElement('div');
    el.className = 'book-card';
    const pct = b.chapterCount ? Math.round((b.lastChapterIndex + 1) / b.chapterCount * 100) : 0;
    const cover = b.cover
      ? '<img src="' + esc(b.cover) + '" onerror="this.style.display=\'none\'">'
      : '<span>' + esc((b.title || '书').slice(0, 2)) + '</span>';
    el.innerHTML =
      '<div class="book-cover">' + cover +
        '<div class="progress" style="width:' + pct + '%"></div>' +
        '<button class="del" title="删除">✕</button>' +
      '</div>' +
      '<div class="book-info">' +
        '<div class="title">' + esc(b.title) + '</div>' +
        '<div class="author">' + esc(b.author || '佚名') + '</div>' +
        '<div class="meta"><span class="tag">' + (b.type === 'local' ? '本地' : '在线') + '</span><span>' + pct + '%</span></div>' +
      '</div>';
    el.querySelector('.del').addEventListener('click', function (e) {
      e.stopPropagation();
      if (confirm('删除《' + b.title + '》？')) {
        S.removeBook(b._id);
        if (state.currentBook && state.currentBook._id === b._id) state.currentBook = null;
        renderShelf();
        toast('已删除');
      }
    });
    el.addEventListener('click', function () {
      openReader(S.getBook(b._id));
    });
    return el;
  }

  function importTxtPaths(paths) {
    if (!paths || !paths.length) return [];
    let ok = 0;
    const books = [];
    paths.forEach(function (p) {
      const r = S.importLocalBook(p);
      if (r.ok && r.book) {
        ok++;
        books.push(r.book);
      } else {
        toast('导入失败: ' + (r.error || p));
      }
    });
    renderShelf();
    if (ok) toast('已加载 ' + ok + ' 本书');
    return books;
  }

  /* ============================ 阅读器 ============================ */

  function openReader(book, index, restoreRatio) {
    if (!book) return;
    state.currentBook = book;
    if (book.type === 'local') {
      const r = S.getLocalToc(book._id);
      state.currentToc = r.ok ? r.toc : [];
    } else {
      const r = S.getOnlineToc(book._id);
      state.currentToc = r.ok ? r.toc : [];
    }
    state.currentIndex = (index != null) ? index : (book.lastChapterIndex || 0);
    setReaderBottomVisible(false);
    showView('reader');
    applySettings();
    renderChapter(state.currentIndex, restoreRatio != null ? restoreRatio : (book.lastScrollRatio || 0));
    renderToc();
    maybeShowReaderGuide();
  }

  // 让阅读区获得焦点，保证方向键 / PageDown 等键盘滚动持续可用
  function focusReader() {
    try { $('reader-scroll').focus({ preventScroll: true }); } catch (e) {}
  }

  // 底部控制栏默认隐藏，点击阅读区中部才显示
  function setReaderBottomVisible(show) {
    $('reader-bottom').classList.toggle('hidden', !show);
  }

  // 离开阅读器时释放目录/正文 DOM 与状态，避免大书长期占用内存
  function releaseReaderState() {
    if (!state.currentBook) return;
    state.currentBook = null;
    state.currentToc = [];
    state.currentIndex = 0;
    state.tocActiveIndex = -1;
    $('reader-content').innerHTML = '';
    $('toc-body').innerHTML = '';
  }

  // 首次进入书籍时显示一次遮罩引导，之后不再出现
  function maybeShowReaderGuide() {
    if (!state.settings.readerGuideShown) {
      $('reader-guide').classList.remove('hidden');
      const btn = $('btn-guide-ok');
      if (btn) btn.focus();
    }
  }

  function dismissReaderGuide() {
    $('reader-guide').classList.add('hidden');
    if (!state.settings.readerGuideShown) {
      saveSettings({ readerGuideShown: true });
    }
    focusReader();
  }

  function renderChapterText(title, text) {
    const paras = String(text || '').split(/\n+/)
      .map(function (p) { return p.replace(/^[\s　]+/, '').trim(); })
      .filter(function (p) { return p.length > 0; });
    let html = '';
    if (title) html += '<div class="chapter-title">' + esc(title) + '</div>';
    html += paras.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
    $('reader-content').innerHTML = html || '<p style="color:#999;text-indent:0">（本章内容为空）</p>';
    focusReader();
  }

  function applyScroll(ratio) {
    const sc = $('reader-scroll');
    requestAnimationFrame(function () {
      const max = sc.scrollHeight - sc.clientHeight;
      sc.scrollTop = max > 0 ? ratio * max : 0;
    });
  }

  async function renderChapter(index, restoreRatio) {
    const book = state.currentBook;
    if (!book) return;
    state.currentIndex = index;
    const tocLen = state.currentToc.length;
    $('reader-progress').textContent = tocLen ? Math.round((index + 1) / tocLen * 100) + '%' : '—';
    $('btn-prev').disabled = index <= 0;
    $('btn-next').disabled = index >= tocLen - 1;
    $('reader-slider').value = 0;

    if (book.type === 'local') {
      const r = S.getLocalChapter(book._id, index);
      if (!r.ok) { renderChapterText('', r.error || '加载失败'); return; }
      $('reader-chapter').textContent = r.title || book.title;
      renderChapterText(r.title, r.text);
      applyScroll(restoreRatio || 0);
      highlightToc();
      return;
    }

    // 在线书
    const ch = state.currentToc[index];
    const title = ch ? ch.title : '';
    $('reader-chapter').textContent = title || book.title;
    $('reader-content').innerHTML = '<div class="loading"><div class="spinner"></div>正在加载章节…</div>';

    const cached = S.getCachedChapter(book._id, index);
    let text;
    if (cached.ok) {
      text = cached.text;
    } else {
      const source = findSource(book.sourceId);
      if (!source) { renderChapterText('', '书源已删除，无法加载本章'); return; }
      if (!ch || !ch.url) { renderChapterText('', '章节地址缺失'); return; }
      try {
        text = await fetchChapterContent(source, ch.url);
      } catch (e) {
        renderChapterText('', '加载失败: ' + e.message);
        return;
      }
      if (text) S.cacheChapter(book._id, index, text);
    }
    if (state.currentBook !== book || state.currentIndex !== index) return;
    renderChapterText(title, text);
    applyScroll(restoreRatio || 0);
    highlightToc();
  }

  async function fetchChapterContent(source, chapterUrl) {
    let url = chapterUrl;
    let html = '';
    let guard = 0;
    const rc = source.ruleContent || {};
    while (url && guard < 10) {
      guard++;
      const r = await S.fetchUrl(url, source.header, source.charset);
      if (!r.ok) throw new Error(r.error || '请求失败');
      const doc = E.parseHtml(r.text);
      const part = E.selectHtml(doc, rc.content);
      html += part ? '\n' + part : '';
      const nextRel = rc.nextContentUrl ? E.selectText(doc, rc.nextContentUrl).trim() : '';
      if (!nextRel) break;
      const nextUrl = resolveUrl(r.finalUrl, nextRel);
      if (nextUrl === url) break;
      url = nextUrl;
    }
    return htmlToParagraphs(html);
  }

  function highlightToc() {
    const items = $('toc-body').querySelectorAll('.toc-item');
    const prev = state.tocActiveIndex;
    if (typeof prev === 'number' && prev >= 0 && items[prev]) items[prev].classList.remove('active');
    if (items[state.currentIndex]) items[state.currentIndex].classList.add('active');
    state.tocActiveIndex = state.currentIndex;
  }

  // 打开目录时滚动到当前章节（居中），而不是从头展示
  function scrollTocToActive() {
    const body = $('toc-body');
    const active = body.querySelector('.toc-item.active');
    if (!active) return;
    const bodyRect = body.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const absTop = body.scrollTop + (activeRect.top - bodyRect.top);
    const target = absTop - (body.clientHeight - activeRect.height) / 2;
    const max = body.scrollHeight - body.clientHeight;
    body.scrollTop = Math.min(Math.max(0, target), Math.max(0, max));
  }

  function renderToc() {
    const body = $('toc-body');
    body.innerHTML = '';
    state.currentToc.forEach(function (ch, i) {
      const btn = document.createElement('button');
      btn.className = 'toc-item' + (i === state.currentIndex ? ' active' : '');
      btn.textContent = typeof ch === 'string' ? ch : ch.title;
      btn.addEventListener('click', function () {
        closeToc();
        renderChapter(i, 0);
        scheduleSave(600);
      });
      body.appendChild(btn);
    });
    if (!state.currentToc.length) body.innerHTML = '<div class="empty"><p>暂无目录</p></div>';
    state.tocActiveIndex = state.currentIndex;
  }

  function gotoChapter(index) {
    const len = state.currentToc.length;
    if (index < 0 || index >= len) {
      toast(index < 0 ? '已经是第一章' : '已经是最后一章');
      return;
    }
    renderChapter(index, 0);
    scheduleSave(600);
  }

  /* ============================ 进度保存 ============================ */

  let saveTimer = null;

  function computeProgress() {
    const sc = $('reader-scroll');
    const max = sc.scrollHeight - sc.clientHeight;
    return {
      chapterIndex: state.currentIndex,
      ratio: max > 0 ? sc.scrollTop / max : 0
    };
  }

  // 防抖保存：滚动 / 翻章频繁时合并为一次写入，避免同步数据库写入堆积
  function scheduleSave(delay) {
    if (saveTimer) return; // 已有待执行保存，合并即可，避免滚动时反复创建定时器
    saveTimer = setTimeout(function () {
      saveTimer = null;
      saveProgressNow();
    }, typeof delay === 'number' ? delay : 1200);
  }

  function saveProgressNow() {
    if (!state.currentBook) return;
    const p = computeProgress();
    const book = state.currentBook;
    const changed = book.lastChapterIndex !== p.chapterIndex ||
      Math.abs((book.lastScrollRatio || 0) - p.ratio) > 0.001;
    book.lastChapterIndex = p.chapterIndex;
    book.lastScrollRatio = p.ratio;
    // 进度没变就不写数据库，减少同步写与版本膨胀
    if (changed) S.updateBookProgress(book._id, p.chapterIndex, p.ratio);
  }

  function flushProgress() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saveProgressNow();
  }

  /* ============================ 书源管理 ============================ */

  function renderSources() {
    state.sources = S.listSources();
    const list = $('src-list');
    list.innerHTML = '';
    $('src-empty').classList.toggle('hidden', state.sources.length !== 0);
    state.sources.forEach(function (s) {
      const card = document.createElement('div');
      card.className = 'src-card';
      const name = s.bookSourceName || s.name || '未命名书源';
      const url = s.bookSourceUrl || s.url || '';
      const hasSearch = !!(s.ruleSearch && s.ruleSearch.url);
      card.innerHTML =
        '<div style="flex:1;min-width:0">' +
          '<div class="src-name">' + esc(name) + '</div>' +
          '<div class="src-url">' + esc(url) + (hasSearch ? '' : ' <span style="color:#ef4444">(缺少搜索规则)</span>') + '</div>' +
        '</div>' +
        '<button class="btn sm" data-act="test">测试</button>' +
        '<label class="switch"><input type="checkbox" data-act="toggle"' + (s.enabled !== false ? ' checked' : '') + '><span class="slider"></span></label>' +
        '<button class="btn sm danger" data-act="del">删除</button>';
      card.querySelector('[data-act="toggle"]').addEventListener('change', function (e) {
        s.enabled = e.target.checked;
        S.saveSource(s);
      });
      card.querySelector('[data-act="test"]').addEventListener('click', function () {
        testSource(s);
      });
      card.querySelector('[data-act="del"]').addEventListener('click', function () {
        if (confirm('删除书源「' + name + '」？')) {
          S.removeSource(s._id);
          renderSources();
          toast('已删除');
        }
      });
      list.appendChild(card);
    });
  }

  async function testSource(source) {
    toast('测试中…');
    try {
      const url = buildSearchUrl(source, '测试', 1);
      if (!url) { toast('缺少搜索地址'); return; }
      const r = await S.fetchUrl(url, source.header, source.charset);
      if (!r.ok) { toast('请求失败: ' + (r.error || '')); return; }
      const items = parseSearchResults(source, r.text, r.finalUrl);
      toast('测试成功，解析到 ' + items.length + ' 条结果');
    } catch (e) {
      toast('测试失败: ' + e.message);
    }
  }

  function addSourceFromText(text) {
    let obj;
    try {
      obj = JSON.parse(text);
    } catch (e) {
      toast('JSON 解析失败: ' + e.message);
      return;
    }
    if (!obj || typeof obj !== 'object') { toast('无效的书源数据'); return; }
    // 兼容简化格式 {search:{...}, toc:{...}} → legado 字段
    normalizeSource(obj);
    const r = S.saveSource(obj);
    if (r.ok) {
      toast('书源已保存');
      closeSourceDrawer();
      renderSources();
    } else {
      toast('保存失败: ' + (r.error || ''));
    }
  }

  function normalizeSource(s) {
    if (!s.bookSourceName && s.name) s.bookSourceName = s.name;
    if (!s.bookSourceUrl && s.url) s.bookSourceUrl = s.url;
    if (!s.ruleSearch && s.search) {
      s.ruleSearch = {
        url: s.search.url,
        bookList: s.search.list,
        name: s.search.name,
        author: s.search.author,
        bookUrl: s.search.link || s.search.bookUrl,
        coverUrl: s.search.cover,
        intro: s.search.intro
      };
    }
    if (!s.ruleBookInfo && s.detail) {
      s.ruleBookInfo = {
        name: s.detail.name,
        author: s.detail.author,
        coverUrl: s.detail.cover,
        intro: s.detail.intro
      };
    }
    if (!s.ruleToc && s.toc) {
      s.ruleToc = {
        url: s.toc.url,
        chapterList: s.toc.list,
        chapterName: s.toc.name,
        chapterUrl: s.toc.link || s.toc.url
      };
    }
    if (!s.ruleContent && s.content) {
      s.ruleContent = { content: s.content.content, nextContentUrl: s.content.next };
    }
  }

  /* ============================ 在线搜索 ============================ */

  function findSource(id) {
    return state.sources.find(function (s) { return s._id === id; });
  }

  function buildSearchUrl(source, keyword, page) {
    const rs = source.ruleSearch || {};
    const tpl = rs.url;
    if (!tpl) return '';
    const vars = { key: encodeURIComponent(keyword), page: page || 1, searchKey: encodeURIComponent(keyword) };
    const url = fillTemplate(tpl, vars);
    return resolveUrl(source.bookSourceUrl || source.url, url);
  }

  function buildTocUrl(source, bookUrl) {
    const rt = source.ruleToc || {};
    const tpl = rt.url;
    const vars = { bookUrl: bookUrl };
    const url = tpl ? fillTemplate(tpl, vars) : '';
    return url ? resolveUrl(source.bookSourceUrl || source.url, url) : bookUrl;
  }

  function parseSearchResults(source, html, finalUrl) {
    const doc = E.parseHtml(html);
    const rs = source.ruleSearch || {};
    const list = E.selectList(doc, rs.bookList);
    return list.map(function (el) {
      const name = E.selectText(el, rs.name).trim();
      if (!name) return null;
      const bookUrl = resolveUrl(finalUrl, E.selectText(el, rs.bookUrl).trim());
      const coverUrl = resolveUrl(finalUrl, E.selectText(el, rs.coverUrl).trim());
      return {
        name: name,
        author: E.selectText(el, rs.author).trim(),
        bookUrl: bookUrl,
        coverUrl: coverUrl,
        intro: E.selectText(el, rs.intro).trim(),
        lastChapter: E.selectText(el, rs.lastChapter).trim(),
        kind: E.selectText(el, rs.kind).trim(),
        wordCount: E.selectText(el, rs.wordCount).trim()
      };
    }).filter(Boolean);
  }

  function parseBookInfo(source, html, finalUrl, fallback) {
    const doc = E.parseHtml(html);
    const rb = source.ruleBookInfo || {};
    const name = E.selectText(doc, rb.name).trim() || fallback.name || '';
    const author = E.selectText(doc, rb.author).trim() || fallback.author || '';
    const cover = resolveUrl(finalUrl, E.selectText(doc, rb.coverUrl).trim()) || fallback.coverUrl || '';
    const intro = E.selectText(doc, rb.intro).trim() || fallback.intro || '';
    return { name: name, author: author, cover: cover, intro: intro };
  }

  function parseToc(source, html, finalUrl) {
    const doc = E.parseHtml(html);
    const rt = source.ruleToc || {};
    const list = E.selectList(doc, rt.chapterList);
    return list.map(function (el) {
      const title = E.selectText(el, rt.chapterName || rt.name).trim();
      if (!title) return null;
      const url = resolveUrl(finalUrl, E.selectText(el, rt.chapterUrl).trim());
      return { title: title, url: url };
    }).filter(Boolean);
  }

  async function fetchFullToc(source, tocUrl) {
    let url = tocUrl;
    let toc = [];
    let guard = 0;
    const rt = source.ruleToc || {};
    while (url && guard < 50) {
      guard++;
      const r = await S.fetchUrl(url, source.header, source.charset);
      if (!r.ok) break;
      const page = parseToc(source, r.text, r.finalUrl);
      toc = toc.concat(page);
      const nextRel = rt.nextTocUrl ? E.selectText(E.parseHtml(r.text), rt.nextTocUrl).trim() : '';
      if (!nextRel) break;
      const nextUrl = resolveUrl(r.finalUrl, nextRel);
      if (nextUrl === url) break;
      url = nextUrl;
    }
    return toc;
  }

  async function doSearch(keyword) {
    keyword = (keyword || $('search-input').value || '').trim();
    if (!keyword) { toast('请输入关键词'); return; }
    const enabled = state.sources.filter(function (s) {
      return s.enabled !== false && s.ruleSearch && s.ruleSearch.url;
    });
    if (!enabled.length) { toast('没有可用书源，请先在「书源管理」中添加并启用'); return; }
    $('search-results').innerHTML = '<div class="loading"><div class="spinner"></div>正在 ' + enabled.length + ' 个书源中搜索…</div>';
    const all = [];
    await Promise.all(enabled.map(async function (source) {
      try {
        const url = buildSearchUrl(source, keyword, 1);
        if (!url) return;
        const r = await S.fetchUrl(url, source.header, source.charset);
        if (!r.ok) return;
        const items = parseSearchResults(source, r.text, r.finalUrl);
        items.forEach(function (it) { it._source = source; });
        all.push.apply(all, items);
      } catch (e) { /* 单个书源失败忽略 */ }
    }));
    state.searchResults = all;
    renderSearchResults();
  }

  function renderSearchResults() {
    const box = $('search-results');
    const items = state.searchResults;
    $('search-tip').classList.toggle('hidden', items.length > 0);
    if (!items.length) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = '';
    items.forEach(function (it) {
      const el = document.createElement('div');
      el.className = 'search-result';
      const cover = it.coverUrl
        ? '<img src="' + esc(it.coverUrl) + '" onerror="this.style.display=\'none\'">'
        : '<span>' + esc(it.name.slice(0, 2)) + '</span>';
      el.innerHTML =
        '<div class="cover">' + cover + '</div>' +
        '<div class="info"><div class="t">' + esc(it.name) + '</div>' +
        '<div class="a">' + esc(it.author || '未知') + (it.kind ? ' · ' + esc(it.kind) : '') + '</div>' +
        (it.intro ? '<div class="i">' + esc(it.intro) + '</div>' : '') +
        '</div>' +
        '<span class="src-tag">' + esc(it._source.bookSourceName || it._source.name || '') + '</span>';
      el.addEventListener('click', function () { openOnlineBook(it._source, it); });
      box.appendChild(el);
    });
  }

  async function openOnlineBook(source, item) {
    toast('正在获取书籍信息…');
    let info = { name: item.name, author: item.author, cover: item.coverUrl, intro: item.intro };
    try {
      const r = await S.fetchUrl(item.bookUrl, source.header, source.charset);
      if (r.ok) info = Object.assign(info, parseBookInfo(source, r.text, r.finalUrl, info));
    } catch (e) { /* 忽略详情页失败 */ }

    const saved = S.saveOnlineBook({
      title: info.name,
      author: info.author,
      intro: info.intro,
      cover: info.cover,
      sourceId: source._id,
      sourceName: source.bookSourceName || source.name,
      bookUrl: item.bookUrl
    });
    if (!saved.ok) { toast('保存失败: ' + (saved.error || '')); return; }
    const book = saved.book;

    toast('正在获取目录…');
    try {
      const tocUrl = buildTocUrl(source, item.bookUrl);
      const toc = await fetchFullToc(source, tocUrl);
      if (toc.length) {
        S.saveOnlineToc(book._id, toc);
      } else {
        toast('未解析到目录，请检查书源目录规则');
      }
    } catch (e) { toast('目录获取失败'); }

    renderShelf();
    openReader(S.getBook(book._id), 0, 0);
  }

  /* ============================ 抽屉 ============================ */

  function openToc() {
    highlightToc();
    $('drawer-toc').classList.remove('hidden');
    $('drawer-toc-mask').classList.remove('hidden');
    requestAnimationFrame(scrollTocToActive);
  }
  function closeToc() { $('drawer-toc').classList.add('hidden'); $('drawer-toc-mask').classList.add('hidden'); focusReader(); }

  function openSettings() { buildSettingsPanel(); $('drawer-settings').classList.remove('hidden'); $('drawer-settings-mask').classList.remove('hidden'); }
  function closeSettings() { $('drawer-settings').classList.add('hidden'); $('drawer-settings-mask').classList.add('hidden'); focusReader(); }

  function openSourceDrawer() {
    $('src-json-input').value = '';
    $('drawer-src').classList.remove('hidden');
    $('drawer-src-mask').classList.remove('hidden');
  }
  function closeSourceDrawer() { $('drawer-src').classList.add('hidden'); $('drawer-src-mask').classList.add('hidden'); }

  /* ============================ 进入事件 ============================ */

  function handleEnter(action) {
    if (!action) return;
    if (action.type === 'files' && Array.isArray(action.payload)) {
      const paths = action.payload
        .filter(function (f) { return f.isFile && /\.txt$/i.test(f.name); })
        .map(function (f) { return f.path; });
      if (paths.length) {
        const books = importTxtPaths(paths);
        const first = books[0];
        if (first) openReader(S.getBook(first._id), 0, 0);
      }
    } else {
      showView('shelf');
    }
  }

  /* ============================ 事件绑定 ============================ */

  function bindEvents() {
    // 书架
    $('btn-import-txt').addEventListener('click', function () { importTxtPaths(S.openTxtDialog()); });
    $('btn-import-txt-2').addEventListener('click', function () { importTxtPaths(S.openTxtDialog()); });
    $('btn-search-online').addEventListener('click', function () {
      state.sources = S.listSources();
      showView('search');
    });
    $('btn-manage-sources').addEventListener('click', function () {
      renderSources();
      showView('sources');
    });
    $('shelf-search').addEventListener('input', renderShelf);

    // 阅读器
    $('btn-back-shelf').addEventListener('click', function () { flushProgress(); showView('shelf'); });
    $('btn-toc').addEventListener('click', openToc);
    $('btn-toc-close').addEventListener('click', closeToc);
    $('drawer-toc-mask').addEventListener('click', closeToc);
    $('btn-settings').addEventListener('click', openSettings);
    $('btn-settings-close').addEventListener('click', closeSettings);
    $('drawer-settings-mask').addEventListener('click', closeSettings);
    $('btn-prev').addEventListener('click', function () { gotoChapter(state.currentIndex - 1); });
    $('btn-next').addEventListener('click', function () { gotoChapter(state.currentIndex + 1); });
    $('reader-guide').addEventListener('click', function (e) {
      if (e.target === $('reader-guide') || e.target.id === 'btn-guide-ok') dismissReaderGuide();
    });

    const sc = $('reader-scroll');
    sc.addEventListener('scroll', function () {
      const max = sc.scrollHeight - sc.clientHeight;
      const ratio = max > 0 ? sc.scrollTop / max : 0;
      $('reader-slider').value = Math.round(ratio * 100);
      scheduleSave(1200);
    });
    $('reader-slider').addEventListener('input', function () {
      const max = sc.scrollHeight - sc.clientHeight;
      sc.scrollTop = (Number($('reader-slider').value) / 100) * max;
    });
    // 点击阅读区中部切换底部控制栏
    sc.addEventListener('click', function (e) {
      if (e.target.closest('button, a, input, select, textarea')) return;
      setReaderBottomVisible($('reader-bottom').classList.contains('hidden'));
      focusReader();
    });

    // 键盘
    document.addEventListener('keydown', function (e) {
      // 引导遮罩若可见，按任意键先关闭它，避免引导卡住导致按键/点击全部失效
      if (!$('reader-guide').classList.contains('hidden')) {
        dismissReaderGuide();
        return;
      }
      // 长按方向键时不连续翻章，避免瞬间触发大量章节加载
      if (e.repeat) return;
      if (state.currentBook && !$('view-reader').classList.contains('hidden')) {
        if (e.key === 'ArrowLeft') gotoChapter(state.currentIndex - 1);
        else if (e.key === 'ArrowRight') gotoChapter(state.currentIndex + 1);
      }
    });

    // 书源
    $('btn-sources-back').addEventListener('click', function () { showView('shelf'); });
    $('btn-add-source-paste').addEventListener('click', openSourceDrawer);
    $('btn-add-source-file').addEventListener('click', function () {
      const files = S.openJsonDialog();
      if (files && files.length) {
        const r = S.readTextFile(files[0]);
        if (r.ok) addSourceFromText(r.text);
        else toast('读取文件失败: ' + (r.error || ''));
      }
    });
    $('btn-src-cancel').addEventListener('click', closeSourceDrawer);
    $('btn-src-close').addEventListener('click', closeSourceDrawer);
    $('drawer-src-mask').addEventListener('click', closeSourceDrawer);
    $('btn-src-save').addEventListener('click', function () {
      addSourceFromText($('src-json-input').value);
    });

    // 搜索
    $('btn-search-back').addEventListener('click', function () { showView('shelf'); });
    $('btn-do-search').addEventListener('click', function () { doSearch(); });
    $('search-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') doSearch();
    });

    // 退出前保存进度
    window.addEventListener('utools-out', function () {
      flushProgress();
      if (S.clearTextCache) S.clearTextCache();
    });
    window.addEventListener('beforeunload', function () { flushProgress(); });
  }

  /* ============================ 初始化 ============================ */

  function init() {
    loadSettings();
    // 启动即加载书源，避免重启后在线书因内存中书源为空而无法加载
    state.sources = S.listSources();
    applySettings();
    bindEvents();
    renderShelf();

    // 进入事件
    const pending = S.getPendingAction ? S.getPendingAction() : null;
    if (pending) handleEnter(pending);
    window.addEventListener('utools-enter', function (e) { handleEnter(e.detail); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
