// Aviso de "cambió algo en la base" (llega por Supabase Realtime, ver offline.ts).
// Las pantallas abiertas que usan useQuery se recargan solas al recibirlo.

const listeners = new Set<() => void>();

export function onDataChanged(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyDataChanged() {
  listeners.forEach((l) => l());
}
