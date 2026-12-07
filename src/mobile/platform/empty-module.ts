// 空模块：给 Vite 兜住 pptxgenjs 等库对 Node 内置模块的引用。
export const readFileSync = (): never => {
  throw new Error('浏览器环境没有文件系统');
};
export const writeFileSync = (): never => {
  throw new Error('浏览器环境没有文件系统');
};
export const existsSync = (): boolean => false;
export const promises = {};
export const join = (...parts: string[]): string => parts.join('/');
export const resolve = (...parts: string[]): string => parts.join('/');
export const dirname = (value: string): string => value;
export const basename = (value: string): string => value;
export const sep = '/';
export const platform = (): string => 'android';
export const cpus = (): unknown[] => [];
export const tmpdir = (): string => '/tmp';
export const homedir = (): string => '/';
export const EOL = '\n';
export default {
  readFileSync,
  writeFileSync,
  existsSync,
  promises,
  join,
  resolve,
  dirname,
  basename,
  sep,
  platform,
  cpus,
  tmpdir,
  homedir,
  EOL,
};
