// PDF → растровые страницы через PDF.js (Apache-2.0).
import * as pdfjsLib from '../vendor/pdf.mjs';
import workerSource from '../vendor/pdf.worker.txt';

let workerUrl = null;

function ensureWorker() {
  if (workerUrl) return;
  try {
    workerUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
  } catch {
    // PDF.js сможет использовать основной поток/FakeWorker.
  }
}

export function base64ToBytes(base64) {
  const clean = String(base64).replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function pdfPageCount(data) {
  ensureWorker();
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const pdf = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, useWorkerFetch: false, verbosity: 0 }).promise;
  const count = pdf.numPages;
  await pdf.cleanup();
  return count;
}

/**
 * @param {Uint8Array|ArrayBuffer} data
 * @param {{dpi?:number, pages?:number[]}} options
 */
export async function pdfToImages(data, options = {}) {
  ensureWorker();
  const dpi = Math.max(72, Math.min(600, Number(options.dpi) || 254));
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const pdf = await pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
    useWorkerFetch: false,
    verbosity: 0,
  }).promise;
  const pageNumbers = options.pages?.length ? options.pages : [1];
  const result = [];
  for (const pageNumber of pageNumbers) {
    if (pageNumber < 1 || pageNumber > pdf.numPages) continue;
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: dpi / 72 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.min(5000, Math.ceil(viewport.width)));
    canvas.height = Math.max(1, Math.min(5000, Math.ceil(viewport.height)));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, background: '#ffffff' }).promise;
    const widthMm = (viewport.width / (dpi / 72)) * 25.4;
    const heightMm = (viewport.height / (dpi / 72)) * 25.4;
    result.push({
      page: pageNumber,
      dataUrl: canvas.toDataURL('image/png'),
      widthMm,
      heightMm,
      pxWidth: canvas.width,
      pxHeight: canvas.height,
    });
    page.cleanup();
  }
  await pdf.cleanup();
  return { pages: result, count: pdf.numPages };
}

export function looksLikePdf(bytes) {
  if (!bytes || bytes.length < 5) return false;
  const head = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
  return head === '%PDF-';
}
