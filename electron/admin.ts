import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

export class AdminAuth {
  private authenticated = false;
  private failures = 0;
  private blockedUntil = 0;

  constructor(private readonly file: string) {}

  private credential(): { salt: string; hash: string } | null {
    let text: string;
    try {
      text = readFileSync(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== 'object' || !('salt' in data) || !('hash' in data) ||
        typeof data.salt !== 'string' || typeof data.hash !== 'string' ||
        !/^[0-9a-f]{32}$/.test(data.salt) || !/^[0-9a-f]{128}$/.test(data.hash)) {
      throw new Error('Les informations administrateur sont illisibles.');
    }
    return { salt: data.salt, hash: data.hash };
  }

  status() {
    return { configured: this.credential() !== null, authenticated: this.authenticated };
  }

  setup(password: unknown) {
    if (typeof password !== 'string' || password.length < 8 || password.length > 1024) {
      throw new Error('Choisissez un mot de passe de 8 caractères minimum.');
    }
    if (this.credential()) throw new Error('Le mot de passe est déjà défini.');
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 64).toString('hex');
    writeFileSync(this.file, JSON.stringify({ salt, hash }), { flag: 'wx', mode: 0o600 });
    this.authenticated = true;
  }

  login(password: unknown): boolean {
    if (typeof password !== 'string' || password.length > 1024) throw new Error('Mot de passe invalide.');
    if (Date.now() < this.blockedUntil) throw new Error('Veuillez patienter avant de réessayer.');
    const credential = this.credential();
    if (!credential) throw new Error('Définissez d’abord un mot de passe.');
    const candidate = scryptSync(password, credential.salt, 64);
    const valid = timingSafeEqual(candidate, Buffer.from(credential.hash, 'hex'));
    if (valid) {
      this.authenticated = true;
      this.failures = 0;
    } else {
      this.failures++;
      if (this.failures >= 5) {
        this.blockedUntil = Date.now() + 30_000;
        this.failures = 0;
      }
    }
    return valid;
  }

  logout() { this.authenticated = false; }

  require() {
    if (!this.authenticated) throw new Error('Connectez-vous à l’administration.');
  }
}
