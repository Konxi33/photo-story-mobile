#!/usr/bin/env node
/**
 * 把手机版 APK 发布成 Gitee Release。
 *
 * 用法（PowerShell）：
 *   node scripts/publish-gitee.mjs                  # dry run，只打印要发什么
 *   node scripts/publish-gitee.mjs --apply          # 真正创建 / 更新并上传
 *   node scripts/publish-gitee.mjs --apply --reupload   # 同名附件先删再传
 *
 * 约定（与 src/mobile/platform/updater.ts 的识别规则严格对应）：
 * - tag：v<四段版本>.m，例如 v0.1.1.0.m
 * - 标题：「照片故事 手机版 <四段>」—— 客户端看 tag 带 .m 就认
 * - 附件：<版本>.m.apk，例如 照片故事-0.1.1.0.m.apk
 * - 正文首行：<!-- build:YYYYMMDDx -->，同版本重打包靠它区分
 *
 * 令牌从 ..\sheyingruanjian\.devtools\gitee.json 读，不打印、不落盘。
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APPLY = process.argv.includes('--apply');
const REUPLOAD = process.argv.includes('--reupload');

const CRED = join(ROOT, '..', 'sheyingruanjian', '.devtools', 'gitee.json');
const cred = JSON.parse(readFileSync(CRED, 'utf8'));
const TOKEN = cred.token;
const REPO = `${cred.owner}/${cred.repo}`;

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version; // 四段，如 0.1.1.0
const display = `${version}.m`;
const tag = `v${display}`;
const title = `照片故事 手机版 ${version}`;

const apkPath = join(ROOT, `照片故事-${display}.apk`);
const notesPath = join(ROOT, 'docs', `更新日志_${display}.md`);

if (!existsSync(apkPath)) {
  console.error(`缺少安装包：${apkPath}`);
  process.exit(1);
}
if (!existsSync(notesPath)) {
  console.error(`缺少更新说明：${notesPath}`);
  process.exit(1);
}

const body = readFileSync(notesPath, 'utf8');
if (!/^<!--\s*build:[0-9a-z.-]+\s*-->/i.test(body.trim())) {
  console.error('更新说明首行必须是 <!-- build:YYYYMMDDx -->');
  process.exit(1);
}
const apkName = `照片故事-${display}.apk`;
const size = statSync(apkPath).size;

console.log(`仓库  ${REPO}`);
console.log(`tag   ${tag}`);
console.log(`标题  ${title}`);
console.log(`附件  ${apkName}  ${(size / 1048576).toFixed(2)} MB`);
console.log(`正文  ${body.length} 字，首行 ${body.split('\n')[0]}`);

if (!APPLY) {
  console.log('\n（dry run，加 --apply 才会真的发布）');
  process.exit(0);
}

const API = 'https://gitee.com/api/v5';

async function api(path, init = {}) {
  const sep = path.includes('?') ? '&' : '?';
  const url = `${API}${path}${sep}access_token=${encodeURIComponent(TOKEN)}`;
  const res = await fetch(url, { ...init, redirect: 'follow' });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${path} → ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function upload(releaseId, filePath, fileName) {
  const form = new FormData();
  form.append('access_token', TOKEN);
  form.append('file', new Blob([readFileSync(filePath)]), fileName);
  const res = await fetch(`${API}/repos/${REPO}/releases/${releaseId}/attach_files`, {
    method: 'POST',
    body: form,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`上传附件失败 ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const list = (await api(`/repos/${REPO}/releases?per_page=100`)) || [];
let release = list.find((item) => item.tag_name === tag);

if (!release) {
  release = await api(`/repos/${REPO}/releases`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, name: title, body, target_commitish: 'main', prerelease: false }),
  });
  console.log(`已创建 https://gitee.com/${REPO}/releases/tag/${tag}`);
} else {
  release = await api(`/repos/${REPO}/releases/${release.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, name: title, body }),
  });
  console.log(`已更新说明（release ${release.id}）`);
}

const files = (await api(`/repos/${REPO}/releases/${release.id}/attach_files`)) || [];
const existing = files.filter((file) => file.name === apkName);

if (existing.length && !REUPLOAD) {
  console.log('附件已存在，跳过（要覆盖请加 --reupload）');
} else {
  for (const file of existing) {
    // Gitee 的删除接口必须带 release_id：/releases/{release_id}/attach_files/{file_id}
    await api(`/repos/${REPO}/releases/${release.id}/attach_files/${file.id}`, { method: 'DELETE' });
    console.log(`已删除旧附件 ${file.name}`);
  }
  const uploaded = await upload(release.id, apkPath, apkName);
  console.log(`附件已上传：${uploaded.name} ${uploaded.size} B`);
}

const check = (await api(`/repos/${REPO}/releases/tags/${tag}`)) || {};
console.log(`核对：tag=${check.tag_name} 附件=${(check.assets || []).map((a) => a.name).join(', ')}`);
console.log(`https://gitee.com/${REPO}/releases/tag/${tag}`);
