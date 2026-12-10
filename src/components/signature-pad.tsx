import { View } from 'react-native';

import { Button, Row, Txt } from './ui';

/**
 * En el celu (app nativa) todavía no se puede dibujar la firma: se sube una
 * foto o imagen de la firma. En la web (también desde el celu) sí se dibuja.
 */
export function SignaturePad({ onCancel }: { onSave: (png: Blob) => void; onCancel: () => void; saving?: boolean }) {
  return (
    <View style={{ gap: 8 }}>
      <Txt variant="small">
        Para dibujar la firma entrá desde el navegador. Desde acá podés subir una foto o imagen de tu firma.
      </Txt>
      <Row style={{ justifyContent: 'flex-end' }}>
        <Button title="Cerrar" variant="ghost" small onPress={onCancel} />
      </Row>
    </View>
  );
}
