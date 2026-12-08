import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function writeLocalFile(file: string, content: string | Buffer): Promise<void> {
  const temp = path.join(path.dirname(file), `.papa-write-${randomUUID()}.tmp`);
  try {
    await writeFile(temp, content, { mode: 0o600, flag: 'wx' });
    await rename(temp, file);
  } finally { await rm(temp, { force: true }); }
}
