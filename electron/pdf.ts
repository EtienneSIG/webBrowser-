import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';

export const PDF_SCHEME = 'papa-pdf';
export interface LocalPdfDocument { url: string; name: string }
interface OpenPdf { fd: number; size: number }

export class PdfDocuments {
  private readonly documents = new Map<string, OpenPdf>();

  open(file: string): LocalPdfDocument {
    if (path.extname(file).toLowerCase() !== '.pdf') throw new Error('Choisissez un fichier PDF.');
    const fd = openSync(file, 'r');
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size < 8) throw new Error('Ce fichier PDF est vide ou invalide.');
      const header = Buffer.alloc(8);
      readSync(fd, header, 0, header.length, 0);
      if (!/^%PDF-\d\.\d$/.test(header.toString('ascii'))) throw new Error('Ce fichier ne contient pas un document PDF.');
      const url = `${PDF_SCHEME}://document/${randomUUID()}`;
      this.documents.set(url, { fd, size: stat.size });
      return { url, name: path.basename(file) };
    } catch (error) {
      closeSync(fd);
      throw error;
    }
  }

  respond(request: Request): Response {
    const url = new URL(request.url);
    url.hash = '';
    const document = this.documents.get(url.href);
    if (!document) return new Response('Document PDF introuvable.', { status: 404 });
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Méthode non autorisée.', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    let start = 0;
    let end = document.size - 1;
    const range = request.headers.get('Range');
    const headers = new Headers({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) return this.invalidRange(document.size);
      if (match[1]) {
        start = Number(match[1]);
        if (match[2]) end = Number(match[2]);
      } else {
        const suffix = Number(match[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) return this.invalidRange(document.size);
        start = Math.max(0, document.size - suffix);
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= document.size || end < start) {
        return this.invalidRange(document.size);
      }
      end = Math.min(end, document.size - 1);
      headers.set('Content-Range', `bytes ${start}-${end}/${document.size}`);
    }
    headers.set('Content-Length', String(end - start + 1));
    let position = start;
    const documents = this.documents;
    const key = url.href;
    const body = request.method === 'HEAD' ? null : new ReadableStream<Uint8Array>({
      pull(controller) {
        try {
          if (documents.get(key) !== document) throw new Error('Ce document PDF a été fermé.');
          if (position > end) { controller.close(); return; }
          const chunk = new Uint8Array(Math.min(64 * 1024, end - position + 1));
          const count = readSync(document.fd, chunk, 0, chunk.length, position);
          if (!count) throw new Error('Le fichier PDF a été modifié pendant sa lecture.');
          position += count;
          controller.enqueue(chunk.subarray(0, count));
        } catch (error) { controller.error(error); }
      },
    });
    return new Response(body, { status: range ? 206 : 200, headers });
  }

  release(url: string): void {
    const document = this.documents.get(url);
    if (!document) return;
    this.documents.delete(url);
    closeSync(document.fd);
  }

  close(): void {
    for (const url of this.documents.keys()) this.release(url);
  }

  private invalidRange(size: number): Response {
    return new Response('Plage PDF invalide.', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
}
