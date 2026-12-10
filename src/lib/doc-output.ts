// Celular (Android / iOS): el HTML de documents.ts se imprime a PDF con
// expo-print y se comparte con el menú del sistema (WhatsApp, mail, Drive...).
// La versión web está en doc-output.web.ts.

import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

import { PAGES, type DocSpec } from './documents';

/** En el celu no se genera imagen: se comparte el PDF. */
export const canExportImage = false;

export type PreparedDoc = { spec: DocSpec; pdf: string; png: null };

export async function prepareDoc(spec: DocSpec, _opts: { image?: boolean } = {}): Promise<PreparedDoc> {
  const [width, height] = PAGES[spec.format].points;
  const { uri } = await Print.printToFileAsync({ html: spec.printHtml, width, height });
  return { spec, pdf: uri, png: null };
}

async function share(uri: string, title: string) {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Este dispositivo no permite compartir archivos.');
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: title });
}

/** En el celu "descargar" abre el menú para guardarlo o mandarlo. */
export async function savePdf(doc: PreparedDoc) {
  await share(doc.pdf, 'Guardar o compartir PDF');
}

export async function saveImage(_doc: PreparedDoc) {
  throw new Error('En el celu se comparte el PDF.');
}

export async function printDoc(spec: DocSpec) {
  const [width, height] = PAGES[spec.format].points;
  await Print.printAsync({ html: spec.printHtml, width, height });
}

export async function shareDoc(
  doc: PreparedDoc,
  _opts: { as: 'pdf' | 'image'; phone?: string | null; message: string },
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  await share(doc.pdf, 'Enviar documento');
  return 'shared';
}
