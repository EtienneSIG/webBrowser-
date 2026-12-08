import { BrowserWindow } from 'electron';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function renderReportPdf(html: string): Promise<Buffer> {
  const folder = await mkdtemp(path.join(tmpdir(), 'papa-report-'));
  let print: BrowserWindow | undefined;
  try {
    const file = path.join(folder, 'rapport.html');
    await writeFile(file, html, { mode: 0o600, flag: 'wx' });
    print = new BrowserWindow({
      show: false,
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true, javascript: false, devTools: false,
      },
    });
    print.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    print.webContents.on('will-navigate', event => event.preventDefault());
    await print.loadFile(file);
    return await print.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
  } finally {
    if (print && !print.isDestroyed()) print.destroy();
    await rm(folder, { recursive: true, force: true });
  }
}
