import { useState } from 'react';
import { View } from 'react-native';

import { colors, radius } from '@/lib/theme';

/** Vista previa del documento tal como sale en el PDF, achicada al ancho disponible. */
export function DocPreview({ html, width, height }: { html: string; width: number; height: number }) {
  const [available, setAvailable] = useState(0);
  const scale = available ? Math.min(1, available / width) : 0;
  return (
    <View
      onLayout={(e) => setAvailable(e.nativeEvent.layout.width)}
      style={{ width: '100%', maxWidth: width, alignSelf: 'center', height: height * scale, overflow: 'hidden' }}
    >
      {scale ? (
        <View
          style={{
            width: width * scale,
            height: height * scale,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: colors.border,
            overflow: 'hidden',
            backgroundColor: '#ffffff',
          }}
        >
          <iframe
            title="Vista previa del documento"
            srcDoc={html}
            style={{
              width,
              height,
              border: 0,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              backgroundColor: '#ffffff',
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
