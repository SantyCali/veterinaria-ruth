import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { SignaturePad } from '@/components/signature-pad';
import {
  Avatar,
  Button,
  Card,
  Chip,
  ErrorBox,
  Field,
  FormRow,
  Icon,
  initials,
  Input,
  ListItem,
  Row,
  Screen,
  SectionTitle,
  Segmented,
  Txt,
} from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { confirm, toast } from '@/lib/dialogs';
import { roleLabel } from '@/lib/labels';
import { supabase } from '@/lib/supabase';
import { clinicAssetDataUrl, pickAndUploadClinicAsset, uploadClinicAsset } from '@/lib/clinic-assets';
import { colors, radius, space } from '@/lib/theme';
import type { Clinic, Profile, UserRole } from '@/lib/types';
import { useQuery } from '@/lib/use-query';
import { saveBackupFile } from '@/lib/backup-file';
import { fmtDateTime } from '@/lib/dates';
import { getLastError, mirrorAsJson, syncNow, useOffline } from '@/lib/offline';
import { usersOffline } from '@/lib/offline-queries';

export default function ProfileScreen() {
  const { profile, refreshProfile, signOut } = useAuth();
  // Dentro de (app) siempre hay perfil cargado, así que se usa como valor inicial.
  const [firstName, setFirstName] = useState(profile?.first_name ?? '');
  const [lastName, setLastName] = useState(profile?.last_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!profile) return;
    setError(null);
    setSaving(true);
    const { error: err } = await supabase
      .from('profiles')
      .update({ first_name: firstName.trim(), last_name: lastName.trim(), phone: phone.trim() || null })
      .eq('id', profile.id);
    setSaving(false);
    if (err) {
      toast.error('No se pudieron guardar tus datos', err.message);
      return setError(err.message);
    }
    await refreshProfile();
    toast.success('Datos guardados');
  }

  if (!profile) return null;

  return (
    <Screen title="Mi perfil" subtitle="Datos personales y usuarios">
      <Card style={{ gap: space.lg }}>
        <Row gap={space.lg}>
          <Avatar text={initials(profile.first_name, profile.last_name)} size={56} />
          <View>
            <Txt variant="h3">{profile.email}</Txt>
            <Chip label={roleLabel[profile.role]} fg={colors.primary} bg={colors.primarySoft} />
          </View>
        </Row>
        <FormRow>
          <Field label="Nombre">
            <Input value={firstName} onChangeText={setFirstName} />
          </Field>
          <Field label="Apellido">
            <Input value={lastName} onChangeText={setLastName} />
          </Field>
          <Field label="Teléfono">
            <Input value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
          </Field>
        </FormRow>
        {error ? <ErrorBox message={error} /> : null}
        <Row style={{ justifyContent: 'space-between' }}>
          <Button title="Cerrar sesión" icon="logout" variant="ghost" onPress={signOut} />
          <Button title="Guardar" icon="content-save-outline" onPress={save} loading={saving} />
        </Row>
      </Card>

      <ProfessionalCard />

      <ClinicCard />

      <ChangePassword />

      <BackupCard isAdmin={profile.role === 'admin'} />

      {profile.role === 'admin' ? <UsersAdmin myId={profile.id} /> : null}
    </Screen>
  );
}

/** Solo admin: aprobar usuarios nuevos, cambiar rol y activar/desactivar. */
function UsersAdmin({ myId }: { myId: string }) {
  const { data, error, reload } = useQuery<Profile[]>(
    () => supabase.from('profiles').select('*').order('active').order('created_at'),
    [],
    'usuarios',
    usersOffline,
  );

  async function update(p: Profile, changes: Partial<Pick<Profile, 'role' | 'active'>>) {
    if (changes.active === false) {
      const ok = await confirm('Desactivar usuario', `${p.email} ya no va a poder ingresar.`, {
        okText: 'Desactivar',
        danger: true,
      });
      if (!ok) return;
    }
    const { error: err } = await supabase.from('profiles').update(changes).eq('id', p.id);
    if (err) toast.error('No se pudo actualizar el usuario', err.message);
    else if (changes.active === true) toast.success('Usuario activado', `${p.email} ya puede ingresar`);
    else if (changes.active === false) toast.success('Usuario desactivado', p.email);
    else if (changes.role) toast.success('Rol actualizado', `${p.email} ahora es ${roleLabel[changes.role].toLowerCase()}`);
    reload();
  }

  return (
    <Card style={{ gap: space.sm }}>
      <SectionTitle title="Usuarios del sistema" />
      <Txt variant="small">
        Los usuarios nuevos se registran desde la pantalla de ingreso y quedan pendientes hasta que los actives acá.
      </Txt>
      {error ? <ErrorBox message={error} /> : null}
      {data?.map((p) => (
        <View key={p.id} style={{ gap: space.sm, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <ListItem
            left={<Avatar text={initials(p.first_name, p.last_name)} size={36} />}
            title={`${p.first_name} ${p.last_name}`.trim() || p.email}
            subtitle={p.email}
            right={
              p.active ? (
                <Chip label="Activo" fg={colors.success} bg={colors.successSoft} />
              ) : (
                <Chip label="Pendiente / inactivo" fg={colors.warning} bg={colors.warningSoft} />
              )
            }
          />
          {p.id !== myId && (
            <Row wrap>
              <Segmented<UserRole>
                value={p.role}
                onChange={(role) => update(p, { role })}
                options={[
                  { value: 'veterinario', label: 'Veterinario' },
                  { value: 'admin', label: 'Administrador' },
                ]}
              />
              <Button
                title={p.active ? 'Desactivar' : 'Activar'}
                small
                variant={p.active ? 'danger' : 'primary'}
                onPress={() => update(p, { active: !p.active })}
              />
            </Row>
          )}
        </View>
      ))}
    </Card>
  );
}

/** Matrícula, título y firma: salen en las recetas, órdenes e historias clínicas. */
function ProfessionalCard() {
  const { profile, refreshProfile } = useAuth();
  const [title, setTitle] = useState(profile?.professional_title ?? '');
  const [license, setLicense] = useState(profile?.license_number ?? '');
  const [saving, setSaving] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [savingSignature, setSavingSignature] = useState(false);

  const { data: signature, reload: reloadSignature } = useQuery<string | null>(
    async () => ({ data: await clinicAssetDataUrl(profile?.signature_path), error: null }),
    [profile?.signature_path],
  );

  if (!profile) return null;

  async function save() {
    if (!profile) return;
    setSaving(true);
    const { error: err } = await supabase
      .from('profiles')
      .update({ professional_title: title.trim() || null, license_number: license.trim() || null })
      .eq('id', profile.id);
    setSaving(false);
    if (err) return toast.error('No se pudieron guardar los datos profesionales', err.message);
    await refreshProfile();
    toast.success('Datos profesionales guardados');
  }

  async function storeSignature(path: string) {
    if (!profile) return;
    const { error: err } = await supabase.from('profiles').update({ signature_path: path }).eq('id', profile.id);
    if (err) return toast.error('No se pudo guardar la firma', err.message);
    await refreshProfile();
    reloadSignature();
    toast.success('Firma guardada', 'Se va a usar en tus próximas recetas y órdenes.');
  }

  async function saveDrawn(png: Blob) {
    if (!profile?.clinic_id) return;
    setSavingSignature(true);
    const res = await uploadClinicAsset(profile.clinic_id, 'firma', png, 'image/png');
    setSavingSignature(false);
    if (res.error || !res.path) return toast.error('No se pudo subir la firma', res.error);
    setDrawing(false);
    await storeSignature(res.path);
  }

  async function uploadImage() {
    if (!profile?.clinic_id) return;
    setSavingSignature(true);
    const res = await pickAndUploadClinicAsset(profile.clinic_id, 'firma');
    setSavingSignature(false);
    if (res.error) return toast.error('No se pudo subir la firma', res.error);
    if (res.path) await storeSignature(res.path);
  }

  return (
    <Card style={{ gap: space.lg }}>
      <SectionTitle title="Datos profesionales y firma" />
      <Txt variant="small">Salen en el encabezado y al pie de tus recetas, órdenes de estudios e historias clínicas.</Txt>
      <FormRow>
        <Field label="Matrícula" hint="Ej: MP 3452" width={200}>
          <Input value={license} onChangeText={setLicense} placeholder="MP 0000" />
        </Field>
        <Field label="Título y especialidad" hint="Una línea por renglón. Ej: Especialista en clínica de perros y gatos">
          <Input
            value={title}
            onChangeText={setTitle}
            multiline
            placeholder={'M.V. Esp.\nEspecialista en clínica de perros y gatos'}
          />
        </Field>
      </FormRow>
      <Button
        title="Guardar datos profesionales"
        icon="content-save-outline"
        onPress={save}
        loading={saving}
        style={{ alignSelf: 'flex-end' }}
      />

      <View style={{ gap: space.sm }}>
        <Txt variant="label">Firma digitalizada</Txt>
        {drawing ? (
          <SignaturePad onSave={saveDrawn} onCancel={() => setDrawing(false)} saving={savingSignature} />
        ) : (
          <>
            <View style={styles.signatureBox}>
              {signature ? (
                <Image source={{ uri: signature }} style={{ width: '100%', height: 110 }} contentFit="contain" />
              ) : (
                <Txt variant="muted">Todavía no cargaste tu firma.</Txt>
              )}
            </View>
            <Row wrap style={{ justifyContent: 'flex-end' }}>
              <Button title="Subir imagen de la firma" icon="image-outline" variant="secondary" small onPress={uploadImage} loading={savingSignature} />
              <Button title={signature ? 'Volver a firmar' : 'Dibujar firma'} icon="draw" small onPress={() => setDrawing(true)} />
            </Row>
          </>
        )}
      </View>
    </Card>
  );
}

/** Nombre, contacto y logo de la veterinaria: encabezado y pie de los documentos. */
function ClinicCard() {
  const { profile } = useAuth();
  const { data, error, reload } = useQuery<Clinic | null>(
    async () => {
      if (!profile?.clinic_id) return { data: null, error: null };
      const res = await supabase.from('clinics').select('*').eq('id', profile.clinic_id).maybeSingle();
      return { data: (res.data as Clinic | null) ?? null, error: res.error };
    },
    [profile?.clinic_id],
    'clinica',
  );
  const { data: logo } = useQuery<string | null>(
    async () => ({ data: await clinicAssetDataUrl(data?.logo_path), error: null }),
    [data?.logo_path],
  );

  if (error) return <ErrorBox message={error} />;
  if (!data) return null;
  return <ClinicForm key={data.id} clinic={data} logo={logo ?? null} onSaved={reload} />;
}

function ClinicForm({ clinic, logo, onSaved }: { clinic: Clinic; logo: string | null; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: clinic.name ?? '',
    address: clinic.address ?? '',
    phone: clinic.phone ?? '',
    whatsapp: clinic.whatsapp ?? '',
    email: clinic.email ?? '',
    instagram: clinic.instagram ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    setSaving(true);
    const payload = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() || null]));
    const { error: err } = await supabase
      .from('clinics')
      .update({ ...payload, name: form.name.trim() })
      .eq('id', clinic.id);
    setSaving(false);
    if (err) return toast.error('No se pudieron guardar los datos de la veterinaria', err.message);
    toast.success('Datos de la veterinaria guardados');
    onSaved();
  }

  async function uploadLogo() {
    setUploading(true);
    const res = await pickAndUploadClinicAsset(clinic.id, 'logo');
    if (res.path) {
      const { error: err } = await supabase.from('clinics').update({ logo_path: res.path }).eq('id', clinic.id);
      if (err) res.error = err.message;
    }
    setUploading(false);
    if (res.error) return toast.error('No se pudo subir el logo', res.error);
    if (res.path) {
      toast.success('Logo actualizado');
      onSaved();
    }
  }

  return (
    <Card style={{ gap: space.lg }}>
      <SectionTitle title="Datos de la veterinaria" />
      <Txt variant="small">Aparecen en el encabezado y en el pie de las recetas y de los PDF.</Txt>
      <Row gap={space.lg} wrap style={{ alignItems: 'center' }}>
        <View style={styles.logoBox}>
          {logo ? (
            <Image source={{ uri: logo }} style={{ width: 72, height: 72 }} contentFit="contain" />
          ) : (
            <Icon name="image-outline" size={28} />
          )}
        </View>
        <Button title={logo ? 'Cambiar logo' : 'Subir logo'} icon="upload" variant="secondary" small onPress={uploadLogo} loading={uploading} />
      </Row>
      <FormRow>
        <Field label="Nombre de la veterinaria">
          <Input value={form.name} onChangeText={set('name')} placeholder="Ej: Clínica y Visión Veterinaria" />
        </Field>
        <Field label="Dirección">
          <Input value={form.address} onChangeText={set('address')} placeholder="Calle 123, Ciudad" />
        </Field>
      </FormRow>
      <FormRow>
        <Field label="Teléfono">
          <Input value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
        </Field>
        <Field label="WhatsApp">
          <Input value={form.whatsapp} onChangeText={set('whatsapp')} keyboardType="phone-pad" />
        </Field>
        <Field label="Email">
          <Input value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" />
        </Field>
        <Field label="Instagram">
          <Input value={form.instagram} onChangeText={set('instagram')} autoCapitalize="none" placeholder="@usuario" />
        </Field>
      </FormRow>
      <Button title="Guardar datos de la veterinaria" icon="content-save-outline" onPress={save} loading={saving} style={{ alignSelf: 'flex-end' }} />
    </Card>
  );
}

const styles = StyleSheet.create({
  signatureBox: {
    minHeight: 130,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
  },
  logoBox: {
    width: 88,
    height: 88,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
  },
});

/** Cambiar la contraseña del usuario que inició sesión. */
function ChangePassword() {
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
      const msg = /different from the old/i.test(err.message) ? 'La nueva tiene que ser distinta de la actual.' : err.message;
      toast.error('No se pudo cambiar la contraseña', msg);
      return setError(msg);
    }
    setPassword('');
    setRepeat('');
    toast.success('Contraseña actualizada', 'La próxima vez ingresá con la nueva.');
  }

  return (
    <Card style={{ gap: space.lg }}>
      <SectionTitle title="Cambiar contraseña" />
      <FormRow>
        <Field label="Nueva contraseña">
          <Input value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
        </Field>
        <Field label="Repetila">
          <Input value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" onSubmitEditing={save} />
        </Field>
      </FormRow>
      {error ? <ErrorBox message={error} /> : null}
      <Button title="Cambiar contraseña" icon="lock-reset" onPress={save} loading={saving} style={{ alignSelf: 'flex-end' }} />
    </Card>
  );
}

/** Estado de la copia local automática + descarga del respaldo (solo admin). */
function BackupCard({ isAdmin }: { isAdmin: boolean }) {
  const { online, syncing, mirror, lastError } = useOffline();
  const [downloading, setDownloading] = useState(false);

  const counts = mirror
    ? `${mirror.clients.length} clientes · ${mirror.pets.length} mascotas · ${mirror.consultations.length} consultas · ${mirror.appointments.length} turnos`
    : null;

  async function syncManual() {
    const ok = await syncNow();
    if (ok) toast.success('Copia actualizada');
    else toast.error('No se pudo actualizar la copia', getLastError() ?? undefined);
  }

  async function download() {
    const json = mirrorAsJson();
    if (!json || !mirror) return toast.warning('Todavía no hay una copia para descargar');
    setDownloading(true);
    try {
      const stamp = mirror.syncedAt.slice(0, 16).replace(/[:T]/g, '-');
      await saveBackupFile(`veterinaria-backup-${stamp}.json`, json);
      toast.success('Copia descargada', 'Guardala en un lugar seguro: tiene datos personales de los clientes.');
    } catch (e) {
      toast.error('No se pudo descargar la copia', e instanceof Error ? e.message : undefined);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Card style={{ gap: space.md }}>
      <SectionTitle title="Copia de seguridad y modo sin internet" />
      <Txt variant="small">
        La app guarda sola una copia completa en este dispositivo cada 5 minutos. Si se corta internet, podés seguir
        viendo clientes, mascotas, historias clínicas, turnos y agenda. Al cerrar sesión, la copia se borra.
      </Txt>
      <Row wrap gap={space.sm}>
        <Chip
          label={online ? 'Con internet' : 'Sin internet'}
          fg={online ? colors.success : colors.warning}
          bg={online ? colors.successSoft : colors.warningSoft}
          icon={online ? 'wifi' : 'wifi-off'}
        />
        <Chip
          label={syncing ? 'Actualizando copia…' : mirror ? `Última copia: ${fmtDateTime(mirror.syncedAt)}` : 'Sin copia todavía'}
          fg={colors.primary}
          bg={colors.primarySoft}
          icon="database-sync-outline"
        />
      </Row>
      {counts ? <Txt variant="small">{counts}</Txt> : null}
      {lastError && online ? <ErrorBox message={`La última actualización falló: ${lastError}`} /> : null}
      <Row wrap style={{ justifyContent: 'flex-end' }}>
        <Button title="Actualizar ahora" icon="sync" variant="secondary" loading={syncing} disabled={!online} onPress={syncManual} />
        {isAdmin ? (
          <Button title="Descargar copia" icon="download" loading={downloading} disabled={!mirror} onPress={download} />
        ) : null}
      </Row>
    </Card>
  );
}
