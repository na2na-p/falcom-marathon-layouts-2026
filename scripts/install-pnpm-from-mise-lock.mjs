// why mise を入れずに lock だけ読む: 配信 image の build stage に mise 本体を持ち込まず、版とチェックサムの
// 出所は mise.toml / mise.lock の 1 箇所に保つため(corepack は Node 25 以降同梱されない)。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { arch } from 'node:process';

const [lockPath, installDir, binLink] = process.argv.slice(2);
if (lockPath === undefined || installDir === undefined || binLink === undefined) {
  throw new Error('usage: install-pnpm-from-mise-lock.mjs <mise.lock> <install dir> <bin link>');
}

const platformKeys = { x64: 'linux-x64', arm64: 'linux-arm64' };
const platform = platformKeys[arch];
if (platform === undefined) throw new Error(`unsupported architecture: ${arch}`);

// TOML パーサを依存に足さないため、mise lock が出力する固定形のセクションだけを読む。
const lock = await readFile(lockPath, 'utf8');
const section = lock.split(`[tools.pnpm."platforms.${platform}"]`)[1]?.split('\n[')[0];
const pick = (key) => section?.match(new RegExp(`^${key} = "([^"]+)"$`, 'm'))?.[1];
const url = pick('url');
const checksum = pick('checksum');
if (url === undefined || checksum === undefined) {
  throw new Error(`pnpm for ${platform} is missing in ${lockPath}; run mise lock for that platform`);
}

const response = await fetch(url);
if (!response.ok) throw new Error(`failed to download ${url}: ${response.status}`);
const body = Buffer.from(await response.arrayBuffer());
const actual = `sha256:${createHash('sha256').update(body).digest('hex')}`;
if (actual !== checksum) throw new Error(`checksum mismatch for ${url}: expected ${checksum}, got ${actual}`);

await mkdir(installDir, { recursive: true });
const executable = join(installDir, 'pnpm');
// why 展開まで行う: pnpm 12 以降の配布物は、実行ファイルと隣の dist/ を固めた tar.gz で、実行ファイル単体では動かない。
if (url.endsWith('.tar.gz')) {
  const archive = join(installDir, 'pnpm.tar.gz');
  await writeFile(archive, body);
  execFileSync('tar', ['-xzf', archive, '-C', installDir]);
  await rm(archive);
} else {
  await writeFile(executable, body);
  await chmod(executable, 0o755);
}
await rm(binLink, { force: true });
await symlink(executable, binLink);
console.log(`installed pnpm (${platform}) from ${url}`);
