/**
 * 书源规则引擎（legado/阅读 书源子集）
 * 在渲染进程运行，依赖 DOMParser / querySelectorAll。
 *
 * 支持的规则语法：
 *   选择器：  @css:sel | @class.name | @id.name | @tag.name | class.name | id.name | tag.name | 裸 CSS 选择器
 *   文本定位：@text:xxx（查找包含文本的元素，取最深层匹配）
 *   结构：    @children | @parent
 *   取值：    @text | @ownText | @html | @href | @src | @attribute:name | 数字索引(如 0 / -1)
 *   正则：    rule##正则  （返回捕获组1或整体匹配）   rule##正则##替换
 *   或：      规则A||规则B（返回第一个非空结果）
 *
 * 不支持（说明见 README）：@js:、@put:/@get: 变量、@json: 等。
 */
(function (global) {
  'use strict';

  /* ---------- 正则辅助 ---------- */

  function compileRegex(pattern) {
    let flags = '';
    let p = String(pattern);
    const inline = /^\(\?([ims]+)\)/.exec(p);
    if (inline) {
      flags = inline[1];
      p = p.slice(inline[0].length);
    }
    try {
      return new RegExp(p, flags);
    } catch (e) {
      try {
        return new RegExp(p);
      } catch (e2) {
        return null;
      }
    }
  }

  function applyRegex(text, regexStr, replacement) {
    if (!regexStr) return text;
    const re = compileRegex(regexStr);
    if (!re) return text;
    if (replacement !== null && replacement !== undefined) {
      return String(text).replace(re, replacement);
    }
    const m = String(text).match(re);
    if (!m) return '';
    if (m.length > 1) return m[1] == null ? '' : m[1];
    return m[0];
  }

  /* ---------- DOM 辅助 ---------- */

  function isNode(n) {
    return n && (n.nodeType === 1 || n.nodeType === 9 || n.nodeType === 11);
  }

  function queryAll(nodes, sel) {
    const out = [];
    if (!sel) return out;
    nodes.forEach(function (n) {
      if (!isNode(n) || !n.querySelectorAll) return;
      try {
        n.querySelectorAll(sel).forEach(function (el) { out.push(el); });
      } catch (e) { /* 无效选择器忽略 */ }
    });
    return out;
  }

  function ownText(n) {
    let s = '';
    n.childNodes.forEach(function (cn) {
      if (cn.nodeType === 3) s += cn.textContent;
    });
    return s;
  }

  function childrenOf(nodes) {
    const out = [];
    nodes.forEach(function (n) {
      if (!n || !n.children) return;
      for (let i = 0; i < n.children.length; i++) out.push(n.children[i]);
    });
    return out;
  }

  function findByText(nodes, str) {
    const found = [];
    function visit(node) {
      if (node.nodeType === 1) {
        if ((node.textContent || '').indexOf(str) >= 0) found.push(node);
        for (let i = 0; i < node.children.length; i++) visit(node.children[i]);
      }
    }
    nodes.forEach(visit);
    // 只保留最深层匹配
    return found.filter(function (el) {
      return !found.some(function (other) {
        return other !== el && el.contains(other);
      });
    });
  }

  /* ---------- token 执行 ---------- */

  function applyToken(nodes, token) {
    // 索引
    if (/^-?\d+$/.test(token)) {
      const i = parseInt(token, 10);
      const idx = i < 0 ? nodes.length + i : i;
      const el = nodes[idx];
      return { text: el && el.textContent != null ? el.textContent : '' };
    }
    // 取值类
    if (token === 'text' || token === 'textNodes') {
      return { text: nodes.map(function (n) { return n.textContent || ''; }).join('\n') };
    }
    if (token === 'ownText') {
      return { text: nodes.map(function (n) { return ownText(n); }).join('\n') };
    }
    if (token === 'html' || token === 'all') {
      return { text: nodes.map(function (n) { return n.innerHTML || ''; }).join('\n') };
    }
    if (token === 'href') {
      return { text: nodes.map(function (n) { return (n.getAttribute && n.getAttribute('href')) || ''; }).join('\n') };
    }
    if (token === 'src') {
      return { text: nodes.map(function (n) { return (n.getAttribute && n.getAttribute('src')) || ''; }).join('\n') };
    }
    if (token.indexOf('attribute:') === 0) {
      const name = token.slice(10);
      return { text: nodes.map(function (n) { return (n.getAttribute && n.getAttribute(name)) || ''; }).join('\n') };
    }
    // 选择类
    if (token.indexOf('css:') === 0) return { nodes: queryAll(nodes, token.slice(4).trim()) };
    if (token.indexOf('class.') === 0 || token.indexOf('class:') === 0) return { nodes: queryAll(nodes, '.' + token.slice(6)) };
    if (token.indexOf('id.') === 0 || token.indexOf('id:') === 0) return { nodes: queryAll(nodes, '#' + token.slice(3)) };
    if (token.indexOf('tag.') === 0 || token.indexOf('tag:') === 0) return { nodes: queryAll(nodes, token.slice(4)) };
    if (token.indexOf('text:') === 0) return { nodes: findByText(nodes, token.slice(5)) };
    if (token === 'children') return { nodes: childrenOf(nodes) };
    if (token === 'parent') return { nodes: nodes.map(function (n) { return n.parentElement; }).filter(Boolean) };
    // 裸选择器
    return { nodes: queryAll(nodes, token) };
  }

  function runChain(root, rulePart) {
    let nodes = [root];
    const tokens = rulePart.split('@').map(function (t) { return t.trim(); }).filter(Boolean);
    if (tokens.length === 0) return '';
    for (let i = 0; i < tokens.length; i++) {
      const res = applyToken(nodes, tokens[i]);
      if (res.text !== undefined) {
        return res.text; // 已经取到文本，结束
      }
      nodes = res.nodes || [];
      if (nodes.length === 0) return '';
    }
    // 没有取值 token：默认取 textContent
    return nodes.map(function (n) { return n.textContent || ''; }).join('\n');
  }

  function splitRegexRule(alternative) {
    const idx = alternative.indexOf('##');
    if (idx < 0) return { rule: alternative, regex: null, replacement: null };
    const rule = alternative.slice(0, idx);
    const rest = alternative.slice(idx + 2);
    const idx2 = rest.indexOf('##');
    if (idx2 < 0) return { rule: rule, regex: rest, replacement: null };
    return { rule: rule, regex: rest.slice(0, idx2), replacement: rest.slice(idx2 + 2) };
  }

  /* ---------- 对外接口 ---------- */

  /** 应用文本规则（含 || 与 ## 正则），返回字符串 */
  function selectText(root, rule) {
    if (!rule) return '';
    const alternatives = String(rule).split('||');
    for (let i = 0; i < alternatives.length; i++) {
      const alt = alternatives[i];
      if (!alt.trim()) continue;
      const parts = splitRegexRule(alt);
      const raw = runChain(root, parts.rule);
      let out = raw;
      if (parts.regex) out = applyRegex(raw, parts.regex, parts.replacement);
      if (out && out.trim()) return out;
    }
    return '';
  }

  /** 应用列表规则，返回 Element 数组（用于 bookList / chapterList） */
  function selectList(root, rule) {
    if (!rule) return [];
    const alternatives = String(rule).split('||');
    for (let i = 0; i < alternatives.length; i++) {
      const alt = alternatives[i];
      if (!alt.trim()) continue;
      const parts = splitRegexRule(alt);
      let nodes = [root];
      const tokens = parts.rule.split('@').map(function (t) { return t.trim(); }).filter(Boolean);
      for (let j = 0; j < tokens.length; j++) {
        const res = applyToken(nodes, tokens[j]);
        if (res.text !== undefined) return []; // 列表规则不应直接取文本
        nodes = res.nodes || [];
        if (nodes.length === 0) break;
      }
      if (nodes.length) return nodes;
    }
    return [];
  }

  function runChainHtml(root, rulePart) {
    let nodes = [root];
    const tokens = rulePart.split('@').map(function (t) { return t.trim(); }).filter(Boolean);
    if (tokens.length === 0) return '';
    for (let i = 0; i < tokens.length; i++) {
      const res = applyToken(nodes, tokens[i]);
      if (res.text !== undefined) return res.text;
      nodes = res.nodes || [];
      if (nodes.length === 0) return '';
    }
    return nodes.map(function (n) { return n.innerHTML || ''; }).join('\n');
  }

  /** 应用内容规则并返回 innerHTML（用于正文提取，保留段落结构） */
  function selectHtml(root, rule) {
    if (!rule) return '';
    const alternatives = String(rule).split('||');
    for (let i = 0; i < alternatives.length; i++) {
      const alt = alternatives[i];
      if (!alt.trim()) continue;
      const parts = splitRegexRule(alt);
      const raw = runChainHtml(root, parts.rule);
      let out = raw;
      if (parts.regex) out = applyRegex(raw, parts.regex, parts.replacement);
      if (out && out.trim()) return out;
    }
    return '';
  }

  /** 解析 HTML 为 Document */
  function parseHtml(html) {
    return new DOMParser().parseFromString(html, 'text/html');
  }

  global.TxtReaderEngine = {
    parseHtml: parseHtml,
    selectText: selectText,
    selectHtml: selectHtml,
    selectList: selectList,
    queryAll: queryAll
  };
})(window);
