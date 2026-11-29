import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';

import { FadeIn } from '@/components/motion';
import { Button, ErrorBox, Field, Icon, Input, Txt } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { toast } from '@/lib/dialogs';
import { supabase } from '@/lib/supabase';
import { colors, radius, space } from '@/lib/theme';

/** Pantalla a la que llega el link de "Olvidé mi contraseña": elegir la clave nueva. */
export function NewPasswordScreen() {
  const { session, finishRecovery, signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    if (password.length < 6) return setError('La contraseña tiene que tener al menos 6 caracteres.');
    if (password !== repeat) return setError('Las contraseñas no coinciden.');
    setSaving(true);
    const { error: err } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (err) {
      const msg = /different from the old/i.test(err.message) ? 'La nueva tiene que ser distinta de la anterior.' : err.message;
      toast.error('No se pudo cambiar la contraseña', msg);
      return setError(msg);
    }
    toast.success('Contraseña actualizada', 'Ya podés usar la nueva.');
    finishRecovery();
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <FadeIn distance={20} duration={420} style={{ width: '100%', maxWidth: 420 }}>
          <View style={styles.card}>
            <View style={styles.logo}>
              <Icon name="lock-reset" size={32} color={colors.primaryText} />
            </View>
            <View style={{ alignItems: 'center', gap: 4 }}>
              <Txt variant="h2">Elegí tu nueva contraseña</Txt>
              <Txt variant="muted" style={{ textAlign: 'center' }}>
                {session?.user.email ?? ''}
              </Txt>
            </View>
            <Field label="Nueva contraseña" required>
              <Input value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
            </Field>
            <Field label="Repetila" required>
              <Input value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" onSubmitEditing={save} />
            </Field>
            {error ? <ErrorBox message={error} /> : null}
            <Button title="Guardar contraseña" onPress={save} loading={saving} variant="accent" />
            <Button title="Cancelar" variant="ghost" onPress={signOut} />
          </View>
        </FadeIn>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: space.lg,
    backgroundColor: colors.background,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    gap: space.lg,
    padding: space.xl,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  logo: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
