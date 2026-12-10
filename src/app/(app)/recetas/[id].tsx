import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { DocPreview } from '@/components/doc-preview';
import { Button, Card, Chip, ErrorBox, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { CLINIC_IN_TEXT } from '@/lib/brand';
import { fmtDate } from '@/lib/dates';
import { confirm, toast } from '@/lib/dialogs';
import { canExportImage, prepareDoc, printDoc, saveImage, savePdf, shareDoc, type PreparedDoc } from '@/lib/doc-output';
import { loadDocContext, pageCssHeight, PAGES, prescriptionDoc, prescriptionTitle, type DocSpec } from '@/lib/documents';
import { goBack } from '@/lib/nav';
import { supabase } from '@/lib/supabase';
import { colors, space } from '@/lib/theme';
import type { DrugItem, PetWithClient, Prescription, StudyItem } from '@/lib/types';
import { studyTypeLabel } from '@/lib/labels';
import { useQuery } from '@/lib/use-query';

type Detail = { prescription: Prescription; pet: PetWithClient; spec: DocSpec };

/** Una receta u orden ya creada: vista previa, descargar, imprimir y enviar. */
export default function PrescriptionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile } = useAuth();
  const [prepared, setPrepared] = useState<PreparedDoc | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const { data, loading, error } = useQuery<Detail>(async () => {
    if (!profile) return { data: null, error: { message: 'Sin sesión' } };
    const { data: p, error: err } = await supabase.from('prescriptions').select('*').eq('id', id).single();
    if (err || !p) return { data: null, error: err ?? { message: 'No encontrada' } };
    const prescription = p as Prescription;
    const { data: pet, error: petErr } = await supabase
      .from('pets')
      .select('*, client:clients(id, first_name, last_name, phone, email, address)')
      .eq('id', prescription.pet_id)
      .single();
    if (petErr || !pet) return { data: null, error: petErr ?? { message: 'No se encontró la mascota' } };
    const ctx = await loadDocContext(profile, prescription.vet_id);
    const spec = prescriptionDoc(prescription, pet as PetWithClient, ctx);
    return { data: { prescription, pet: pet as PetWithClient, spec }, error: null };
  }, [id, profile?.id, profile?.signature_path, profile?.license_number, profile?.professional_title]);

  // En la web el PDF y la imagen se generan apenas se abre la pantalla, así
  // los botones de descargar y compartir responden al instante.
  const lastHtml = useRef<string | null>(null);
  useEffect(() => {
    const spec = data?.spec;
    if (!spec || Platform.OS !== 'web' || lastHtml.current === spec.html) return;
    lastHtml.current = spec.html;
    prepareDoc(spec, { image: true })
      .then((doc) => {
        if (lastHtml.current === spec.html) setPrepared(doc);
      })
      .catch((e) => toast.error('No se pudo generar el documento', e instanceof Error ? e.message : undefined));
  }, [data]);
  const preparing = Platform.OS === 'web' && !!data && prepared?.spec.html !== data.spec.html;

  async function ready(): Promise<PreparedDoc | null> {
    if (prepared && prepared.spec.html === data?.spec.html) return prepared;
    if (!data) return null;
    const doc = await prepareDoc(data.spec, { image: canExportImage });
    setPrepared(doc);
    return doc;
  }

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    try {
      await action();
    } catch (e) {
      toast.error('No se pudo completar la acción', e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) return <Screen title="Documento" back loading />;
  if (error || !data) return <Screen title="Documento" back><ErrorBox message={error ?? 'No encontrado'} /></Screen>;

  const { prescription: p, pet } = data;
  const isRx = p.kind === 'receta';
  const owner = pet.client ? pet.client.first_name : null;
  const message =
    `¡Hola${owner ? ` ${owner}` : ''}! Te envío ${isRx ? 'la receta' : 'la orden de estudios'} de ${pet.name} ` +
    `del ${fmtDate(p.issued_on)}. Cualquier duda, escribinos. ${CLINIC_IN_TEXT[0].toUpperCase()}${CLINIC_IN_TEXT.slice(1)} 🐾`;

  const download = () =>
    run('pdf', async () => {
      const doc = await ready();
      if (doc) await savePdf(doc);
      if (Platform.OS === 'web') toast.success('PDF descargado', `${data.spec.fileName}.pdf`);
    });

  const downloadImage = () =>
    run('png', async () => {
      const doc = await ready();
      if (doc) await saveImage(doc);
      toast.success('Imagen descargada', `${data.spec.fileName}.png`);
    });

  const print = () => run('print', () => printDoc(data.spec));

  const send = (as: 'pdf' | 'image') =>
    run(`wa-${as}`, async () => {
      const doc = await ready();
      if (!doc) return;
      const result = await shareDoc(doc, { as, phone: pet.client?.phone, message });
      if (result === 'downloaded')
        toast.info(
          'Se abrió WhatsApp',
          `${as === 'pdf' ? 'El PDF' : 'La imagen'} se descargó: adjuntalo en el chat con el clip 📎 y enviá.`,
        );
    });

  async function remove() {
    const ok = await confirm(
      `Eliminar ${isRx ? 'receta' : 'orden'}`,
      `Se va a quitar ${isRx ? 'la receta' : 'la orden'} del ${fmtDate(p.issued_on)} de la ficha de ${pet.name}. El resto de la historia clínica no cambia.`,
      { okText: 'Confirmar eliminación', cancelText: 'Cancelar', danger: true },
    );
    if (!ok) return;
    const { error: err } = await supabase.from('prescriptions').update({ active: false }).eq('id', p.id);
    if (err) return toast.error('No se pudo eliminar', err.message);
    toast.success(isRx ? 'Receta eliminada' : 'Orden eliminada');
    goBack(`/mascotas/${pet.id}`);
  }

  const page = PAGES[data.spec.format];

  return (
    <Screen
      title={prescriptionTitle(p)}
      subtitle={`${pet.name} · ${fmtDate(p.issued_on)}`}
      back
      actions={
        <>
          <Button
            title="Editar"
            icon="pencil-outline"
            variant="secondary"
            small
            onPress={() => router.push({ pathname: '/recetas/form', params: { id: p.id, petId: pet.id } })}
          />
          <Button title="Eliminar" icon="trash-can-outline" variant="danger" small onPress={remove} />
        </>
      }
    >
      <Card style={{ gap: space.md }}>
        <SectionTitle title="Descargar, imprimir o enviar" />
        {!p.active ? <Chip label="Eliminada" fg={colors.danger} bg={colors.dangerSoft} /> : null}
        <Row wrap gap={space.sm}>
          <Button title="Descargar PDF" icon="file-pdf-box" onPress={download} loading={busy === 'pdf'} />
          <Button title="Imprimir" icon="printer-outline" variant="secondary" onPress={print} loading={busy === 'print'} />
          {canExportImage ? (
            <Button title="Descargar imagen" icon="image-outline" variant="secondary" onPress={downloadImage} loading={busy === 'png'} />
          ) : null}
        </Row>
        <Row wrap gap={space.sm}>
          <Button
            title={canExportImage ? 'WhatsApp (PDF)' : 'Compartir / WhatsApp'}
            icon="whatsapp"
            variant="accent"
            onPress={() => send('pdf')}
            loading={busy === 'wa-pdf'}
          />
          {canExportImage ? (
            <Button title="WhatsApp (imagen)" icon="whatsapp" variant="secondary" onPress={() => send('image')} loading={busy === 'wa-image'} />
          ) : null}
        </Row>
        <Txt variant="small">
          {pet.client?.phone
            ? `Se envía a ${pet.client.first_name} ${pet.client.last_name} (${pet.client.phone}).`
            : 'La mascota no tiene un dueño con teléfono: WhatsApp te va a dejar elegir el contacto.'}
          {preparing ? ' Preparando el documento…' : ''}
        </Txt>
      </Card>

      {Platform.OS === 'web' ? (
        <DocPreview html={data.spec.html} width={page.cssWidth} height={pageCssHeight(data.spec.format)} />
      ) : (
        <Summary p={p} />
      )}
    </Screen>
  );
}

/** Resumen del contenido (en el celu, donde no hay vista previa embebida). */
function Summary({ p }: { p: Prescription }) {
  const isRx = p.kind === 'receta';
  return (
    <Card style={{ gap: space.sm }}>
      {p.diagnosis ? (
        <Txt>
          <Txt variant="bodyStrong">{isRx ? 'Diagnóstico: ' : 'Motivo: '}</Txt>
          {p.diagnosis}
        </Txt>
      ) : null}
      {p.items.map((item, i) => (
        <View key={i} style={{ gap: 2 }}>
          {isRx ? (
            <>
              <Txt variant="bodyStrong">{`${i + 1}. ${(item as DrugItem).drug}`}</Txt>
              <Txt variant="small">
                {[(item as DrugItem).dose, (item as DrugItem).frequency, (item as DrugItem).duration].filter(Boolean).join(' · ')}
              </Txt>
              {(item as DrugItem).instructions ? <Txt variant="small">{(item as DrugItem).instructions}</Txt> : null}
            </>
          ) : (
            <>
              <Txt variant="bodyStrong">{`${i + 1}. ${studyTypeLabel[(item as StudyItem).study_type]} — ${(item as StudyItem).study}`}</Txt>
              {(item as StudyItem).region ? <Txt variant="small">{`Región: ${(item as StudyItem).region}`}</Txt> : null}
            </>
          )}
        </View>
      ))}
      {p.notes ? <Txt variant="muted">{p.notes}</Txt> : null}
    </Card>
  );
}
