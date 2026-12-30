import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { formatPageLabel } from '../types';
import type { PdfExportOptions, PdfExportResult } from '../types';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MARGIN = 18;
const yieldToUI = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function pdfFilename(name: string) {
  const clean = name.normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim().replace(/\.pdf$/i, '').replace(/[. ]+$/, '');
  // Most Android filesystems limit a path component to 255 UTF-8 bytes.
  const encoder = new TextEncoder();
  let base = '';
  let bytes = 0;
  for (const char of clean) {
    bytes += encoder.encode(char).length;
    if (bytes > 248) break;
    base += char;
  }
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i.test(base)) base = '_' + base;
  return (base.replace(/[. ]+$/, '') || 'FolioScan') + '.pdf';
}

async function transcode(blob: Blob, quality: number): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(blob);
  const canvas = document.createElement('canvas');
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('無法解讀圖片。'));
      image.src = url;
    });
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法建立畫布。');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0);
    const jpeg = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => result ? resolve(result) : reject(new Error('圖片轉換失敗。')), 'image/jpeg', quality);
    });
    return jpeg.arrayBuffer();
  } finally {
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}

async function embed(pdf: PDFDocument, blob: Blob, quality: number) {
  // Camera/file-provider MIME labels can be missing or inaccurate.
  const signature = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (signature[0] === 0xff && signature[1] === 0xd8) return pdf.embedJpg(await blob.arrayBuffer());
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => signature[i] === byte)) {
    return pdf.embedPng(await blob.arrayBuffer());
  }
  return pdf.embedJpg(await transcode(blob, quality));
}

function drawLabel(page: PDFPage, font: PDFFont, label: string) {
  const scale = Math.min(1, page.getHeight() / 40);
  const size = 10 * scale;
  const radius = 9 * scale;
  const textWidth = font.widthOfTextAtSize(label, size);
  const x = page.getWidth() - 10 * scale - 2 * radius - textWidth;
  const y = 9 * scale;
  // A single filled outline keeps the translucent end caps seam-free.
  page.drawSvgPath(
    'M 0 0 h ' + textWidth + ' a ' + radius + ' ' + radius + ' 0 0 1 0 ' + 2 * radius +
    ' h ' + (-textWidth) + ' a ' + radius + ' ' + radius + ' 0 0 1 0 ' + (-2 * radius) + ' Z',
    { x: x + radius, y: y + 2 * radius, color: rgb(1, 1, 1), opacity: 0.88 },
  );
  page.drawText(label, {
    x: x + radius, y: y + radius - 0.35 * size, font, size, color: rgb(0.12, 0.12, 0.13),
  });
}

export async function exportFolderToPdf(options: PdfExportOptions): Promise<PdfExportResult> {
  const { folder, onProgress, pageSize } = options;
  const pages = [...options.pages].sort((a, b) => a.order - b.order);
  const total = pages.length;
  if (!total) throw new Error('請先加入掃描頁面。');
  const quality = Math.max(0.7, Math.min(0.95, options.quality ?? 0.88));
  onProgress?.({ current: 0, total, phase: 'preparing' });
  await yieldToUI();
  const pdf = await PDFDocument.create();
  pdf.setTitle(folder.name);
  pdf.setCreator('FolioScan');
  let font: PDFFont | undefined;
  for (const [index, record] of pages.entries()) {
    try {
      const image = await embed(pdf, record.processedBlob, quality);
      const { width, height } = image;
      if (!(width > 0 && height > 0)) throw new Error('圖片尺寸無效。');
      const auto = pageSize === 'auto';
      const landscape = width > height;
      const w = auto || !landscape ? A4_WIDTH : A4_HEIGHT;
      const h = auto ? A4_WIDTH * height / width : landscape ? A4_WIDTH : A4_HEIGHT;
      const margin = auto ? 0 : MARGIN;
      const fit = Math.min((w - margin * 2) / width, (h - margin * 2) / height);
      const page = pdf.addPage([w, h]);
      page.drawImage(image, {
        x: (w - width * fit) / 2, y: (h - height * fit) / 2,
        width: width * fit, height: height * fit,
      });
      const label = formatPageLabel(index, total, folder.pageNumberConfig);
      if (folder.pageNumberConfig.burnIntoPdf && label !== null) {
        font ??= await pdf.embedFont(StandardFonts.Helvetica);
        drawLabel(page, font, label);
      }
      // Flush each PNG before decoding the next one to release its raw RGBA channels.
      await image.embed();
    } catch (cause) {
      throw new Error('第 ' + (index + 1) + ' 頁無法匯出，請檢查圖片。', { cause });
    }
    onProgress?.({ current: index + 1, total, phase: 'embedding' });
    if ((index + 1) % 3 === 0) await yieldToUI();
  }
  onProgress?.({ current: total, total, phase: 'finalizing' });
  await yieldToUI();
  const bytes = await pdf.save({ objectsPerTick: 20 });
  // pdf-lib's writer allocates a dedicated, exact-size Uint8Array.
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  return { blob, filename: pdfFilename(folder.name), pageCount: total, sizeBytes: blob.size };
}
