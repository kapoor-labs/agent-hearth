import fs from 'node:fs';
import { capture } from '../core/exec.js';
import { homePath, instanceSuffix, writeFileAtomic } from '../core/paths.js';

const service = () => ['Hearth', instanceSuffix()].filter(Boolean).join(' ');
const checkId = (id) => { if (!/^[a-z0-9-]{1,64}$/.test(id)) throw new Error('Bad secret id'); };

const keychain = {
  label: 'macOS Keychain',
  async get(id) {
    const result = await capture('/usr/bin/security', ['find-generic-password', '-s', service(), '-a', id, '-w']);
    if (result.code === 44) return null;
    if (result.code !== 0) throw new Error('macOS Keychain did not return the saved password. Unlock your keychain and try again.');
    return JSON.parse(Buffer.from(result.stdout.trim(), 'base64').toString('utf8'));
  },
  async set(id, value) {
    const encoded = Buffer.from(JSON.stringify(value)).toString('base64');
    // `security -i` reads commands from stdin, which keeps the password out of the process list.
    await capture('/usr/bin/security', ['-i'], { input: `add-generic-password -U -s "${service()}" -a "${id}" -w "${encoded}"\n` });
    const saved = await this.get(id);
    if (JSON.stringify(saved) !== JSON.stringify(value)) throw new Error('macOS Keychain did not save the password.');
  },
  async remove(id) {
    await capture('/usr/bin/security', ['delete-generic-password', '-s', service(), '-a', id]);
  },
};

const PROTECT = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))";
const UNPROTECT = PROTECT.replace('::Protect(', '::Unprotect(');
const powershell = (script, input) => capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { input, timeout: 30000 });

const dataProtection = {
  label: 'Windows data protection',
  file: (id) => homePath('secrets', `${id}.dpapi`),
  async get(id) {
    if (!fs.existsSync(this.file(id))) return null;
    const result = await powershell(UNPROTECT, fs.readFileSync(this.file(id), 'utf8'));
    if (result.code !== 0) throw new Error('Windows could not unlock the saved password. It only opens for the user who saved it.');
    return JSON.parse(Buffer.from(result.stdout.trim(), 'base64').toString('utf8'));
  },
  async set(id, value) {
    const result = await powershell(PROTECT, Buffer.from(JSON.stringify(value)).toString('base64'));
    if (result.code !== 0 || !result.stdout.trim()) throw new Error('Windows could not protect the password.');
    writeFileAtomic(this.file(id), result.stdout.trim());
  },
  async remove(id) { fs.rmSync(this.file(id), { force: true }); },
};

const plainFileForTests = {
  label: 'Test file (not protected)',
  file: (id) => homePath('test-secrets', `${id}.json`),
  async get(id) { return fs.existsSync(this.file(id)) ? JSON.parse(fs.readFileSync(this.file(id), 'utf8')) : null; },
  async set(id, value) { writeFileAtomic(this.file(id), JSON.stringify(value)); },
  async remove(id) { fs.rmSync(this.file(id), { force: true }); },
};

function store() {
  if (process.env.HEARTH_TEST_SECRETS === '1' && process.env.HEARTH_HOME) return plainFileForTests;
  if (process.platform === 'darwin') return keychain;
  if (process.platform === 'win32') return dataProtection;
  throw new Error('Saving passwords works on macOS and Windows only.');
}

export const secretStoreLabel = () => store().label;
export const getSecret = async (id) => { checkId(id); return store().get(id); };
export const setSecret = async (id, value) => { checkId(id); return store().set(id, value); };
export const removeSecret = async (id) => { checkId(id); return store().remove(id); };
