/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_MODE?: 'api' | 'mock';
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
