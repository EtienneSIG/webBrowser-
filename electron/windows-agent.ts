import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, opendirSync, readSync } from 'node:fs';
import path from 'node:path';
import { writeLocalFile } from './local-file.js';
import type { OperationsEvent } from './operations/model.js';
import { utcTimestamp } from './operations/validation.js';

const eventId = /^[a-f0-9]{64}$/;
const recentMs = 24 * 60 * 60 * 1000;

const templates = {
  'defender.detection': ['Microsoft Defender a enregistré une détection.', 'Microsoft Defender', 'critical'],
  'defender.action': ['Microsoft Defender a enregistré une action de protection.', 'Microsoft Defender', 'information'],
  'defender.action-failed': ['Microsoft Defender a signalé l’échec d’une action de protection.', 'Microsoft Defender', 'critical'],
  'install.added': ['Windows Installer a enregistré une installation réussie.', 'Windows Installer', 'information'],
  'install.removed': ['Windows Installer a enregistré une désinstallation réussie.', 'Windows Installer', 'information'],
  'execution.download': ['Windows a enregistré le démarrage d’un programme à l’emplacement d’un téléchargement récent.', 'Sécurité Windows', 'attention'],
} as const;

export interface AgentStatus {
  state: 'unsupported' | 'missing' | 'running' | 'limited' | 'stale';
  lastSeen: string | null;
}

export function downloadPathHash(value: string): string | null {
  const canonical = value.replaceAll('/', '\\');
  if (!/^[a-z]:\\/i.test(canonical) || canonical.length > 32767 ||
      canonical.slice(3).split('\\').some(part =>
        !part || /[ .]$/.test(part) || /[^\x20-\x7e]|[<>:"|?*]/.test(part))) return null;
  return createHash('sha256').update(canonical.toUpperCase()).digest('hex');
}

function readObject(file: string): Record<string, unknown> | null {
  try {
    const info = lstatSync(file);
    if (!info.isFile() || info.size > 1024) throw new Error('Fichier agent invalide.');
    const fd = openSync(file, 'r');
    try {
      if (!fstatSync(fd).isFile()) throw new Error('Fichier agent invalide.');
      const data = Buffer.alloc(1025);
      let size = 0;
      while (size < data.length) {
        const read = readSync(fd, data, size, data.length - size, null);
        if (!read) break;
        size += read;
      }
      if (size > 1024) throw new Error('Fichier agent trop grand.');
      const decoded: unknown = JSON.parse(data.toString('utf8', 0, size));
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) throw new Error('Fichier agent invalide.');
      return decoded as Record<string, unknown>;
    } finally { closeSync(fd); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function projectAgentEvent(name: string, data: Record<string, unknown>): OperationsEvent | null {
  if (!eventId.test(name) || name !== data.id || typeof data.type !== 'string' || !Object.hasOwn(templates, data.type)) {
    return null;
  }
  const type = data.type as keyof typeof templates;
  const [description, source, risk] = templates[type];
  return { id: name, at: utcTimestamp(data.at), type, description, source, risk, status: 'observed' };
}

export class WindowsAgent {
  private readonly spool: string;
  private seen = new Set<string>();
  private writing = Promise.resolve();

  constructor(private readonly directory: string) {
    this.spool = path.join(directory, 'agent-events');
  }

  private hasSpool() {
    try {
      if (!lstatSync(this.spool).isDirectory()) throw new Error('File d’événements de l’agent invalide.');
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  poll(record: (events: OperationsEvent[]) => void) {
    if (!this.hasSpool()) return;
    const dir = opendirSync(this.spool);
    const events: OperationsEvent[] = [];
    const seen = new Set<string>();
    try {
      for (let i = 0, entry = dir.readSync(); entry && i < 4096; i++, entry = dir.readSync()) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const id = entry.name.slice(0, -5);
        if (!eventId.test(id)) continue;
        seen.add(id);
        if (this.seen.has(id)) continue;
        try {
          const raw = readObject(path.join(this.spool, entry.name));
          const event = raw && projectAgentEvent(id, raw);
          if (event) events.push(event);
          else if (raw) console.error('Un événement Windows non reconnu a été ignoré.');
        } catch {
          console.error('Un fichier d’événement Windows invalide a été ignoré.');
        }
      }
    } finally { dir.closeSync(); }
    if (events.length) record(events);
    this.seen = seen;
  }

  status(now = Date.now()): AgentStatus {
    if (!this.hasSpool()) return { state: 'missing', lastSeen: null };
    const info = readObject(path.join(this.spool, 'health.json'));
    if (!info) return { state: 'missing', lastSeen: null };
    const lastSeen = utcTimestamp(info.at);
    if (typeof info.healthy !== 'boolean') throw new Error('État de l’agent invalide.');
    const elapsed = now - Date.parse(lastSeen);
    return { state: elapsed > 60_000 || elapsed < -60_000 ? 'stale' : info.healthy ? 'running' : 'limited', lastSeen };
  }

  updateDownloads(files: readonly { filePath: string; at: string }[]) {
    const downloads = files.flatMap(({ filePath, at }) => {
      const hash = downloadPathHash(filePath);
      const completed = Date.parse(at);
      return hash && completed >= Date.now() - recentMs ? [{ at, pathHash: hash }] : [];
    }).slice(0, 512);
    const update = async () => {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      if (!lstatSync(this.directory).isDirectory()) throw new Error('Dossier de l’agent invalide.');
      await writeLocalFile(path.join(this.directory, 'agent-downloads.json'), JSON.stringify({ version: 1, downloads }));
    };
    this.writing = this.writing.then(update, update);
    return this.writing;
  }
}
