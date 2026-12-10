import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { View } from 'react-native';

import { Button, Row, Txt } from './ui';
import { colors, radius } from '@/lib/theme';

const HEIGHT = 200;

/**
 * Recuadro para firmar con el mouse, el dedo o un lápiz. Al guardar, devuelve
 * la firma como PNG transparente y recortada a lo dibujado.
 */
export function SignaturePad({
  onSave,
  onCancel,
  saving,
}: {
  onSave: (png: Blob) => void;
  onCancel: () => void;
  saving?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [hasInk, setHasInk] = useState(false);

  // Ajusta la resolución del lienzo a la pantalla (nítido en celulares).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(HEIGHT * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#10213a';
    ctx.lineWidth = 2.4;
  }, []);

  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  function down(e: PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    last.current = p;
    const ctx = e.currentTarget.getContext('2d');
    if (!ctx) return;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = '#10213a';
    ctx.fill();
    setHasInk(true);
  }

  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (!last.current) return;
    const ctx = e.currentTarget.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    const prev = last.current;
    const mid = { x: (prev.x + p.x) / 2, y: (prev.y + p.y) / 2 };
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.quadraticCurveTo(prev.x, prev.y, mid.x, mid.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  }

  function up() {
    last.current = null;
  }

  function clear() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    setHasInk(false);
  }

  function save() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    // Recorta al rectángulo donde hay trazo, con un pequeño margen.
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 10) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return;
    const pad = 12;
    minX = Math.max(0, minX - pad);
    minY = Math.max(0, minY - pad);
    maxX = Math.min(width - 1, maxX + pad);
    maxY = Math.min(height - 1, maxY + pad);
    const out = document.createElement('canvas');
    out.width = maxX - minX + 1;
    out.height = maxY - minY + 1;
    out.getContext('2d')?.drawImage(canvas, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    out.toBlob((blob) => blob && onSave(blob), 'image/png');
  }

  return (
    <View style={{ gap: 8 }}>
      <View style={{ borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: '#ffffff', overflow: 'hidden' }}>
        <canvas
          ref={canvasRef}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={up}
          style={{ width: '100%', height: HEIGHT, display: 'block', touchAction: 'none', cursor: 'crosshair' }}
        />
      </View>
      <Txt variant="small">Firmá dentro del recuadro con el mouse, el dedo o un lápiz táctil.</Txt>
      <Row wrap style={{ justifyContent: 'flex-end' }}>
        <Button title="Cancelar" variant="ghost" small onPress={onCancel} />
        <Button title="Borrar" icon="eraser" variant="secondary" small onPress={clear} disabled={!hasInk} />
        <Button title="Guardar firma" icon="check" small onPress={save} disabled={!hasInk} loading={saving} />
      </Row>
    </View>
  );
}
