// Saved servers ("address book"), stored as JSON in the app's data folder.
// Passwords are encrypted with the OS keychain (Electron safeStorage) and are
// only decrypted when the renderer asks for one to connect.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE_VERSION = 1;
const MAX_VIEWS = 50;

function validRegion(r) {
  const n = (v) => Number.isInteger(v) && v >= 0 && v <= 65535;
  if (!r || !n(r.x) || !n(r.y) || !n(r.width) || !n(r.height) || !r.width || !r.height) {
    throw new Error('Invalid monitor region.');
  }
  const out = { x: r.x, y: r.y, width: r.width, height: r.height };
  if (typeof r.label === 'string' && r.label) out.label = r.label.slice(0, 100);
  return out;
}

function validViews(views) {
  if (!Array.isArray(views)) throw new Error('Invalid saved views.');
  if (views.length > MAX_VIEWS) throw new Error(`A server can have at most ${MAX_VIEWS} saved views.`);
  const ids = new Set();
  return views.map((v) => {
    if (typeof v?.id !== 'string' || !v.id || v.id.length > 64 || ids.has(v.id)) throw new Error('Invalid saved view id.');
    ids.add(v.id);
    const label = typeof v.label === 'string' ? v.label.trim().slice(0, 100) : '';
    if (!label) throw new Error('A saved view needs a name.');
    return { id: v.id, ...validRegion(v), label };
  });
}

class AddressBook {
  /**
   * @param {string} filePath where the JSON lives
   * @param {{ isAvailable(): Promise<boolean>, encrypt(s: string): Promise<Buffer>, decrypt(b: Buffer): Promise<string> }} secrets
   */
  constructor(filePath, secrets) {
    this.filePath = filePath;
    this.secrets = secrets;
    this.servers = this.#load();
  }

  #load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return Array.isArray(data.servers) ? data.servers : [];
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Keep a copy of a file we couldn't read rather than overwrite it.
        try {
          fs.copyFileSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`);
        } catch {}
      }
      return [];
    }
  }

  #persist() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: FILE_VERSION, servers: this.servers }, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  /** Public view of a saved server: never includes the password. */
  static #publicView(s) {
    const { password: _omit, ...rest } = s;
    return { ...rest, hasPassword: Boolean(s.password) };
  }

  async canStorePasswords() {
    return Boolean(await this.secrets.isAvailable());
  }

  list() {
    return this.servers.map((s) => AddressBook.#publicView(s));
  }

  /**
   * Create or update a server.
   * @param {object} input fields from the form; `id` present means update
   * @param {string | null | undefined} password string = set, null = clear, undefined = keep
   */
  async save(input, password) {
    const host = String(input.host ?? '').trim();
    if (!host) throw new Error('A saved server needs a host.');
    const port = Number(input.port) || 5900;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port.');

    // Encrypt first, before touching any saved state: encryption is async, and
    // the rest of the update must not be split by another request.
    let encrypted;
    if (typeof password === 'string' && password !== '') {
      if (!(await this.canStorePasswords())) {
        throw new Error('This computer has no secure keychain available, so passwords can’t be saved.');
      }
      encrypted = (await this.secrets.encrypt(password)).toString('base64');
    }

    const existing = input.id ? this.servers.find((s) => s.id === input.id) : undefined;
    const server = existing ?? { id: crypto.randomUUID(), createdAt: Date.now() };
    server.name = String(input.name ?? '').trim() || host;
    server.host = host;
    server.port = port;
    server.viewOnly = Boolean(input.viewOnly);
    // Chosen monitor/region: object = set, null = whole desktop, absent = keep.
    if (input.region === null) delete server.region;
    else if (input.region !== undefined) server.region = validRegion(input.region);
    // Saved views (named areas): array = replace the list, absent = keep.
    if (input.views !== undefined) server.views = validViews(input.views);

    if (encrypted !== undefined) {
      server.password = encrypted;
    } else if (password === null || password === '') {
      delete server.password;
    }

    if (!existing) this.servers.push(server);
    this.#persist();
    return AddressBook.#publicView(server);
  }

  remove(id) {
    const before = this.servers.length;
    this.servers = this.servers.filter((s) => s.id !== id);
    if (this.servers.length !== before) this.#persist();
  }

  /** Decrypted password for connecting, or null if none is saved. */
  async getPassword(id) {
    const s = this.servers.find((x) => x.id === id);
    if (!s?.password) return null;
    try {
      return await this.secrets.decrypt(Buffer.from(s.password, 'base64'));
    } catch {
      // Encrypted on another machine or user account: treat as missing.
      return null;
    }
  }

  markConnected(id) {
    const s = this.servers.find((x) => x.id === id);
    if (!s) return;
    s.lastConnectedAt = Date.now();
    this.#persist();
  }
}

module.exports = { AddressBook };
