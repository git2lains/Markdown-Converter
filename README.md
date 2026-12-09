# Markdown Converter · LLM 材料转换工坊

一个专为 **LLM（大语言模型）工作流** 打造的纯浏览器端 Markdown 双向转换工具，适配 **Cloudflare Pages** 部署。

将本地文档（Word / CSV / Excel）在浏览器中直接转为高可读性的 Markdown 提示词材料喂给大模型，或把大模型输出的 Markdown 内容一键导出为结构化 Word / CSV / Excel 文件。

---

## 核心特性

1. **六大双向转换模块（100% 浏览器端处理）**
   - **转入 Markdown（喂给 LLM）**
     - `docx2md`：解析 `.docx` 标题、列表、代码块、表格（自动规范化 Word 单元格 `<p>` 标签为标准 GFM 管道表），并支持提取文档内嵌图片与 `word/embeddings/` 附件。
     - `csv2md`：自动检测 UTF-8 / UTF-16 / GB18030(GBK) 编码与分隔符（`,` / `\t` / `;` / `|`），支持从 Excel 直接复制粘贴并生成对齐规范的 GFM 表格。
     - `xlsx2md`：解析 `.xlsx` / `.xls` 多工作表，支持 Sheet 勾选、合并单元格展开，以及提取工作表浮动图片与 WPS `DISPIMG` 单元格图片。
   - **从 Markdown 导出（整理 LLM 产出）**
     - `md2docx`：基于 AST 渲染精美 `.docx` 文档，支持多级标题、粗斜体、行内代码、围栏代码块、引用块、嵌套列表、任务清单、GFM 表格及图片嵌入。
     - `md2csv`：自动识别 Markdown 中的单表/多表（可选列表兜底提取），默认添加 UTF-8 BOM 以避免 Excel 打开中文乱码。
     - `md2xlsx`：将多段 Markdown 表格导出为真正的多 Sheet Excel 工作簿，保留超链接、自动适配中英文列宽并智能区分数值与前导零编号。

2. **按需分块加载（Per-Module Code Splitting）**
   - 6 个转换板块均拥有独立的入口模块与依赖分包（`docx2md-module`、`csv2md-module`、`xlsx2md-module`、`md2docx-module`、`md2csv-module`、`md2xlsx-module`），WebDAV 配置弹窗同样独立分包。
   - 构建时关闭 `modulePreload`，首屏仅加载极轻量外壳；只有当用户切换到对应板块或拖入对应后缀文件时，浏览器才会按需拉取该模块的 JS 与解析库。

3. **WebDAV 图床与附件上传**
   - 转换 `docx` / `xlsx` 中的图片和嵌入附件（或在编辑器中手动传图）时，可直接上传至用户的 **WebDAV** 服务器（坚果云、Nextcloud、OwnCloud、Alist、自建 NAS 等），并将返回的公开 URL 自动嵌入 Markdown（`![](url)` / `[file](url)`）。
   - 支持配置独立的 **公开访问 Base URL**（用于 CDN 或直链域名映射）与 `{date}` 子目录模板。
   - 内置 **Cloudflare Pages Functions 同源代理（`/api/webdav`）**，彻底解决浏览器直连第三方 WebDAV 时的 CORS 跨域拦截，并内置 SSRF 防护与敏感头清洗。

4. **LLM 上下文增强工具栏**
   - 实时估算近似 **Token 数**、字符数与行数。
   - 支持一键压缩多余空行、添加 YAML 元信息、以及用 `<document name="...">...</document>` XML 标签包裹内容。

---

## 技术栈与目录结构

- **构建与语言**：Vite 6 + TypeScript 5（原生 Web UI，零冗余框架开销）
- **核心转换库**：`mammoth`、`turndown` + `@truto/turndown-plugin-gfm`、`papaparse`、`xlsx` (SheetJS)、`docx`、`marked`、`jszip`
- **服务端代理**：Cloudflare Pages Functions (`functions/api/webdav.ts`)

```text
markdown-converter/
├── functions/api/webdav.ts        # Cloudflare Pages Function 无状态 WebDAV CORS 代理
├── public/                        # _headers 安全响应头与 favicon.svg
├── src/
│   ├── converters/                # 6 个纯转换引擎（docx2md, csv2md, xlsx2md, md2docx, md2csv, md2xlsx）
│   ├── modules/                   # 6 个独立按需加载 UI 模块 + WebDAV 配置弹窗
│   ├── services/                  # WebDAV 配置存储、上传客户端与 SSRF 校验核心
│   ├── utils/                     # 编码自动识别 (UTF-8/GB18030)、Token 估算与下载工具
│   ├── styles/main.css            # 响应式明暗双主题样式
│   └── main.ts                    # 轻量路由外壳与动态 import() 调度器
├── tests/                         # Vitest 单元测试、双向往返集成测试与分包构建校验
├── wrangler.toml                  # Cloudflare Pages 配置
├── LICENSE                        # MIT License (lains)
└── README.md
```

---

## WebDAV 配置指南

点击页面右上角的 **「配置 WebDAV」** 按钮：

1. **WebDAV 服务器地址**：填写完整目录路径，例如：
   - 坚果云：`https://dav.jianguoyun.com/dav/your-folder`（需使用坚果云第三方应用专用密码）
   - Alist：`https://your-alist.example.com/dav/assets`
   - Nextcloud：`https://cloud.example.com/remote.php/dav/files/<username>/assets`
2. **上传子目录模板**：默认 `markdown-assets/{date}`，会自动按当天日期归档。
3. **公开访问 Base URL（可选）**：若 WebDAV 上传地址需要鉴权，而你配置了只读 CDN / Alist 公开直链前缀（如 `https://cdn.example.com/assets`），填写此项后，Markdown 中将嵌入该公开直链。
4. **同源代理**：保持勾选 **「通过 Cloudflare Pages 同源代理（`/api/webdav`）转发」**，本地 `npm run dev` 与线上 Cloudflare Pages 均已自动支持该端点。

---

## 本地开发与测试

需要 **Node.js >= 20**（推荐 Node 22）。

```bash
# 安装依赖
npm install

# 启动本地开发服务器（内置 /api/webdav 开发代理中间件）
npm run dev

# 类型检查（前端 + Cloudflare Pages Functions）
npm run typecheck

# 生产构建（输出到 dist/）
npm run build

# 运行单元测试、往返转换测试与分包验证
npm test
```

---

## 部署到 Cloudflare Pages

1. 将本仓库连接至 **Cloudflare Dashboard → Workers & Pages → Create → Pages**。
2. 构建配置填写：
   - **Framework preset**：`None`（或 `Vite`）
   - **Build command**：`npm run build`
   - **Build output directory**：`dist`
   - **环境变量**：建议设置 `NODE_VERSION = 22`（仓库已包含 `.node-version`）。
3. 部署后，`functions/api/webdav.ts` 会自动发布为 `/api/webdav` 边缘函数，无需额外配置。

也可通过 Wrangler CLI 部署：

```bash
npm run build
npx wrangler pages deploy dist
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，版权归 **lains** 所有。

---

## 作者主页

- 个人网站：[https://git2lains.github.io/personal-site](https://git2lains.github.io/personal-site)
