export type ModuleId =
  | 'docx2md'
  | 'csv2md'
  | 'xlsx2md'
  | 'md2docx'
  | 'md2csv'
  | 'md2xlsx';

export type AssetMode = 'webdav' | 'placeholder' | 'base64' | 'strip';

export interface WebDAVConfig {
  enabled: boolean;
  serverUrl: string;
  username: string;
  password: string;
  publicBaseUrl: string;
  uploadSubdir: string;
  useProxy: boolean;
  rememberInBrowser: boolean;
}

export interface ExtractedAsset {
  id: string;
  filename: string;
  mimeType: string;
  data: Uint8Array;
  kind: 'image' | 'file';
  uploadedUrl?: string;
  placeholderPath?: string;
  error?: string;
}

export interface LLMFormatOptions {
  wrapXmlTag: boolean;
  addFrontmatter: boolean;
  compactWhitespace: boolean;
}

export interface ModuleDescriptor {
  id: ModuleId;
  title: string;
  direction: 'to-md' | 'from-md';
  acceptExtensions: string[];
  shortTitle?: string;
  description?: string;
  badge?: string;
}

export interface ModuleController {
  mount(container: HTMLElement, initialFiles?: File[]): void | Promise<void>;
  acceptFiles?(files: File[]): void | Promise<void>;
  unmount?(): void;
}
