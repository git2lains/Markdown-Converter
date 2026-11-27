import './styles/main.css';
import { getWebDAVConfig, isWebDAVReady, onWebDAVConfigChange } from './services/webdav-store';
import type { ModuleController, ModuleDescriptor, ModuleId } from './types/index';

const MODULES: ModuleDescriptor[] = [
  {
    id: 'docx2md',
    title: 'DOCX → Markdown',
    shortTitle: 'docx2md',
    direction: 'to-md',
    badge: 'Word 转 LLM 上下文',
    description: '解析 Word 标题、列表、表格及图片/附件，支持 WebDAV 上传后自动嵌入链接。',
    acceptExtensions: ['.docx'],
  },
  {
    id: 'csv2md',
    title: 'CSV → Markdown',
    shortTitle: 'csv2md',
    direction: 'to-md',
    badge: '表格文本化',
    description: '自动识别 UTF-8/GB18030 与分隔符，一键生成对齐规范的 GFM Markdown 表格。',
    acceptExtensions: ['.csv', '.tsv'],
  },
  {
    id: 'xlsx2md',
    title: 'XLSX → Markdown',
    shortTitle: 'xlsx2md',
    direction: 'to-md',
    badge: 'Excel 工作簿解析',
    description: '支持多 Sheet 勾选、合并单元格展开以及内嵌图片提取与 WebDAV 上传。',
    acceptExtensions: ['.xlsx', '.xls'],
  },
  {
    id: 'md2docx',
    title: 'Markdown → DOCX',
    shortTitle: 'md2docx',
    direction: 'from-md',
    badge: '导出 Word 文档',
    description: '将 LLM 生成的 Markdown 排版为结构清晰的 .docx 文档，支持表格与图片嵌入。',
    acceptExtensions: ['.md', '.markdown'],
  },
  {
    id: 'md2csv',
    title: 'Markdown → CSV',
    shortTitle: 'md2csv',
    direction: 'from-md',
    badge: '提取表格数据',
    description: '提取 Markdown 内单个或多个表格，附带 UTF-8 BOM 防止 Excel 打开乱码。',
    acceptExtensions: [],
  },
  {
    id: 'md2xlsx',
    title: 'Markdown → XLSX',
    shortTitle: 'md2xlsx',
    direction: 'from-md',
    badge: '导出多表 Excel',
    description: '自动将多个 Markdown 表格拆分为多个 Excel Sheet，保留超链接与数字格式。',
    acceptExtensions: [],
  },
];

const loadedControllers = new Map<ModuleId, ModuleController>();
let activeModuleId: ModuleId | null = null;
let activeController: ModuleController | null = null;

async function importModuleById(id: ModuleId): Promise<{ createModule: () => ModuleController }> {
  switch (id) {
    case 'docx2md':
      return import('./modules/docx2md-module');
    case 'csv2md':
      return import('./modules/csv2md-module');
    case 'xlsx2md':
      return import('./modules/xlsx2md-module');
    case 'md2docx':
      return import('./modules/md2docx-module');
    case 'md2csv':
      return import('./modules/md2csv-module');
    case 'md2xlsx':
      return import('./modules/md2xlsx-module');
  }
}

function detectModuleFromFile(file: File): ModuleId | null {
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) return 'docx2md';
  if (name.endsWith('.csv') || name.endsWith('.tsv')) return 'csv2md';
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) return 'xlsx2md';
  if (name.endsWith('.md') || name.endsWith('.markdown')) return 'md2docx';
  return null;
}

function getInitialTheme(): 'light' | 'dark' {
  try {
    const saved = window.localStorage.getItem('mdc_theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme: 'light' | 'dark'): void {
  document.documentElement.setAttribute('data-theme', theme);
  try {
    window.localStorage.setItem('mdc_theme', theme);
  } catch {
    // ignore
  }
}

function initApp(): void {
  const app = document.getElementById('app');
  if (!app) return;

  let currentTheme = getInitialTheme();
  applyTheme(currentTheme);

  app.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <button type="button" class="brand" data-action="go-home">
            <img src="/favicon.svg" alt="" width="28" height="28" />
            <span class="brand-title">Markdown Converter</span>
            <span class="brand-sub">LLM 材料工坊 · 浏览器本地解析</span>
          </button>
          <div class="topbar-actions">
            <span class="pill" data-role="chunk-status" title="每个转换板块独立分包，仅在打开时按需加载">
              按需加载: 0/6 已载入
            </span>
            <button type="button" class="btn btn-sm" data-action="open-webdav">
              <span class="dot" data-role="webdav-dot"></span>
              <span data-role="webdav-label">配置 WebDAV</span>
            </button>
            <button type="button" class="btn btn-sm" data-action="toggle-theme">
              ${currentTheme === 'dark' ? '浅色' : '深色'}
            </button>
          </div>
        </div>
      </header>

      <nav class="nav-strip" aria-label="转换模块导航">
        <div class="nav-strip-inner">
          <div class="nav-group">
            <span class="nav-group-label">转入 Markdown</span>
            ${MODULES.filter((m) => m.direction === 'to-md')
              .map(
                (m) => `
                  <button type="button" class="tab-btn" data-module="${m.id}">
                    <span>${m.title}</span>
                    <span class="tab-loaded" style="display:none;" data-loaded-dot="${m.id}"></span>
                  </button>
                `,
              )
              .join('')}
          </div>
          <div class="nav-divider"></div>
          <div class="nav-group">
            <span class="nav-group-label">从 Markdown 导出</span>
            ${MODULES.filter((m) => m.direction === 'from-md')
              .map(
                (m) => `
                  <button type="button" class="tab-btn" data-module="${m.id}">
                    <span>${m.title}</span>
                    <span class="tab-loaded" style="display:none;" data-loaded-dot="${m.id}"></span>
                  </button>
                `,
              )
              .join('')}
          </div>
        </div>
      </nav>

      <main class="main-content" data-role="workspace"></main>

      <footer class="footer">
        所有文档解析与转换均在您的浏览器本地完成 · 按需加载分块架构 ·
        <a href="https://gitlab.com/lains-public/markdown-converter" target="_blank" rel="noopener noreferrer">MIT License © lains</a>
      </footer>
    </div>
  `;

  const workspaceEl = app.querySelector('[data-role="workspace"]') as HTMLElement;
  const chunkStatusEl = app.querySelector('[data-role="chunk-status"]') as HTMLElement;
  const webdavDotEl = app.querySelector('[data-role="webdav-dot"]') as HTMLElement;
  const webdavLabelEl = app.querySelector('[data-role="webdav-label"]') as HTMLElement;
  const themeBtn = app.querySelector('[data-action="toggle-theme"]') as HTMLButtonElement;

  const refreshWebDAVBadge = () => {
    const ready = isWebDAVReady(getWebDAVConfig());
    webdavDotEl.className = ready ? 'dot ok' : 'dot';
    webdavLabelEl.textContent = ready ? 'WebDAV 已就绪' : '配置 WebDAV';
  };
  refreshWebDAVBadge();
  onWebDAVConfigChange(() => refreshWebDAVBadge());

  const refreshNavAndChunkStatus = () => {
    const loadedList = Array.from(loadedControllers.keys());
    chunkStatusEl.textContent =
      loadedList.length === 0
        ? '按需加载: 0/6 已载入'
        : `按需加载: ${loadedList.length}/6 (${loadedList.join(', ')})`;

    app.querySelectorAll<HTMLButtonElement>('[data-module]').forEach((btn) => {
      const id = btn.dataset.module as ModuleId;
      btn.classList.toggle('active', id === activeModuleId);
      const dot = btn.querySelector<HTMLElement>(`[data-loaded-dot="${id}"]`);
      if (dot) {
        dot.style.display = loadedControllers.has(id) ? 'inline-block' : 'none';
      }
    });
  };

  const renderLauncher = () => {
    activeController?.unmount?.();
    activeController = null;
    activeModuleId = null;
    if (window.location.hash) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    refreshNavAndChunkStatus();

    workspaceEl.innerHTML = `
      <section class="hero">
        <h1>面向 LLM 工作流的浏览器端 Markdown 转换器</h1>
        <p>
          将 Word、CSV、Excel 转为高可读性 Markdown 喂给大模型，或把大模型输出的 Markdown 导出为排版文档与数据表。
          采用<strong>每板块独立 JS 分块</strong>设计，仅在点击对应功能时才加载解析引擎；内嵌图片与附件可通过 WebDAV 自动上传并生成 URL 嵌入。
        </p>

        <div class="dropzone" data-role="smart-dropzone" style="margin-top:18px;">
          <div class="dropzone-title">智能文件识别：拖拽 .docx / .csv / .xlsx / .md 到此处</div>
          <div class="dropzone-sub">自动识别文件类型并按需加载对应转换模块</div>
        </div>
        <input type="file" data-role="smart-file-input" accept=".docx,.csv,.tsv,.xlsx,.xls,.md,.markdown" style="display:none;" />
      </section>

      <div class="launcher-section-title">转入 Markdown（准备 LLM 提示词材料）</div>
      <div class="card-grid">
        ${MODULES.filter((m) => m.direction === 'to-md')
          .map(
            (m) => `
              <button type="button" class="module-card" data-launch="${m.id}">
                <div class="module-card-top">
                  <span class="module-card-title">${m.title}</span>
                  <span class="badge">${m.badge}</span>
                </div>
                <div class="module-card-desc">${m.description}</div>
              </button>
            `,
          )
          .join('')}
      </div>

      <div class="launcher-section-title">从 Markdown 导出（整理 LLM 生成结果）</div>
      <div class="card-grid">
        ${MODULES.filter((m) => m.direction === 'from-md')
          .map(
            (m) => `
              <button type="button" class="module-card" data-launch="${m.id}">
                <div class="module-card-top">
                  <span class="module-card-title">${m.title}</span>
                  <span class="badge">${m.badge}</span>
                </div>
                <div class="module-card-desc">${m.description}</div>
              </button>
            `,
          )
          .join('')}
      </div>
    `;

    workspaceEl.querySelectorAll<HTMLButtonElement>('[data-launch]').forEach((card) => {
      card.addEventListener('click', () => {
        void openModule(card.dataset.launch as ModuleId);
      });
    });

    const smartDrop = workspaceEl.querySelector('[data-role="smart-dropzone"]') as HTMLElement;
    const smartInput = workspaceEl.querySelector('[data-role="smart-file-input"]') as HTMLInputElement;
    const handleSmartFiles = (files: File[]) => {
      const detected = files[0] ? detectModuleFromFile(files[0]) : null;
      if (detected) {
        void openModule(detected, files);
      } else {
        alert('未识别的文件后缀，请点击下方对应转换模块或选择 .docx / .csv / .xlsx / .md 文件。');
      }
    };
    smartDrop.addEventListener('click', () => smartInput.click());
    smartDrop.addEventListener('dragover', (e) => {
      e.preventDefault();
      smartDrop.classList.add('dragover');
    });
    smartDrop.addEventListener('dragleave', () => smartDrop.classList.remove('dragover'));
    smartDrop.addEventListener('drop', (e) => {
      e.preventDefault();
      smartDrop.classList.remove('dragover');
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) handleSmartFiles(files);
    });
    smartInput.addEventListener('change', () => {
      const files = Array.from(smartInput.files ?? []);
      smartInput.value = '';
      if (files.length > 0) handleSmartFiles(files);
    });
  };

  const openModule = async (id: ModuleId, initialFiles?: File[]) => {
    if (activeModuleId === id && activeController) {
      if (initialFiles && initialFiles.length > 0) {
        await activeController.acceptFiles?.(initialFiles);
      }
      return;
    }

    activeController?.unmount?.();
    activeModuleId = id;
    if (window.location.hash !== `#${id}`) {
      window.location.hash = `#${id}`;
    }
    refreshNavAndChunkStatus();

    const cached = loadedControllers.get(id);
    if (!cached) {
      workspaceEl.innerHTML = `<div class="loading-box">正在按需加载 <strong>${id}</strong> 模块...</div>`;
    }

    try {
      let controller = cached;
      if (!controller) {
        const mod = await importModuleById(id);
        controller = mod.createModule();
        loadedControllers.set(id, controller);
      }

      if (activeModuleId !== id) return;
      activeController = controller;
      refreshNavAndChunkStatus();
      await controller.mount(workspaceEl, initialFiles);
    } catch (err) {
      workspaceEl.innerHTML = `<div class="status-banner error">加载模块 ${id} 失败：${
        err instanceof Error ? err.message : String(err)
      }</div>`;
    }
  };

  app.querySelector('[data-action="go-home"]')?.addEventListener('click', renderLauncher);
  app.querySelectorAll<HTMLButtonElement>('[data-module]').forEach((btn) => {
    btn.addEventListener('click', () => void openModule(btn.dataset.module as ModuleId));
  });

  app.querySelector('[data-action="open-webdav"]')?.addEventListener('click', async () => {
    const { openWebDAVModal } = await import('./modules/webdav-modal');
    openWebDAVModal();
  });

  themeBtn.addEventListener('click', () => {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    applyTheme(currentTheme);
    themeBtn.textContent = currentTheme === 'dark' ? '浅色' : '深色';
  });

  const handleHash = () => {
    const hash = window.location.hash.replace(/^#/, '') as ModuleId;
    if (MODULES.some((m) => m.id === hash)) {
      void openModule(hash);
    } else if (!hash) {
      renderLauncher();
    }
  };

  window.addEventListener('hashchange', handleHash);
  handleHash();
}

initApp();
