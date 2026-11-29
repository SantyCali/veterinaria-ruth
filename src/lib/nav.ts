import { router, type Href } from 'expo-router';

/**
 * Vuelve a la pantalla anterior. Si no hay (por ejemplo, en la web después de
 * recargar o al abrir un link directo), va a `fallback` en vez de quedarse quieto.
 */
export function goBack(fallback: Href = '/') {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
