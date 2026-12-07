// .devtools/verify-update-live.mjs
// 真实请求 Gitee，验证手机版 0.1.1.0.m 的更新链路能被认出来。
// 不打印任何令牌；只读公开 API。
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const APP_VERSION = pkg.version; // 0.1.1.0
const APP_VERSION_LABEL = `${APP_VERSION}.m`;

const API = 'https://gitee.com/api/v5/repos/konxi33/photo-story/releases?per_page=100';

function parseVersionParts(input) {
  const m = String(input || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0)];
}
function compareVersion(a, b) {
  const x = parseVersionParts(a);
  const y = parseVersionParts(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 4; i += 1) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}
const APK = /\.m\.apk$/i;

const res = await fetch(API, { headers: { Accept: 'application/json', 'User-Agent': `PhotoStoryMobile/${APP_VERSION} (Android)` } });
console.log('status', res.status);
const list = await res.json();
console.log('releases', Array.isArray(list) ? list.length : 'not array');

const mobile = [];
for (const raw of list || []) {
  if (!raw || raw.draft === true || raw.prerelease === true) continue;
  const tag = String(raw.tag_name ?? '');
  const parts = parseVersionParts(tag);
  if (!parts) continue;
  const assets = (raw.assets || []).filter((a) => APK.test(String(a.name ?? '')) && !/uninstall|卸载/i.test(String(a.name ?? '')));
  const byTag = /\.m$|\.m[-.]|android|mobile|手机/i.test(tag);
  const byTitle = /手机版|安卓版|安卓安装包/i.test(String(raw.name ?? ''));
  if (!assets.length && !byTag && !byTitle) continue;
  mobile.push({ tag, version: parts.join('.'), asset: assets[0]?.name ?? null, candidates: (raw.assets || []).length });
}

console.log('mobile releases', mobile.length);
for (const item of mobile) console.log(` ${item.tag} version=${item.version} apk=${item.asset}`);

// 模拟本机两个版本各查一次
for (const current of ['0.1.0', '0.1.1.0']) {
  let best = null;
  for (const item of mobile) {
    if (compareVersion(item.version, current) <= 0) continue;
    if (!best || compareVersion(item.version, best.version) > 0) best = item;
  }
  console.log(`current=${current} → ${best ? `hasUpdate ${best.version} (${best.asset ?? '无安装包'})` : '已是最新'}`);
}
console.log('expected label', APP_VERSION_LABEL);
