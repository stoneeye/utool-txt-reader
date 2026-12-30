/**
 * TXT 阅读器 (uTools 插件) — preload 桥接层
 * 运行于 Node.js 20 环境，负责：文件读取 / 编码识别 / 章节解析 / 本地存储 / 网络抓取 / uTools 数据库
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { URL } = require('node:url');

/* ============================= 通用工具 ============================= */

let dataDirCache = null;
function dataDir() {
  if (!dataDirCache) dataDirCache = utools.getPluginLocalDataPath();
  return dataDirCache;
}

function bookDir(id) {
  return path.join(dataDir(), 'books', id);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function idgen(prefix) {
  return prefix + '/' + Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
}

/** 更新/创建数据库文档，自动带上 _rev */
function dbPut(doc) {
  const existing = utools.db.get(doc._id);
  if (existing && existing._rev) doc._rev = existing._rev;
  return utools.db.put(doc);
}

/* ============================= 阅读进度（本地文件） =============================
 * 阅读进度变化非常频繁，不适合放进同步数据库（会带来大量同步写入与版本膨胀）。
 * 这里改为写入插件本地数据目录的 progress.json，仅在书架/打开时合并进书籍信息。
 */
let progressMap = null;

function progressFilePath() {
  return path.join(dataDir(), 'progress.json');
}

function loadProgressMap() {
  if (progressMap) return progressMap;
  try {
    progressMap = JSON.parse(fs.readFileSync(progressFilePath(), 'utf8')) || {};
  } catch (e) {
    progressMap = {};
  }
  return progressMap;
}

function saveProgressMap() {
  try {
    ensureDir(dataDir());
    fs.writeFileSync(progressFilePath(), JSON.stringify(progressMap || {}), 'utf8');
  } catch (e) { /* 忽略写入失败 */ }
}

function applyProgress(book) {
  if (!book) return book;
  const p = loadProgressMap()[book._id];
  if (p) {
    if (typeof p.chapterIndex === 'number') book.lastChapterIndex = p.chapterIndex;
    if (typeof p.ratio === 'number') book.lastScrollRatio = p.ratio;
    book.progressUpdatedAt = p.updatedAt || 0;
  }
  return book;
}

/* ============================= 编码识别 ============================= */

function decodeBuffer(buf) {
  // UTF-16 LE BOM
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { enc: 'utf-16le', text: buf.toString('utf16le', 2) };
  }
  // UTF-16 BE BOM
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf);
    for (let i = 0; i + 1 < swapped.length; i += 2) {
      const t = swapped[i]; swapped[i] = swapped[i + 1]; swapped[i + 1] = t;
    }
    return { enc: 'utf-16be', text: swapped.toString('utf16le', 2) };
  }
  // UTF-8 BOM
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { enc: 'utf-8', text: buf.toString('utf8', 3) };
  }
  // 严格 UTF-8 解码，失败则回退 GB18030
  try {
    return { enc: 'utf-8', text: new TextDecoder('utf-8', { fatal: true }).decode(buf) };
  } catch (e) {
    return { enc: 'gb18030', text: new TextDecoder('gb18030').decode(buf) };
  }
}

function decodeWithCharset(buf, charset) {
  const c = (charset || '').toLowerCase();
  if (c.includes('utf-8') || c.includes('utf8')) return new TextDecoder('utf-8').decode(buf);
  if (c.includes('gb')) return new TextDecoder('gb18030').decode(buf);
  if (c.includes('utf-16') || c.includes('utf16')) return new TextDecoder('utf-16le').decode(buf);
  if (c.includes('big5')) return new TextDecoder('big5').decode(buf);
  if (c.includes('latin') || c.includes('iso-8859')) return new TextDecoder('latin1').decode(buf);
  return decodeBuffer(buf).text;
}

/* ============================= 章节解析 ============================= */

const CH_NUM = '[0-9０-９一二三四五六七八九十百千万零〇两]+';
const CHAPTER_RE = new RegExp(
  '^[\\s　]*(?:' +
  '第\\s*' + CH_NUM + '\\s*[卷章回节集部篇]' +
  '|(?:序章|序言|自序|楔子|引子|尾声|终章|后记|番外|大结局|外传)' +
  ')[^\\r\\n]{0,80}$'
);

function extractMeta(lines) {
  let title = '';
  let author = '';
  for (let i = 0; i < lines.length && i < 300; i++) {
    const m = /^[\s　]*作\s*者[：:]\s*(.+?)\s*$/.exec(lines[i]);
    if (m) {
      author = m[1].trim();
      for (let j = i - 1; j >= 0; j--) {
        const t = lines[j].trim();
        if (t) { title = t; break; }
      }
      title = title.replace(/^《|》$/g, '').trim();
      break;
    }
  }
  return { title, author };
}

function extractIntro(lines, firstChapterLine) {
  const parts = [];
  for (let i = 0; i < firstChapterLine && i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    // 跳过书名 / 作者 / 广告头
    if (/^《.*》$/.test(t)) continue;
    if (/^作\s*者[：:]/.test(t)) continue;
    if (/知轩藏书|更多精校|zxcs|http|\/\/|=+$|^\*\*/.test(t)) continue;
    parts.push(t);
  }
  let intro = parts.join('\n').trim();
  intro = intro.replace(/^(内容简介|内容介绍|简介)[：:]\s*/, '');
  return intro.length > 600 ? intro.slice(0, 600) + '…' : intro;
}

/** 字符偏移 → 字节偏移（按给定字符位置顺序累计 UTF-8 字节数） */
function computeByteBoundaries(text, charOffsets) {
  const out = new Array(charOffsets.length);
  let prevChar = 0;
  let byte = 0;
  for (let i = 0; i < charOffsets.length; i++) {
    const target = Math.max(charOffsets[i], prevChar);
    byte += Buffer.byteLength(text.slice(prevChar, target), 'utf8');
    out[i] = byte;
    prevChar = target;
  }
  return out;
}

/**
 * 解析章节，返回规范化文本与章节偏移
 * 章节 = { title, start, end }，start/end 为规范化文本（UTF-8）中的字节偏移，
 * start 指向标题行之后的内容起点，end 指向下一章标题行起点。
 * 使用字节偏移后，后续可直接从 content.txt 按需读取单章，无需载入整本书。
 */
function parseChapters(text) {
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const meta = extractMeta(lines);

  const heads = [];
  for (let i = 0; i < lines.length; i++) {
    if (CHAPTER_RE.test(lines[i])) heads.push(i);
  }

  const lineOffsets = new Array(lines.length);
  let off = 0;
  for (let i = 0; i < lines.length; i++) {
    lineOffsets[i] = off;
    off += lines[i].length + 1;
  }

  const chapters = [];
  for (let k = 0; k < heads.length; k++) {
    const startLine = heads[k];
    const endLine = (k + 1 < heads.length) ? heads[k + 1] : lines.length;
    const title = lines[startLine].trim();
    const start = lineOffsets[startLine] + lines[startLine].length + 1;
    const end = (k + 1 < heads.length) ? lineOffsets[endLine] : off;
    const body = normalized.slice(start, end).trim();
    if (body.length === 0) continue; // 跳过无内容的“卷”等
    chapters.push({ title, start, end });
  }

  // 没有识别到任何章节时，整本作为单章
  if (chapters.length === 0) {
    chapters.push({ title: '全文', start: 0, end: off });
  }

  // 字符偏移 → 字节偏移
  const charBoundaries = [];
  chapters.forEach(function (c) { charBoundaries.push(c.start, c.end); });
  const byteBoundaries = computeByteBoundaries(normalized, charBoundaries);
  chapters.forEach(function (c, i) {
    c.start = byteBoundaries[i * 2];
    c.end = byteBoundaries[i * 2 + 1];
  });

  const firstChapterLine = heads.length ? heads[0] : lines.length;
  const intro = extractIntro(lines, firstChapterLine);

  return { normalized, title: meta.title, author: meta.author, intro, chapters, totalLen: off };
}

/* ============================= 章节窗口缓存 =============================
 * 不缓存整本书全文；只缓存当前章及其前后若干章，其余章节按需从文件读取。
 */
const CHAPTER_WINDOW = 3;       // 当前章前后各预读 3 章
const CHAPTER_CACHE_LIMIT = 9;  // 最多缓存 9 章
const chapterCache = new Map(); // `${bookId}#${index}` -> 章节正文

function chapterKey(bookId, index) {
  return bookId + '#' + index;
}

function loadIndex(bookId) {
  const idxFile = path.join(bookDir(bookId), 'index.json');
  const data = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  if (data.byteBased) return data.chapters;
  // 旧版本索引为字符偏移：一次性迁移为字节偏移
  const normalized = fs.readFileSync(path.join(bookDir(bookId), 'content.txt'), 'utf8');
  const charBoundaries = [];
  data.chapters.forEach(function (c) { charBoundaries.push(c.start, c.end); });
  const byteBoundaries = computeByteBoundaries(normalized, charBoundaries);
  data.chapters.forEach(function (c, i) {
    c.start = byteBoundaries[i * 2];
    c.end = byteBoundaries[i * 2 + 1];
  });
  try {
    fs.writeFileSync(idxFile, JSON.stringify({ byteBased: true, chapters: data.chapters }), 'utf8');
  } catch (e) { /* 忽略写入失败 */ }
  return data.chapters;
}

// 读取指定章节正文；并按窗口预读其前后若干章（同一文件句柄一次读完）
function getChapterText(bookId, index, chapters) {
  const key = chapterKey(bookId, index);
  if (chapterCache.has(key)) {
    const v = chapterCache.get(key);
    chapterCache.delete(key);
    chapterCache.set(key, v);
    return v;
  }
  const file = path.join(bookDir(bookId), 'content.txt');
  const from = Math.max(0, index - CHAPTER_WINDOW);
  const to = Math.min(chapters.length - 1, index + CHAPTER_WINDOW);
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    for (let i = from; i <= to; i++) {
      const k = chapterKey(bookId, i);
      if (chapterCache.has(k)) continue;
      const ch = chapters[i];
      const len = Math.max(0, ch.end - ch.start);
      let text = '';
      if (len > 0) {
        const buf = Buffer.allocUnsafe(len);
        fs.readSync(fd, buf, 0, len, ch.start);
        text = buf.toString('utf8');
      }
      chapterCache.set(k, text);
    }
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  while (chapterCache.size > CHAPTER_CACHE_LIMIT) {
    chapterCache.delete(chapterCache.keys().next().value);
  }
  return chapterCache.get(key) || '';
}

/* ============================= 网络抓取 ============================= */

const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9'
};

function fetchUrl(url, headers, charsetHint) {
  return new Promise((resolve) => {
    _fetch(url, headers || {}, charsetHint, 0, resolve);
  });
}

function _fetch(url, headers, charsetHint, redirects, resolve) {
  let u;
  try {
    u = new URL(url);
  } catch (e) {
    resolve({ ok: false, error: '非法 URL: ' + url });
    return;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    resolve({ ok: false, error: '仅支持 http/https 协议' });
    return;
  }
  const lib = u.protocol === 'https:' ? https : http;
  const req = lib.request(u, {
    method: 'GET',
    headers: Object.assign({}, DEFAULT_HEADERS, headers),
    timeout: 15000
  }, (res) => {
    const status = res.statusCode || 0;
    const loc = res.headers.location;
    if ([301, 302, 303, 307, 308].includes(status) && loc) {
      res.resume();
      if (redirects >= 5) {
        resolve({ ok: false, error: '重定向次数过多' });
        return;
      }
      const next = new URL(loc, u).toString();
      _fetch(next, headers, charsetHint, redirects + 1, resolve);
      return;
    }
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => {
      let buf = Buffer.concat(chunks);
      const ce = (res.headers['content-encoding'] || '').toLowerCase();
      try {
        if (ce.includes('gzip')) buf = zlib.gunzipSync(buf);
        else if (ce.includes('deflate')) buf = zlib.inflateSync(buf);
        else if (ce.includes('br')) buf = zlib.brotliDecompressSync(buf);
      } catch (e) { /* 忽略解压失败 */ }
      const ct = res.headers['content-type'] || '';
      let text;
      if (charsetHint) {
        text = decodeWithCharset(buf, charsetHint);
      } else {
        const m = /charset=([\w-]+)/i.exec(ct);
        text = m ? decodeWithCharset(buf, m[1]) : decodeBuffer(buf).text;
      }
      resolve({ ok: true, status, text, finalUrl: u.toString(), contentType: ct });
    });
  });
  req.on('error', (e) => resolve({ ok: false, error: e.message }));
  req.on('timeout', () => { req.destroy(new Error('请求超时')); });
  req.end();
}

/* ============================= 书源解析辅助 ============================= */

function parseHeaderJson(headerStr) {
  if (!headerStr) return {};
  try {
    const obj = JSON.parse(headerStr);
    if (obj && typeof obj === 'object') return obj;
  } catch (e) { /* 忽略 */ }
  return {};
}

/* ============================= 对外暴露接口 ============================= */

let pendingAction = null;

function dispatchEnter(action) {
  pendingAction = action;
  try {
    window.dispatchEvent(new CustomEvent('utools-enter', { detail: action }));
  } catch (e) { /* 页面未就绪时忽略 */ }
}

utools.onPluginEnter(dispatchEnter);
utools.onPluginOut((isKill) => {
  try {
    window.dispatchEvent(new CustomEvent('utools-out', { detail: isKill }));
  } catch (e) { /* ignore */ }
  // 插件隐藏/退出时释放章节缓存，避免后台长期占用内存
  chapterCache.clear();
});

window.services = {
  /* ---------- 进入事件 ---------- */
  getPendingAction: () => pendingAction,

  /* ---------- 对话框 ---------- */
  openTxtDialog() {
    const files = utools.showOpenDialog({
      title: '选择 TXT 文件',
      filters: [{ name: '文本文件', extensions: ['txt'] }],
      properties: ['openFile', 'multiSelections']
    });
    return files || [];
  },

  openJsonDialog() {
    const files = utools.showOpenDialog({
      title: '选择书源 JSON 文件',
      filters: [{ name: 'JSON 文件', extensions: ['json'] }],
      properties: ['openFile']
    });
    return files || [];
  },

  readTextFile(filePath) {
    try {
      return { ok: true, text: fs.readFileSync(filePath, 'utf8') };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  /* ---------- 本地书 ---------- */
  importLocalBook(filePath) {
    try {
      // 同一个文件不重复导入，避免重复拷贝文件与数据库膨胀
      const exist = utools.db.allDocs('book/').find(
        (b) => b && !b._deleted && b.type === 'local' && b.filePath === filePath
      );
      if (exist) return { ok: true, existing: true, book: applyProgress(exist) };
      const buf = fs.readFileSync(filePath);
      const { enc, text } = decodeBuffer(buf);
      const parsed = parseChapters(text);

      const id = idgen('book');
      const dir = bookDir(id);
      ensureDir(dir);
      fs.writeFileSync(path.join(dir, 'content.txt'), parsed.normalized, 'utf8');
      fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ byteBased: true, chapters: parsed.chapters }), 'utf8');

      const title = parsed.title || path.basename(filePath, '.txt');
      const doc = {
        _id: id,
        type: 'local',
        title,
        author: parsed.author || '',
        intro: parsed.intro || '',
        filePath,
        encoding: enc,
        chapterCount: parsed.chapters.length,
        wordCount: parsed.totalLen,
        lastChapterIndex: 0,
        lastScrollRatio: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      dbPut(doc);
      return { ok: true, book: doc };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  getLocalToc(bookId) {
    try {
      return { ok: true, toc: loadIndex(bookId).map((c) => c.title) };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  getLocalChapter(bookId, index) {
    try {
      const chapters = loadIndex(bookId);
      const ch = chapters[index];
      if (!ch) return { ok: false, error: '章节不存在' };
      const body = getChapterText(bookId, index, chapters).trim();
      return {
        ok: true,
        title: ch.title,
        text: body,
        index,
        count: chapters.length,
        prev: index > 0 ? index - 1 : null,
        next: index + 1 < chapters.length ? index + 1 : null
      };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  /* ---------- 在线书 ---------- */
  saveOnlineBook(meta) {
    try {
      // 同一书源同一本书不重复创建
      if (meta && meta.bookUrl) {
        const exist = utools.db.allDocs('book/').find(
          (b) => b && !b._deleted && b.type === 'online' &&
            b.sourceId === meta.sourceId && b.bookUrl === meta.bookUrl
        );
        if (exist) {
          Object.assign(exist, meta);
          if (typeof exist.intro === 'string' && exist.intro.length > 1000) exist.intro = exist.intro.slice(0, 1000);
          exist.updatedAt = Date.now();
          dbPut(exist);
          return { ok: true, existing: true, book: applyProgress(exist) };
        }
      }
      const id = idgen('book');
      const doc = Object.assign({
        _id: id,
        type: 'online',
        title: '',
        author: '',
        intro: '',
        cover: '',
        sourceId: '',
        sourceName: '',
        bookUrl: '',
        tocUrl: '',
        chapterCount: 0,
        lastChapterIndex: 0,
        lastScrollRatio: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      }, meta);
      // 防止错误规则把整页正文塞进简介，撑大数据
      if (typeof doc.intro === 'string' && doc.intro.length > 1000) doc.intro = doc.intro.slice(0, 1000);
      dbPut(doc);
      return { ok: true, book: doc };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  saveOnlineBookMeta(bookId, meta) {
    try {
      const b = utools.db.get(bookId);
      if (!b) return { ok: false, error: '书不存在' };
      Object.assign(b, meta);
      b.updatedAt = Date.now();
      dbPut(b);
      return { ok: true, book: b };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  saveOnlineToc(bookId, toc) {
    try {
      const dir = bookDir(bookId);
      ensureDir(dir);
      fs.writeFileSync(path.join(dir, 'toc.json'), JSON.stringify({ toc }), 'utf8');
      const b = utools.db.get(bookId);
      if (b) {
        b.chapterCount = toc.length;
        b.updatedAt = Date.now();
        dbPut(b);
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  getOnlineToc(bookId) {
    try {
      const raw = fs.readFileSync(path.join(bookDir(bookId), 'toc.json'), 'utf8');
      return { ok: true, toc: JSON.parse(raw).toc };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  cacheChapter(bookId, index, text) {
    try {
      const dir = path.join(bookDir(bookId), 'c');
      ensureDir(dir);
      fs.writeFileSync(path.join(dir, index + '.txt'), text, 'utf8');
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  getCachedChapter(bookId, index) {
    try {
      return { ok: true, text: fs.readFileSync(path.join(bookDir(bookId), 'c', index + '.txt'), 'utf8') };
    } catch (e) {
      return { ok: false };
    }
  },

  /* ---------- 书架 ---------- */
  listBooks() {
    return utools.db.allDocs('book/')
      .filter((b) => !b._deleted)
      .map(applyProgress)
      .sort((a, b) => (b.progressUpdatedAt || b.updatedAt || 0) - (a.progressUpdatedAt || a.updatedAt || 0));
  },

  getBook(bookId) {
    return applyProgress(utools.db.get(bookId));
  },

  updateBookProgress(bookId, chapterIndex, ratio) {
    try {
      const map = loadProgressMap();
      const old = map[bookId] || {};
      if (old.chapterIndex === chapterIndex &&
          typeof ratio === 'number' &&
          Math.abs((old.ratio || 0) - ratio) < 0.001) {
        return { ok: true, skipped: true };
      }
      map[bookId] = {
        chapterIndex: typeof chapterIndex === 'number' ? chapterIndex : old.chapterIndex,
        ratio: typeof ratio === 'number' ? ratio : old.ratio,
        updatedAt: Date.now()
      };
      saveProgressMap();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  removeBook(bookId) {
    try {
      utools.db.remove(bookId);
      fs.rmSync(bookDir(bookId), { recursive: true, force: true });
      for (const key of Array.from(chapterCache.keys())) {
        if (key.indexOf(bookId + '#') === 0) chapterCache.delete(key);
      }
      const map = loadProgressMap();
      if (map[bookId]) {
        delete map[bookId];
        saveProgressMap();
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  /* ---------- 设置 ---------- */
  getSettings() {
    const d = utools.db.get('setting/main') || {};
    return Object.assign({
      fontSize: 18,
      lineHeight: 1.9,
      theme: 'sepia',
      winHeight: 560,
      readerGuideShown: false,
      width: 720,
      fontFamily: 'default',
      textIndent: '2em'
    }, d);
  },

  saveSettings(s) {
    const d = Object.assign({}, window.services.getSettings(), s);
    d._id = 'setting/main';
    dbPut(d);
    return { ok: true };
  },

  /* ---------- 书源 ---------- */
  listSources() {
    return utools.db.allDocs('source/')
      .filter((s) => !s._deleted)
      .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
  },

  saveSource(source) {
    try {
      const id = source._id || idgen('source');
      source._id = id;
      if (source.enabled === undefined) source.enabled = true;
      source.updatedAt = Date.now();
      dbPut(source);
      return { ok: true, id };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  removeSource(id) {
    try {
      utools.db.remove(id);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  /* ---------- 网络 ---------- */
  fetchUrl(url, headerJson, charsetHint) {
    return fetchUrl(url, parseHeaderJson(headerJson), charsetHint);
  },

  /* ---------- 其它 ---------- */
  clearTextCache() {
    chapterCache.clear();
    return { ok: true };
  },

  showItemInFolder(p) {
    utools.shellShowItemInFolder(p);
  },

  outPlugin() {
    utools.outPlugin();
  }
};
