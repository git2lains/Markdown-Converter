import './styles/main.css';
import { getWebDAVConfig, isWebDAVReady, onWebDAVConfigChange } from './services/webdav-store';
import type { ModuleController, ModuleDescriptor, ModuleId } from './types/index';
import { showToast } from './utils/download';

const MODULES: ModuleDescriptor[] = [
  { id: 'docx2md', title: 'DOCX → MD', direction: 'to-md', acceptExtensions: ['.docx'] },
  { id: 'csv2md', title: 'CSV → MD', direction: 'to-md', acceptExtensions: ['.csv', '.tsv'] },
  { id: 'xlsx2md', title: 'XLSX → MD', direction: 'to-md', acceptExtensions: ['.xlsx', '.xls'] },
  { id: 'md2docx', title: 'MD → DOCX', direction: 'from-md', acceptExtensions: ['.md', '.markdown'] },
  { id: 'md2csv', title: 'MD → CSV', direction: 'from-md', acceptExtensions: [] },
  { id: 'md2xlsx', title: 'MD → XLSX', direction: 'from-md', acceptExtensions: [] },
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

  const toMdTabs = MODULES.filter((m) => m.direction === 'to-md')
    .map((m) => `<button type="button" class="tab-btn" data-module="${m.id}">${m.title}</button>`)
    .join('');
  const fromMdTabs = MODULES.filter((m) => m.direction === 'from-md')
    .map((m) => `<button type="button" class="tab-btn" data-module="${m.id}">${m.title}</button>`)
    .join('');

  app.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <button type="button" class="brand" data-action="go-home">
            <img src="/favicon.svg" alt="" width="22" height="22" />
            <span>MD Converter</span>
          </button>

          <nav class="nav-tabs" aria-label="转换模块">
            ${toMdTabs}
            <span class="nav-divider"></span>
            ${fromMdTabs}
          </nav>

          <div class="topbar-actions">
            <button type="button" class="btn btn-sm" data-action="open-webdav">
              <span class="dot" data-role="webdav-dot"></span>
              <span>WebDAV</span>
            </button>
            <button type="button" class="btn btn-sm btn-ghost" data-action="toggle-theme">
              ${currentTheme === 'dark' ? '浅色' : '深色'}
            </button>
          </div>
        </div>
      </header>

      <main class="main-content" data-role="workspace"></main>

      <footer class="footer">
        <a href="https://gitlab.com/lains-public/markdown-converter" target="_blank" rel="noopener noreferrer">MIT</a>
        <span class="footer-sep"> © </span>
        <a href="https://git2lains.github.io/personal-site" target="_blank" rel="noopener noreferrer" class="footer-author">lains</a>
      </footer>
    </div>
  `;

  const workspaceEl = app.querySelector('[data-role="workspace"]') as HTMLElement;
  const webdavDotEl = app.querySelector('[data-role="webdav-dot"]') as HTMLElement;
  const themeBtn = app.querySelector('[data-action="toggle-theme"]') as HTMLButtonElement;

  const refreshWebDAVBadge = () => {
    const ready = isWebDAVReady(getWebDAVConfig());
    webdavDotEl.className = ready ? 'dot ok' : 'dot';
  };
  refreshWebDAVBadge();
  onWebDAVConfigChange(() => refreshWebDAVBadge());

  const refreshNav = () => {
    app.querySelectorAll<HTMLButtonElement>('[data-module]').forEach((btn) => {
      btn.classList.toggle('active', (btn.dataset.module as ModuleId) === activeModuleId);
    });
  };

  const renderLauncher = () => {
    activeController?.unmount?.();
    activeController = null;
    activeModuleId = null;
    if (window.location.hash) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    refreshNav();

    workspaceEl.innerHTML = `
      <div class="home-wrap">
        <div class="dropzone" data-role="smart-dropzone">
          拖入或点击选择文件（.docx / .csv / .xlsx / .md）
        </div>
        <input type="file" data-role="smart-file-input" accept=".docx,.csv,.tsv,.xlsx,.xls,.md,.markdown" style="display:none;" />

        <div class="quick-grid">
          ${MODULES.map(
            (m) => `<button type="button" class="quick-tile" data-launch="${m.id}">${m.title}</button>`,
          ).join('')}
        </div>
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
        showToast('不支持该文件格式', 'error');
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
    refreshNav();

    const cached = loadedControllers.get(id);
    if (!cached) {
      workspaceEl.innerHTML = `<div class="loading-box">加载中...</div>`;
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
      await controller.mount(workspaceEl, initialFiles);
    } catch (err) {
      workspaceEl.innerHTML = `<div class="status-banner error">加载失败：${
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
