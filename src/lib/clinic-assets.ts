import * as DocumentPicker from 'expo-document-picker';

import { supabase } from './supabase';

// Firmas y logos: bucket privado clinic-assets, con rutas <clinic_id>/archivo.
// Nunca se pisan ni se borran archivos: cada cambio sube uno nuevo.

export const CLINIC_ASSETS_BUCKET = 'clinic-assets';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export type AssetKind = 'firma' | 'logo';

/** Sube una imagen (firma o logo) y devuelve su ruta en el bucket. */
export async function uploadClinicAsset(
  clinicId: string,
  kind: AssetKind,
  body: Blob | ArrayBuffer,
  contentType: string,
): Promise<{ path?: string; error?: string }> {
  const ext = contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/webp' ? 'webp' : 'png';
  const path = `${clinicId}/${kind}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from(CLINIC_ASSETS_BUCKET).upload(path, body, { contentType, upsert: false });
  return error ? { error: error.message } : { path };
}

/** Abre el selector de imágenes y sube la elegida. {} si se canceló. */
export async function pickAndUploadClinicAsset(
  clinicId: string,
  kind: AssetKind,
): Promise<{ path?: string; error?: string }> {
  const result = await DocumentPicker.getDocumentAsync({ type: IMAGE_TYPES, copyToCacheDirectory: true });
  if (result.canceled) return {};
  const asset = result.assets[0];
  if (asset.size && asset.size > 5 * 1024 * 1024) return { error: 'La imagen pesa más de 5 MB.' };
  const type = asset.mimeType && IMAGE_TYPES.includes(asset.mimeType) ? asset.mimeType : null;
  if (!type) return { error: 'Tiene que ser una imagen PNG, JPG o WEBP.' };
  const body = await fetch(asset.uri).then((r) => r.arrayBuffer());
  return uploadClinicAsset(clinicId, kind, body, type);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('No se pudo leer la imagen'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Descarga una imagen del bucket y la devuelve como data URL, para meterla
 * dentro de los documentos (así el PDF no depende de links que vencen).
 */
export async function clinicAssetDataUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage.from(CLINIC_ASSETS_BUCKET).download(path);
  if (error || !data) return null;
  try {
    return await blobToDataUrl(data);
  } catch {
    return null;
  }
}
