import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { PetAvatar } from '@/components/pet-avatar';
import { APPOINTMENT_SELECT, AppointmentRow } from '@/components/rows';
import {
  Avatar,
  Button,
  Card,
  Chip,
  EmptyState,
  DateInput,
  ErrorBox,
  Field,
  FormRow,
  Icon,
  IconButton,
  initials,
  Input,
  ListItem,
  Row,
  Screen,
  SectionTitle,
  Segmented,
  Txt,
} from '@/components/ui';
import { fmtAge, fmtDate, fmtDateTime, inputToDbDate, toDbDate } from '@/lib/dates';
import { useAuth } from '@/lib/auth';
import { confirm, toast } from '@/lib/dialogs';
import { prepareDoc, savePdf, shareDoc } from '@/lib/doc-output';
import { historyDoc, loadDocContext, prescriptionSummary } from '@/lib/documents';
import { goBack } from '@/lib/nav';
import { fmtSize, openPetFile, pickAndUploadPetFile, pickAndUploadPetPhoto } from '@/lib/files';
import {
  fileCategoryLabel,
  fileCategoryOptions,
  petStatus,
  sexLabel,
  speciesLabel,
} from '@/lib/labels';
import { supabase } from '@/lib/supabase';
import { colors, fonts, radius, space } from '@/lib/theme';
import type {
  AppointmentFull,
  ConsultationFull,
  FileCategory,
  PetFile,
  PetOwnerHistory,
  PetStatus,
  PetWithClient,
  Prescription,
  Treatment,
  Vaccination,
} from '@/lib/types';
import { useQuery } from '@/lib/use-query';
import { petDetailOffline } from '@/lib/offline-queries';
import { latestPerVaccine, vaccineState, vaccineStateTone, vaccineSummary } from '@/lib/vaccines';

type Tab = 'historia' | 'recetas' | 'tratamientos' | 'vacunas' | 'estudios' | 'turnos' | 'duenos';

type Detail = {
  pet: PetWithClient;
  consultations: ConsultationFull[];
  treatments: Treatment[];
  vaccinations: Vaccination[];
  files: PetFile[];
  appointments: AppointmentFull[];
  owners: PetOwnerHistory[];
  prescriptions: Prescription[];
};

export default function PetProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [tab, setTab] = useState<Tab>('historia');
  const [category, setCategory] = useState<FileCategory>('radiografia');
  const [uploading, setUploading] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [fileDescription, setFileDescription] = useState('');
  const [studyDate, setStudyDate] = useState('');
  const [historyBusy, setHistoryBusy] = useState<'pdf' | 'share' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { profile } = useAuth();

  const { data, loading, error, reload } = useQuery<Detail>(async () => {
    const [pet, cons, trt, vacs, files, appts, owners, rx] = await Promise.all([
      supabase.from('pets').select('*, client:clients(id, first_name, last_name, phone, email, address)').eq('id', id).single(),
      supabase
        .from('consultations')
        .select('*, vet:profiles!consultations_vet_id_fkey(id, first_name, last_name)')
        .eq('pet_id', id)
        .order('consulted_at', { ascending: false }),
      supabase.from('treatments').select('*').eq('pet_id', id).order('start_date', { ascending: false, nullsFirst: false }),
      supabase.from('vaccinations').select('*').eq('pet_id', id).eq('active', true).order('applied_on', { ascending: false }),
      supabase.from('pet_files').select('*').eq('pet_id', id).eq('active', true).order('created_at', { ascending: false }),
      supabase.from('appointments').select(APPOINTMENT_SELECT).eq('pet_id', id).order('starts_at', { ascending: false }),
      supabase
        .from('pet_owner_history')
        .select('*, client:clients(id, first_name, last_name)')
        .eq('pet_id', id)
        .order('started_at', { ascending: false }),
      supabase
        .from('prescriptions')
        .select('*')
        .eq('pet_id', id)
        .eq('active', true)
        .order('issued_on', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);
    const err =
      pet.error ?? cons.error ?? trt.error ?? vacs.error ?? files.error ?? appts.error ?? owners.error ?? rx.error;
    return {
      error: err,
      data: err
        ? null
        : {
            pet: pet.data as PetWithClient,
            consultations: cons.data as ConsultationFull[],
            treatments: trt.data as Treatment[],
            vaccinations: vacs.data as Vaccination[],
            files: files.data as PetFile[],
            appointments: appts.data as AppointmentFull[],
            owners: owners.data as PetOwnerHistory[],
            prescriptions: rx.data as Prescription[],
          },
    };
  }, [id], 'mascota', (m) => petDetailOffline(m, id));

  async function changeStatus(status: PetStatus) {
    if (!data || status === data.pet.status) return;
    const messages: Record<PetStatus, string> = {
      activa: 'La mascota vuelve a estar activa.',
      inactiva: 'La mascota queda inactiva. Su historia clínica se conserva.',
      fallecida:
        'Se registra el fallecimiento con fecha de hoy. Su ficha, consultas, tratamientos y estudios se conservan para futuras consultas.',
    };
    const ok = await confirm('Cambiar estado', messages[status], {
      okText: 'Confirmar',
      danger: status !== 'activa',
    });
    if (!ok) return;
    const { error: err } = await supabase
      .from('pets')
      .update({ status, deceased_at: status === 'fallecida' ? toDbDate(new Date()) : null })
      .eq('id', id);
    if (err) toast.error('No se pudo cambiar el estado', err.message);
    else toast.success(`${data.pet.name} ahora está ${petStatus[status].label.toLowerCase()}`);
    reload();
  }

  async function upload() {
    let studyDb: string | null = null;
    if (studyDate.trim()) {
      studyDb = inputToDbDate(studyDate);
      if (!studyDb) return toast.warning('Revisá la fecha del estudio', 'Tiene que ser DD/MM/AAAA.');
    }
    setUploading(true);
    const res = await pickAndUploadPetFile({ petId: id, category, description: fileDescription, studyDate: studyDb });
    setUploading(false);
    if (res.error) toast.error('No se pudo subir el archivo', res.error);
    else if (res.uploaded) {
      toast.success('Archivo subido', res.uploaded);
      setFileDescription('');
      setStudyDate('');
    }
    reload();
  }

  async function changePhoto() {
    setUploadingPhoto(true);
    const res = await pickAndUploadPetPhoto(id);
    setUploadingPhoto(false);
    if (res.error) toast.error('No se pudo cambiar la foto', res.error);
    else if (res.path) toast.success('Foto actualizada');
    reload();
  }

  async function open(file: PetFile) {
    const err = await openPetFile(file.storage_path);
    if (err) toast.error('No se pudo abrir el archivo', err);
  }

  /** Historia clínica completa en PDF: descargar (un clic) o compartir. */
  async function exportHistory(mode: 'pdf' | 'share') {
    if (!data || !profile) return;
    setHistoryBusy(mode);
    try {
      const ctx = await loadDocContext(profile);
      const doc = await prepareDoc(historyDoc(data, ctx));
      if (mode === 'pdf') {
        await savePdf(doc);
        if (Platform.OS === 'web') toast.success('Historia clínica descargada', `${doc.spec.fileName}.pdf`);
      } else {
        const result = await shareDoc(doc, {
          as: 'pdf',
          phone: null,
          message: `Te comparto la historia clínica de ${data.pet.name}.`,
        });
        if (result === 'downloaded')
          toast.info('Se abrió WhatsApp', 'El PDF se descargó: elegí el contacto y adjuntalo con el clip 📎.');
      }
    } catch (e) {
      toast.error('No se pudo generar la historia clínica', e instanceof Error ? e.message : undefined);
    } finally {
      setHistoryBusy(null);
    }
  }

  async function removeFile(file: PetFile) {
    const ok = await confirm(
      'Eliminar estudio',
      `Se va a eliminar el archivo "${file.file_name}" de la ficha. El resto de la historia clínica no cambia.`,
      { okText: 'Confirmar eliminación', cancelText: 'Cancelar', danger: true },
    );
    if (!ok) return;
    const { error: err } = await supabase.from('pet_files').update({ active: false }).eq('id', file.id);
    if (err) toast.error('No se pudo eliminar el archivo', err.message);
    else toast.success('Estudio eliminado', file.file_name);
    reload();
  }

  async function removePet() {
    if (!data) return;
    const { pet: p, consultations: c, treatments: t, files: f, vaccinations: v, prescriptions: rx } = data;
    const records = [
      c.length ? `${c.length} consulta${c.length > 1 ? 's' : ''}` : null,
      t.length ? `${t.length} tratamiento${t.length > 1 ? 's' : ''}` : null,
      v.length ? `${v.length} vacuna${v.length > 1 ? 's' : ''}` : null,
      f.length ? `${f.length} estudio${f.length > 1 ? 's' : ''}` : null,
      rx.length ? `${rx.length} receta${rx.length > 1 ? 's u órdenes' : ' u orden'}` : null,
    ].filter(Boolean);
    const owner = p.client ? `${p.client.first_name} ${p.client.last_name}` : null;
    const ok = await confirm(
      `Eliminar a ${p.name}`,
      [
        `${p.name} se va a quitar del sistema: deja de aparecer en las listas, en el buscador y en la agenda.`,
        owner ? `${owner} y sus otras mascotas no cambian.` : null,
        records.length
          ? `Atención: tiene ${records.join(', ')}, que también van a dejar de verse. Si la mascota es real y solo dejó de venir, usá el estado "Inactiva".`
          : null,
        'Usalo para mascotas cargadas por error o duplicadas.',
      ]
        .filter(Boolean)
        .join('\n\n'),
      { okText: 'Confirmar eliminación', cancelText: 'Cancelar', danger: true },
    );
    if (!ok) return;
    setDeleting(true);
    const { data: cancelled, error: err } = await supabase.rpc('delete_pet', { p_pet_id: p.id });
    setDeleting(false);
    if (err) return toast.error('No se pudo eliminar la mascota', err.message);
    toast.success(
      `${p.name} se eliminó del sistema`,
      cancelled ? `Se cancelaron ${cancelled} turno${cancelled > 1 ? 's' : ''} pendiente${cancelled > 1 ? 's' : ''}.` : undefined,
    );
    goBack('/mascotas');
  }

  if (loading && !data) return <Screen title="Mascota" back loading />;
  if (error || !data) return <Screen title="Mascota" back><ErrorBox message={error ?? 'No encontrada'} /></Screen>;

  const { pet, consultations, treatments, vaccinations, files, appointments, owners, prescriptions } = data;
  const st = petStatus[pet.status];
  const deceased = pet.status === 'fallecida';
  const nextAppt = [...appointments]
    .filter((a) => a.status === 'pendiente' && new Date(a.starts_at) > new Date())
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  const lastWeight = consultations.find((c) => c.weight_kg)?.weight_kg;

  const tabs: { value: Tab; label: string }[] = [
    { value: 'historia', label: `Historia clínica (${consultations.length})` },
    { value: 'recetas', label: `Recetas y órdenes (${prescriptions.length})` },
    { value: 'tratamientos', label: `Tratamientos (${treatments.length})` },
    { value: 'vacunas', label: `Vacunas (${vaccinations.length})` },
    { value: 'estudios', label: `Estudios (${files.length})` },
    { value: 'turnos', label: `Turnos (${appointments.length})` },
    { value: 'duenos', label: 'Dueños' },
  ];

  return (
    <Screen
      title={pet.name}
      subtitle="Perfil de mascota"
      back
      actions={
        <>
          <Button
            title="Imprimir historial clínico"
            icon="printer-outline"
            onPress={() => exportHistory('pdf')}
            loading={historyBusy === 'pdf'}
            disabled={!!historyBusy}
          />
          <Button
            title="Compartir"
            icon="share-variant-outline"
            variant="secondary"
            onPress={() => exportHistory('share')}
            loading={historyBusy === 'share'}
            disabled={!!historyBusy}
          />
        </>
      }
    >
      {/* Encabezado */}
      <Card style={{ gap: space.lg }}>
        <Row wrap gap={space.lg} style={{ alignItems: 'flex-start' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={pet.photo_path ? 'Cambiar foto' : 'Agregar foto'}
            onPress={changePhoto}
            disabled={uploadingPhoto}
            style={styles.photo}
          >
            <PetAvatar path={pet.photo_path} species={pet.species} size={88} />
            <View style={styles.photoBadge}>
              <Icon name={uploadingPhoto ? 'loading' : 'camera'} size={14} color={colors.primaryText} />
            </View>
          </Pressable>
          <View style={{ flex: 1, minWidth: 240, gap: space.sm }}>
            <Row wrap gap={space.sm}>
              <Txt variant="h2">{pet.name}</Txt>
              <Chip label={st.label} fg={st.fg} bg={st.bg} icon={deceased ? 'flower-outline' : undefined} />
            </Row>
            <Txt>
              {[speciesLabel[pet.species], pet.breed, fmtAge(pet.birth_date)].filter(Boolean).join(' · ')}
            </Txt>
            <Txt variant="small">
              {[
                pet.sex ? sexLabel[pet.sex] : null,
                pet.sterilized ? 'Esterilizado/a' : 'No esterilizado/a',
                pet.birth_date ? `Nac. ${fmtDate(pet.birth_date)}` : null,
                pet.microchip ? `Chip ${pet.microchip}` : null,
                deceased && pet.deceased_at ? `Falleció el ${fmtDate(pet.deceased_at)}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Txt>
            <Row wrap gap={space.sm}>
              <MiniStat label="Último peso" value={lastWeight ? `${lastWeight} kg` : '—'} />
              <MiniStat label="Próximo turno" value={nextAppt ? fmtDateTime(nextAppt.starts_at) : '—'} />
              <MiniStat label="Consultas" value={String(consultations.length)} />
              <MiniStat label="Vacunas" value={vaccineSummary(vaccinations)} />
            </Row>
          </View>

          <View style={{ gap: space.sm, minWidth: 220, flex: 1, maxWidth: 340 }}>
            {!deceased && (
              <Row wrap>
                <Button
                  title="Nueva consulta"
                  icon="stethoscope"
                  variant="accent"
                  onPress={() => router.push({ pathname: '/consultas/form', params: { petId: id } })}
                />
                <Button
                  title="Agendar turno"
                  icon="calendar-plus"
                  variant="secondary"
                  onPress={() => router.push({ pathname: '/turnos/form', params: { petId: id } })}
                />
                <Button
                  title="Receta"
                  icon="prescription"
                  variant="secondary"
                  onPress={() => router.push({ pathname: '/recetas/form', params: { petId: id, kind: 'receta' } })}
                />
                <Button
                  title="Orden de estudios"
                  icon="file-document-edit-outline"
                  variant="secondary"
                  onPress={() => router.push({ pathname: '/recetas/form', params: { petId: id, kind: 'orden' } })}
                />
              </Row>
            )}
            <Pressable
              onPress={() => pet.client && router.push(`/clientes/${pet.client.id}`)}
              disabled={!pet.client}
              style={styles.owner}
            >
              <Txt variant="label">Tutor a cargo</Txt>
              {pet.client ? (
                <Row>
                  <Avatar text={initials(pet.client.first_name, pet.client.last_name)} size={36} />
                  <View style={{ flex: 1 }}>
                    <Txt variant="bodyStrong">{`${pet.client.first_name} ${pet.client.last_name}`}</Txt>
                    {pet.client.phone ? <Txt variant="small">{pet.client.phone}</Txt> : null}
                  </View>
                  <Icon name="chevron-right" />
                </Row>
              ) : (
                <Txt variant="muted">Sin dueño</Txt>
              )}
            </Pressable>
            <Button
              title="Editar / cambiar dueño"
              icon="pencil-outline"
              variant="ghost"
              small
              onPress={() => router.push({ pathname: '/mascotas/form', params: { id } })}
            />
          </View>
        </Row>

        {pet.allergies ? (
          <View style={styles.alert}>
            <Icon name="alert-outline" color={colors.accent} />
            <View style={{ flex: 1 }}>
              <Txt variant="label" style={{ color: colors.accent }}>
                Alerta médica
              </Txt>
              <Txt>{pet.allergies}</Txt>
            </View>
          </View>
        ) : null}
        {pet.notes ? <Txt variant="muted">{pet.notes}</Txt> : null}

        <View style={{ gap: 6 }}>
          <Txt variant="label">Estado</Txt>
          <Segmented<PetStatus>
            value={pet.status}
            onChange={changeStatus}
            options={[
              { value: 'activa', label: 'Activa' },
              { value: 'inactiva', label: 'Inactiva' },
              { value: 'fallecida', label: 'Fallecida' },
            ]}
          />
        </View>
        <Button
          title="Eliminar mascota"
          icon="trash-can-outline"
          variant="danger"
          small
          onPress={removePet}
          loading={deleting}
          style={{ alignSelf: 'flex-end' }}
        />
      </Card>

      <Segmented value={tab} onChange={setTab} options={tabs} />

      {/* Historia clínica */}
      {tab === 'historia' && (
        <View style={{ gap: space.md }}>
          {consultations.length === 0 ? (
            <Card>
              <EmptyState icon="stethoscope" text="Todavía no hay consultas registradas." />
            </Card>
          ) : null}
          {consultations.map((c) => (
            <ConsultationCard key={c.id} c={c} petId={id} treatments={treatments.filter((t) => t.consultation_id === c.id)} files={files.filter((f) => f.consultation_id === c.id)} onOpenFile={open} />
          ))}
        </View>
      )}

      {/* Recetas y órdenes */}
      {tab === 'recetas' && (
        <Card style={{ gap: space.sm }}>
          <SectionTitle
            title="Recetas y órdenes de estudios"
            action={
              <Row wrap gap={space.xs}>
                <Button
                  title="Receta"
                  icon="plus"
                  variant="ghost"
                  small
                  onPress={() => router.push({ pathname: '/recetas/form', params: { petId: id, kind: 'receta' } })}
                />
                <Button
                  title="Orden"
                  icon="plus"
                  variant="ghost"
                  small
                  onPress={() => router.push({ pathname: '/recetas/form', params: { petId: id, kind: 'orden' } })}
                />
              </Row>
            }
          />
          {prescriptions.length === 0 ? <EmptyState icon="prescription" text="Todavía no hay recetas ni órdenes." /> : null}
          {prescriptions.map((p) => (
            <ListItem
              key={p.id}
              left={<Avatar icon={p.kind === 'receta' ? 'prescription' : 'file-document-edit-outline'} size={36} />}
              title={`${p.kind === 'receta' ? 'Receta' : 'Orden de estudios'} · ${fmtDate(p.issued_on)}`}
              subtitle={[prescriptionSummary(p), p.diagnosis].filter(Boolean).join(' · ')}
              right={<Icon name="chevron-right" />}
              onPress={() => router.push(`/recetas/${p.id}`)}
            />
          ))}
        </Card>
      )}

      {/* Tratamientos */}
      {tab === 'tratamientos' && (
        <Card style={{ gap: space.sm }}>
          <SectionTitle
            title="Tratamientos y medicamentos"
            action={
              <Button
                title="Nuevo tratamiento"
                icon="plus"
                variant="ghost"
                small
                onPress={() => router.push({ pathname: '/tratamientos/form', params: { petId: id } })}
              />
            }
          />
          {treatments.length === 0 ? <EmptyState icon="pill" text="Sin tratamientos registrados." /> : null}
          {treatments.map((t) => (
            <TreatmentLine key={t.id} t={t} />
          ))}
        </Card>
      )}

      {/* Vacunas */}
      {tab === 'vacunas' && (
        <Card style={{ gap: space.sm }}>
          <SectionTitle
            title="Plan de vacunas"
            action={
              !deceased ? (
                <Button
                  title="Registrar vacuna"
                  icon="needle"
                  variant="ghost"
                  small
                  onPress={() => router.push({ pathname: '/vacunas/form', params: { petId: id } })}
                />
              ) : undefined
            }
          />
          {vaccinations.length === 0 ? <EmptyState icon="needle" text="Sin vacunas registradas." /> : null}
          {vaccinations.map((v) => (
            <VaccineLine key={v.id} v={v} isLatest={latestPerVaccine(vaccinations).some((l) => l.id === v.id)} />
          ))}
        </Card>
      )}

      {/* Estudios */}
      {tab === 'estudios' && (
        <Card style={{ gap: space.md }}>
          <SectionTitle title="Estudios y archivos" />
          <View style={{ gap: space.sm }}>
            <Txt variant="small">Tipo de estudio a subir:</Txt>
            <Segmented value={category} onChange={setCategory} options={fileCategoryOptions} />
            <FormRow>
              <Field label="Descripción">
                <Input value={fileDescription} onChangeText={setFileDescription} placeholder="Ej: placa de tórax, perfil renal" />
              </Field>
              <Field label="Fecha del estudio" width={190}>
                <DateInput value={studyDate} onChangeText={setStudyDate} />
              </Field>
            </FormRow>
            <Button
              title="Subir archivo (PDF, Excel o imagen)"
              icon="upload"
              variant="secondary"
              loading={uploading}
              onPress={upload}
              style={{ alignSelf: 'flex-start' }}
            />
          </View>
          {files.length === 0 ? <EmptyState icon="file-document-outline" text="Sin estudios cargados." /> : null}
          {files.map((f) => (
            <FileLine key={f.id} f={f} onPress={() => open(f)} onDelete={() => removeFile(f)} />
          ))}
        </Card>
      )}

      {/* Turnos */}
      {tab === 'turnos' && (
        <Card style={{ gap: space.sm }}>
          <SectionTitle title="Turnos" />
          {appointments.length === 0 ? <EmptyState icon="calendar-blank" text="Sin turnos." /> : null}
          {appointments.map((a) => (
            <AppointmentRow key={a.id} appt={a} showDate onPress={() => router.push({ pathname: '/turnos', params: { turno: a.id } })} />
          ))}
        </Card>
      )}

      {/* Dueños */}
      {tab === 'duenos' && (
        <Card style={{ gap: 2 }}>
          <SectionTitle title="Historial de dueños" />
          {owners.map((o) => (
            <ListItem
              key={o.id}
              left={<Avatar icon={o.client ? 'account' : 'home-heart'} size={36} />}
              title={o.client ? `${o.client.first_name} ${o.client.last_name}` : o.client_id ? 'Cliente eliminado' : 'Sin dueño'}
              subtitle={`Desde ${fmtDate(new Date(o.started_at))}${o.ended_at ? ` hasta ${fmtDate(new Date(o.ended_at))}` : ' · actual'}`}
              onPress={o.client ? () => router.push(`/clientes/${o.client!.id}`) : undefined}
            />
          ))}
        </Card>
      )}
    </Screen>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.mini}>
      <Txt variant="label">{label}</Txt>
      <Txt variant="bodyStrong">{value}</Txt>
    </View>
  );
}

const CONSULT_FIELDS: { key: keyof ConsultationFull; label: string }[] = [
  { key: 'symptoms', label: 'Síntomas' },
  { key: 'diagnosis', label: 'Diagnóstico' },
  { key: 'treatment', label: 'Tratamiento indicado' },
  { key: 'medications', label: 'Medicamentos recetados' },
  { key: 'observations', label: 'Observaciones' },
  { key: 'studies', label: 'Estudios realizados' },
  { key: 'study_results', label: 'Resultados de estudios' },
  { key: 'evolution', label: 'Evolución' },
];

function ConsultationCard({
  c,
  petId,
  treatments,
  files,
  onOpenFile,
}: {
  c: ConsultationFull;
  petId: string;
  treatments: Treatment[];
  files: PetFile[];
  onOpenFile: (f: PetFile) => void;
}) {
  return (
    <Card style={{ gap: space.sm, borderLeftWidth: 4, borderLeftColor: colors.primary }}>
      <Row wrap style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1, minWidth: 200 }}>
          <Txt variant="h3">{c.reason}</Txt>
          <Txt variant="small">
            {fmtDateTime(c.consulted_at)}
            {c.vet ? ` · Atendió: ${c.vet.first_name} ${c.vet.last_name}` : ''}
            {c.weight_kg ? ` · Peso: ${c.weight_kg} kg` : ''}
          </Txt>
        </View>
        <Row>
          <Button
            title="Tratamiento"
            icon="pill"
            variant="ghost"
            small
            onPress={() => router.push({ pathname: '/tratamientos/form', params: { petId, consultationId: c.id } })}
          />
          <Button
            title="Receta"
            icon="prescription"
            variant="ghost"
            small
            onPress={() => router.push({ pathname: '/recetas/form', params: { petId, consultationId: c.id, kind: 'receta' } })}
          />
          <Button
            title="Orden"
            icon="file-document-edit-outline"
            variant="ghost"
            small
            onPress={() => router.push({ pathname: '/recetas/form', params: { petId, consultationId: c.id, kind: 'orden' } })}
          />
          <Button
            title="Editar"
            icon="pencil-outline"
            variant="ghost"
            small
            onPress={() => router.push({ pathname: '/consultas/form', params: { id: c.id, petId } })}
          />
        </Row>
      </Row>
      <View style={styles.consultBody}>
        {CONSULT_FIELDS.map(({ key, label }) =>
          c[key] ? (
            <Txt key={key}>
              <Txt style={{ fontFamily: fonts.semibold }}>{label}: </Txt>
              {String(c[key])}
            </Txt>
          ) : null,
        )}
        {CONSULT_FIELDS.every(({ key }) => !c[key]) ? <Txt variant="muted">Sin detalles cargados.</Txt> : null}
      </View>
      {treatments.map((t) => (
        <TreatmentLine key={t.id} t={t} />
      ))}
      {files.map((f) => (
        <FileLine key={f.id} f={f} onPress={() => onOpenFile(f)} />
      ))}
    </Card>
  );
}

function VaccineLine({ v, isLatest }: { v: Vaccination; isLatest: boolean }) {
  // Solo la aplicación más reciente de cada vacuna define si está al día.
  const tone = isLatest ? vaccineStateTone[vaccineState(v.next_due)] : null;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/vacunas/form', params: { id: v.id, petId: v.pet_id } })}
      style={[styles.treatment, !isLatest && { opacity: 0.7 }]}
    >
      <Icon name="needle" color={colors.primary} />
      <View style={{ flex: 1 }}>
        <Row wrap gap={6}>
          <Txt variant="bodyStrong">{v.vaccine}</Txt>
          {tone ? <Chip label={tone.label} fg={tone.fg} bg={tone.bg} /> : <Chip label="Historial" fg={colors.neutral} bg={colors.neutralSoft} />}
        </Row>
        <Txt variant="small">
          Aplicada el {fmtDate(v.applied_on)}
          {v.next_due ? ` · Próxima dosis: ${fmtDate(v.next_due)}` : ''}
          {v.batch ? ` · Lote ${v.batch}` : ''}
        </Txt>
        {v.notes ? <Txt variant="small">{v.notes}</Txt> : null}
      </View>
    </Pressable>
  );
}

function TreatmentLine({ t }: { t: Treatment }) {
  const today = toDbDate(new Date());
  const ongoing = (!t.end_date || t.end_date >= today) && (!t.start_date || t.start_date <= today);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/tratamientos/form', params: { id: t.id, petId: t.pet_id } })}
      style={styles.treatment}
    >
      <Icon name="pill" color={colors.primary} />
      <View style={{ flex: 1 }}>
        <Row wrap gap={6}>
          <Txt variant="bodyStrong">{t.name}</Txt>
          {ongoing ? <Chip label="En curso" fg={colors.success} bg={colors.successSoft} /> : null}
        </Row>
        <Txt variant="small">
          {[t.dose, t.frequency, t.duration].filter(Boolean).join(' · ')}
          {t.start_date ? ` · Desde ${fmtDate(t.start_date)}` : ''}
          {t.end_date ? ` hasta ${fmtDate(t.end_date)}` : ''}
        </Txt>
        {t.instructions ? <Txt variant="small">{t.instructions}</Txt> : null}
      </View>
    </Pressable>
  );
}

function FileLine({ f, onPress, onDelete }: { f: PetFile; onPress: () => void; onDelete?: () => void }) {
  const isImage = f.mime_type?.startsWith('image/');
  const isPdf = f.mime_type === 'application/pdf';
  return (
    <ListItem
      left={
        <Avatar
          icon={isImage ? 'file-image-outline' : isPdf ? 'file-pdf-box' : 'file-excel-outline'}
          size={36}
        />
      }
      title={f.file_name}
      subtitle={[fileCategoryLabel[f.category], f.study_date ? `Estudio del ${fmtDate(f.study_date)}` : `Subido el ${fmtDate(new Date(f.created_at))}`, fmtSize(f.size_bytes), f.description]
        .filter(Boolean)
        .join(' · ')}
      right={
        <Row gap={space.xs}>
          <Icon name="open-in-new" />
          {onDelete ? <IconButton icon="trash-can-outline" label="Eliminar estudio" onPress={onDelete} /> : null}
        </Row>
      }
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  photo: { borderRadius: 44 },
  photoBadge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.surface,
  },
  owner: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
  },
  alert: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
  },
  mini: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
    gap: 2,
  },
  consultBody: { gap: 6, padding: space.md, borderRadius: radius.md, backgroundColor: colors.surfaceAlt },
  treatment: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'flex-start',
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
});
