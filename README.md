# TXT 阅读器（uTools 插件）

一个 uTools 插件：导入本地 TXT 小说阅读，同时支持「阅读 / legado」书源进行在线搜书、获取目录、在线阅读。

- 本地 TXT：自动识别编码（UTF-8 / GBK / GB18030 / UTF-16 / Big5），自动切分章节（`第一章`、`第X回`、`序章`、`第一卷` 等），记录阅读进度。
- 在线书源：导入「阅读（legado）」书源 JSON，跨书源搜索、解析目录、抓取正文（支持正文分页合并）。
- 无构建步骤：纯 HTML / CSS / JS，直接拖进 uTools 即可运行，无需 npm install。

---

## 一、安装

### 方式 A：开发者工具导入（推荐，方便二次修改）

1. 打开 uTools，呼出搜索框，输入「开发者工具」，打开 **开发者中心**。
2. 左侧选择「插件应用」→ 点击 **导入源码工程**（或「新建项目」）。
3. 选择本目录（包含 `plugin.json` 的那一层），uTools 会自动识别并加载。
4. 回到 uTools 搜索框，输入关键词 **`txt阅读`** 或 **`read`**，回车进入插件。

> 也可以在文件管理器里选中一个 `.txt`，呼出 uTools 超级面板，会看到「用 TXT 阅读器打开」入口。

### 方式 B：打包成 upx 后安装

在 uTools 开发者中心里，用「打包」功能把本目录打包成 `.upx`，然后双击安装；或直接把整个目录拖入 uTools 安装窗口。

---

## 二、使用方法

### 1. 导入本地 TXT 并阅读

- 进入插件后点击 **「导入本地 TXT」**，选择一个或多个 `.txt` 文件。
- 或在文件管理器选中 `.txt` 后通过超级面板的「用 TXT 阅读器打开」进入。
- 导入后自动切分章节、识别书名与作者，点击封面即可阅读。

阅读器操作：

| 操作 | 方式 |
| --- | --- |
| 上一章 / 下一章 | 底部按钮，或键盘 `←` / `→` |
| 翻页滚动 | 键盘 `↑` / `↓` / `PageUp` / `PageDown`（阅读区自动保持焦点，无需点击） |
| 底部控制栏 | 默认完全不显示，点击阅读区中部才显示/隐藏（含上一章、进度、下一章），以浮层形式覆盖在正文底部 |
| 目录 | 顶部「目录」按钮 |
| 阅读设置 | 顶部「设置」按钮（窗口高度 / 阅读宽度 / 字号 / 行距 / 背景色 / 字体 / 缩进） |
| 进度 | 自动保存（滚轮滚动即记录），退出自动保存 |
| 删除书籍 | 鼠标悬停封面右上角 ✕ |

> 首次进入阅读时会出现一次遮罩引导，提示「方向键翻页」和「点击阅读区中部显示控制栏」，点「开始阅读」后不再出现。

### 2. 在线书源

1. 顶部点击 **「书源管理」** → **「粘贴书源」**（或 **「导入书源文件」**）。
2. 粘贴/导入「阅读（legado）」书源 JSON（格式见下文），保存。
3. 顶部点击 **「在线书源」**，输入书名或作者搜索，点击结果即可获取目录并在线阅读。

> 书源默认全部启用，可在书源管理里用开关单独停用，或用「测试」按钮验证书源能否解析出结果。

---

## 三、书源格式

支持两种格式，保存时会自动识别并规范化。

### 1. legado（阅读）标准格式

```json
{
  "bookSourceUrl": "https://www.example.com",
  "bookSourceName": "书源名",
  "header": "{\"User-Agent\": \"...\"}",
  "ruleSearch": {
    "url": "https://www.example.com/search?keyword={{key}}&page={{page}}",
    "bookList": "div.book-list li",
    "name": "h4 a",
    "author": "span.author",
    "coverUrl": "img@src",
    "intro": "p.intro",
    "bookUrl": "h4 a@href"
  },
  "ruleBookInfo": {
    "name": "h1",
    "author": ".author",
    "coverUrl": ".cover img@src",
    "intro": ".intro"
  },
  "ruleToc": {
    "url": "",
    "chapterList": "div#list dd",
    "chapterName": "a",
    "chapterUrl": "a@href",
    "nextTocUrl": "a.next@href"
  },
  "ruleContent": {
    "url": "",
    "content": "div#content",
    "nextContentUrl": "a.next-page@href"
  }
}
```

字段说明：

| 字段 | 含义 |
| --- | --- |
| `bookSourceUrl` | 书源站点根地址，用于解析相对链接 |
| `bookSourceName` | 书源显示名称 |
| `header` | 可选，请求头 JSON 字符串（如自定义 User-Agent / Cookie） |
| `ruleSearch.url` | 搜索页 URL 模板，`{{key}}`=关键词(已URL编码)，`{{page}}`=页码 |
| `ruleSearch.bookList` | 搜索结果列表的选择器 |
| `ruleSearch.name / author / coverUrl / intro / kind / lastChapter` | 列表项内各字段的选择器 |
| `ruleSearch.bookUrl` | 书籍详情页链接规则（一般 `a@href`） |
| `ruleBookInfo.*` | 详情页上的书名 / 作者 / 封面 / 简介规则 |
| `ruleToc.url` | 目录页 URL 模板，留空则用详情页地址，可用 `{{bookUrl}}` |
| `ruleToc.chapterList / chapterName / chapterUrl` | 目录列表 / 章节名 / 章节链接规则 |
| `ruleToc.nextTocUrl` | 可选，目录分页的「下一页」规则 |
| `ruleContent.content` | 正文规则 |
| `ruleContent.nextContentUrl` | 可选，正文分页的「下一页」规则（自动合并） |

### 2. 简化格式（本插件自定义，更易手写）

```json
{
  "name": "书源名",
  "url": "https://www.example.com",
  "search": { "url": "搜索模板", "list": "列表", "name": "书名", "author": "作者", "link": "a@href", "cover": "img@src" },
  "detail": { "name": "书名", "author": "作者", "cover": "封面", "intro": "简介" },
  "toc": { "url": "", "list": "章节列表", "name": "章节名", "link": "章节链接" },
  "content": { "content": "正文", "next": "下一页" }
}
```

字段名与上表一一对应，只是去掉了 `rule` 前缀并缩写。示例见 [`examples/`](examples/)。

---

## 四、规则语法（引擎子集）

本插件的规则引擎实现了「阅读」书源的常用语法子集：

- **选择器**：`@css:选择器`、`@class.类名`、`@id.标识`、`@tag.标签`、裸 CSS 选择器
- **文本定位**：`@text:关键词`（查找包含该文本的最深层元素）
- **结构**：`@children`、`@parent`
- **取值**：`@text`（默认）、`@ownText`、`@html`、`@href`、`@src`、`@attribute:属性名`、数字索引（如 `0`、`-1`）
- **正则**：`规则##正则`（返回捕获组 1 或整体匹配）、`规则##正则##替换`
- **或**：`规则A||规则B`（返回第一个非空结果）

示例：

- `h4 a` —— 取 `h4 a` 的文本
- `h4 a@href` —— 取 `h4 a` 的 href
- `img@src` —— 取 `img` 的 src
- `div.info .author##作者：(.*)` —— 取 `.author` 文本后正则提取「作者：」后面的内容
- `@class.bookname` —— 取 class 为 bookname 的元素

**不支持**（如有需要请自行扩展 `js/engine.js`）：

- `@js:` JavaScript 规则、`@put:`/`@get:` 变量、`@json:` JSONPath、`@css:` 之外的高级用法；
- 需要登录 / Cookie 才能访问的付费源。

> 说明：绝大多数「普通 CSS 选择器 + 少量正则」的书源都能正常工作；依赖 JS 的复杂书源可能无法使用。

---

## 五、目录结构

```
utool-txt-reader/
├─ plugin.json            # 插件配置与入口
├─ logo.png               # 插件图标
├─ preload.js             # 桥接层（Node）：文件/编码/章节/存储/网络
├─ index.html             # 主界面
├─ css/style.css          # 样式（含阅读器主题）
├─ js/engine.js           # 书源规则引擎
├─ js/app.js              # 前端主逻辑
├─ examples/              # 书源示例
│  ├─ 示例书源-legado格式.json
│  └─ 示例书源-简化格式.json
├─ tools/gen-logo.js      # logo 生成脚本（可选）
└─ README.md
```

---

## 六、数据存储

- **书架 / 书源 / 设置**：`utools.db`（跟随 uTools 账号同步）。
- **阅读进度**：插件本地数据目录下的 `progress.json`（本机保存，写入频繁，不放入同步数据库）。
- **本地书正文与章节索引、在线书目录与章节缓存**：`utools.getPluginLocalDataPath()` 下的 `books/` 目录（不参与同步，卸载后不会自动删除）。
  - 目录只读取 `index.json`（章节名 + 字节偏移），**不加载整本正文**；
  - 阅读时按需从 `content.txt` 的字节区间读取当前章节，并只缓存「当前章 + 前后各 3 章」，整本书不会常驻内存。

---

## 七、已知限制

1. 本地 TXT 按「第X章」等标题切分；无任何章节标题的文件会整本作为单章。
2. 在线书源依赖站点可访问性；站点改版后书源规则可能需要更新。
3. 复杂 JS 书源、登录付费源不支持。
4. 封面使用远程图片直链；网络不通时封面为空。

---

## 八、常见问题

**Q：书源导入后搜不到书？**
先到「书源管理」点「测试」看能否解析出结果；若请求失败可能是站点需要特定请求头（在 `header` 里加 User-Agent）。

**Q：能搜到书但目录/正文为空？**
多半是选择器写错。按 F12 打开网页核对元素，再修改书源规则。

**Q：本地 TXT 打开是乱码？**
插件会自动识别常见编码；若仍乱码，说明文件编码非常规，请用记事本「另存为 UTF-8」后再导入。

---

## 九、打包发布（上传 uTools 插件市场）

uTools 打包时**不允许目录内存在 `.git` 文件夹**，所以不要直接打包整个仓库目录。请只打包「运行所需文件」。

项目已提供干净的 `dist/` 输出目录，由下面命令生成：

```bash
node tools/build-dist.js
```

`dist/` 内只包含：

```
dist/
├─ plugin.json
├─ logo.png
├─ preload.js
├─ index.html
├─ css/style.css
└─ js/{engine.js, app.js}
```

发布步骤：

1. 在项目根目录执行 `node tools/build-dist.js`（或使用已有的 `dist/`）。
2. 打开 uTools 开发者工具 → 插件应用 → **打包 / 发布**，选择 **`dist`** 目录。
3. 按提示填写插件信息并提交审核，即可上传到 uTools 插件市场。

> 若坚持在仓库根目录打包，需先把 `.git` 移出目录；推荐始终打包 `dist/`。
