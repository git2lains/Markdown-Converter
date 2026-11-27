import type { WebDAVConfig } from '../types/index';

const STORAGE_KEY = 'mdc_webdav_config_v1';

export const DEFAULT_WEBDAV_CONFIG: WebDAVConfig = {
  enabled: false,
  serverUrl: '',
  username: '',
  password: '',
  publicBaseUrl: '',
  uploadSubdir: 'markdown-assets/{date}',
  useProxy: true,
  rememberInBrowser: true,
};

type Listener = (config: WebDAVConfig) => void;
const listeners = new Set<Listener>();

function normalizeConfig(raw: Partial<WebDAVConfig> | null | undefined): WebDAVConfig {
  return {
    ...DEFAULT_WEBDAV_CONFIG,
    ...(raw ?? {}),
  };
}

export function getWebDAVConfig(): WebDAVConfig {
  try {
    const sessionRaw = window.sessionStorage.getItem(STORAGE_KEY);
    if (sessionRaw) {
      return normalizeConfig(JSON.parse(sessionRaw) as Partial<WebDAVConfig>);
    }
    const localRaw = window.localStorage.getItem(STORAGE_KEY);
    if (localRaw) {
      return normalizeConfig(JSON.parse(localRaw) as Partial<WebDAVConfig>);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return { ...DEFAULT_WEBDAV_CONFIG };
}

export function saveWebDAVConfig(config: WebDAVConfig): void {
  const normalized = normalizeConfig(config);
  const serialized = JSON.stringify(normalized);
  try {
    if (normalized.rememberInBrowser) {
      window.localStorage.setItem(STORAGE_KEY, serialized);
      window.sessionStorage.removeItem(STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(STORAGE_KEY, serialized);
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota/access errors
  }
  for (const fn of listeners) {
    fn(normalized);
  }
}

export function clearWebDAVConfig(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  const cleared = { ...DEFAULT_WEBDAV_CONFIG };
  for (const fn of listeners) {
    fn(cleared);
  }
}

export function isWebDAVReady(config: WebDAVConfig = getWebDAVConfig()): boolean {
  return Boolean(config.enabled && config.serverUrl.trim());
}

export function onWebDAVConfigChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
