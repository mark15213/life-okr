import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { link, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const original = 'https://hustle-beta-i.vercel.app/api/auth/unlock';

async function stored(dir: string) {
  try {
    const text = await readFile(path.join(dir, 'verifier'), 'utf8');
    if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(text)) throw Error('Invalid verifier');
    const [salt, hash] = text.split(':');
    return { salt, hash };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export async function canImportPasscode() {
  const dir = process.env.HUSTLE_LOGIN_DIR;
  return !!dir && !!process.env.DASHBOARD_AUTH_SECRET && !(await stored(dir));
}

// Only a deliberate form submission can contact this deployment's former login service.
// Once bound, even a second explicit request can only verify against the local record.
export async function verifyImportedCode(code: string, optIn: boolean) {
  const dir = process.env.HUSTLE_LOGIN_DIR;
  const key = process.env.DASHBOARD_AUTH_SECRET;
  if (!dir || !key || !code.length || code.length > 256) return false;
  const input = createHmac('sha256', key).update('hustle-passcode-v1:').update(code).digest();
  const saved = await stored(dir);
  if (saved) {
    const candidate = await derive(input, saved.salt, 64) as Buffer;
    return timingSafeEqual(candidate, Buffer.from(saved.hash, 'hex'));
  }
  if (!optIn) return false;
  const response = await fetch(original, {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8500),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
  });
  if (response.status === 401) return false;
  if (response.status !== 200 || !response.headers.get('set-cookie')?.startsWith('life-okr-session=') ||
      (await response.json()).authenticated !== true) throw Error('Unable to verify original session');
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(input, salt, 64) as Buffer;
  const tmp = path.join(dir, salt + '.tmp');
  await writeFile(tmp, salt + ':' + hash.toString('hex'), { mode: 0o600, flag: 'wx' });
  try {
    // Atomic create-only binding across concurrent requests.
    await link(tmp, path.join(dir, 'verifier'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return verifyImportedCode(code, false);
    throw err;
  } finally {
    await unlink(tmp);
  }
  return true;
}
