// Web: convierte el HTML de documents.ts en PDF o imagen, lo descarga, lo
// imprime o lo comparte. La versión del celu está en doc-output.ts.
//
// El HTML se dibuja dentro de un iframe invisible (así sus estilos no se mezclan
// con los de la app) usando html2canvas, y el PDF se arma con jsPDF cortando las
// hojas entre bloques (.blk) para no partir una línea de texto al medio.

import { pageCssHeight, PAGES, type DocSpec } from './documents';
import { openWhatsApp } from './whatsapp';

export const canExportImage = true;

/** Documento ya generado, listo para descargar o compartir al instante. */
export type PreparedDoc = { spec: DocSpec; pdf: Blob; png: Blob | null };

/** Resolución del dibujo: unos 2000 px de ancho, nítido al imprimir. */
const scaleFor = (cssWidth: number) => Math.min(4, 2000 / cssWidth);

function waitForImages(doc: Document) {
  return Promise.all(
    Array.from(doc.images).map((img) =>
      img.complete
        ? null
        : new Promise((resolve) => {
            img.addEventListener('load', resolve);
            img.addEventListener('error', resolve);
          }),
    ),
  );
}

async function mountFrame(html: string, cssWidth: number) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = `position:fixed;left:-${cssWidth + 200}px;top:0;width:${cssWidth}px;height:1200px;border:0;`;
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc) {
    iframe.remove();
    throw new Error('No se pudo preparar el documento');
  }
  doc.open();
  doc.write(html);
  doc.close();
  await waitForImages(doc);
  await doc.fonts?.ready;
  const height = Math.ceil(doc.body.scrollHeight);
  iframe.style.height = `${height}px`;
  return { iframe, doc, height };
}

async function render(spec: DocSpec) {
  const { cssWidth } = PAGES[spec.format];
  const { iframe, doc, height } = await mountFrame(spec.html, cssWidth);
  try {
    // Posibles cortes de hoja: el comienzo de cada bloque.
    const tops = Array.from(doc.querySelectorAll('.blk'))
      .map((el) => Math.floor((el as HTMLElement).getBoundingClientRect().top))
      .filter((t) => t > 0)
      .sort((a, b) => a - b);
    const { default: html2canvas } = await import('html2canvas');
    const canvas = await html2canvas(doc.body, {
      scale: scaleFor(cssWidth),
      backgroundColor: '#ffffff',
      width: cssWidth,
      height,
      windowWidth: cssWidth,
      windowHeight: height,
      logging: false,
      useCORS: true,
    });
    return { canvas, tops, height };
  } finally {
    iframe.remove();
  }
}

/** Dónde cortar cada hoja (en px CSS), sin partir bloques si se puede. */
function pageCuts(total: number, pageHeight: number, tops: number[]) {
  const cuts = [0];
  let start = 0;
  while (total - start > pageHeight + 1) {
    const limit = start + pageHeight;
    const candidates = tops.filter((t) => t > start + pageHeight * 0.4 && t <= limit);
    const cut = candidates.length ? candidates[candidates.length - 1] : limit;
    cuts.push(cut);
    start = cut;
  }
  return cuts;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo generar la imagen'))), type, quality),
  );

async function buildPdf(spec: DocSpec, canvas: HTMLCanvasElement, tops: number[], height: number) {
  const { jsPDF } = await import('jspdf');
  const page = PAGES[spec.format];
  const pxPerMm = page.cssWidth / page.widthMm;
  const contentHeightMm = page.heightMm - spec.marginMm * 2;
  const pageHeightPx = spec.marginMm ? contentHeightMm * pxPerMm : pageCssHeight(spec.format);
  const cuts = pageCuts(height, pageHeightPx, tops);
  const scale = canvas.width / page.cssWidth;

  const pdf = new jsPDF({ unit: 'mm', format: spec.format, orientation: 'portrait', compress: true });
  cuts.forEach((from, i) => {
    const to = cuts[i + 1] ?? height;
    const slice = document.createElement('canvas');
    slice.width = canvas.width;
    slice.height = Math.max(1, Math.round((to - from) * scale));
    const ctx = slice.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, slice.width, slice.height);
    ctx.drawImage(canvas, 0, Math.round(from * scale), canvas.width, slice.height, 0, 0, slice.width, slice.height);
    if (i > 0) pdf.addPage(spec.format, 'portrait');
    pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG', 0, spec.marginMm, page.widthMm, (to - from) / pxPerMm, undefined, 'FAST');
    if (spec.footer || cuts.length > 1) {
      pdf.setFontSize(7.5);
      pdf.setTextColor(120, 128, 140);
      const text = [spec.footer, cuts.length > 1 ? `Página ${i + 1} de ${cuts.length}` : null].filter(Boolean).join('  ·  ');
      pdf.text(text, page.widthMm / 2, page.heightMm - Math.max(4, spec.marginMm / 2.5), { align: 'center' });
    }
  });
  return pdf.output('blob');
}

/** Genera el PDF (y la imagen, si se pide) de una vez, para usarlos al instante. */
export async function prepareDoc(spec: DocSpec, opts: { image?: boolean } = {}): Promise<PreparedDoc> {
  const { canvas, tops, height } = await render(spec);
  const [pdf, png] = await Promise.all([
    buildPdf(spec, canvas, tops, height),
    opts.image ? toBlob(canvas, 'image/png') : Promise.resolve(null),
  ]);
  return { spec, pdf, png };
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function savePdf(doc: PreparedDoc) {
  download(doc.pdf, `${doc.spec.fileName}.pdf`);
}

export async function saveImage(doc: PreparedDoc) {
  if (!doc.png) throw new Error('La imagen no está lista');
  download(doc.png, `${doc.spec.fileName}.png`);
}

/** Abre el cuadro de impresión del navegador (también permite "Guardar como PDF"). */
export async function printDoc(spec: DocSpec) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    throw new Error('No se pudo abrir la impresión');
  }
  doc.open();
  doc.write(spec.printHtml);
  doc.close();
  await waitForImages(doc);
  win.focus();
  win.print();
  setTimeout(() => iframe.remove(), 60_000);
}

/**
 * Comparte el documento. En el celu abre el menú "Compartir" del sistema (con
 * WhatsApp entre las opciones). En la PC, donde los navegadores no pueden
 * adjuntar archivos a WhatsApp, descarga el archivo y abre el chat con el
 * mensaje escrito, para adjuntarlo con un clic.
 */
export async function shareDoc(
  doc: PreparedDoc,
  opts: { as: 'pdf' | 'image'; phone?: string | null; message: string },
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = opts.as === 'pdf' ? doc.pdf : doc.png;
  if (!blob) throw new Error('La imagen no está lista');
  const fileName = `${doc.spec.fileName}.${opts.as === 'pdf' ? 'pdf' : 'png'}`;
  const file = new File([blob], fileName, { type: blob.type || (opts.as === 'pdf' ? 'application/pdf' : 'image/png') });

  const touch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: opts.message });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      // Si el navegador no dejó compartir, se sigue con la descarga.
    }
  }
  download(blob, fileName);
  await openWhatsApp(opts.phone, opts.message);
  return 'downloaded';
}
