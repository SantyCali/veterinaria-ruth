import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Button,
  Card,
  DateInput,
  ErrorBox,
  Field,
  FormRow,
  Icon,
  IconButton,
  Input,
  Row,
  Screen,
  SectionTitle,
  Segmented,
  Txt,
} from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { fmtDate, inputToDbDate } from '@/lib/dates';
import { toast } from '@/lib/dialogs';
import { studyTypeOptions } from '@/lib/labels';
import { goBack } from '@/lib/nav';
import { supabase } from '@/lib/supabase';
import { colors, radius, space } from '@/lib/theme';
import type { DrugItem, Prescription, PrescriptionKind, StudyItem, StudyType } from '@/lib/types';

const EMPTY_DRUG: DrugItem = { drug: '', dose: '', frequency: '', duration: '', instructions: '' };
const EMPTY_STUDY: StudyItem = { study_type: 'ecografia', study: '', region: '' };

const clean = (v: string | undefined) => v?.trim() || undefined;

/** Crear o editar una receta (medicamentos) o una orden de estudios complementarios. */
export default function PrescriptionFormScreen() {
  const params = useLocalSearchParams<{ id?: string; petId: string; kind?: PrescriptionKind; consultationId?: string }>();
  const { id, consultationId } = params;
  const { profile } = useAuth();
  const [petId, setPetId] = useState(params.petId);
  const [kind, setKind] = useState<PrescriptionKind>(params.kind === 'orden' ? 'orden' : 'receta');
  const [petName, setPetName] = useState('');
  const [issuedOn, setIssuedOn] = useState(fmtDate(new Date()));
  const [diagnosis, setDiagnosis] = useState('');
  const [notes, setNotes] = useState('');
  const [drugs, setDrugs] = useState<DrugItem[]>([{ ...EMPTY_DRUG }]);
  const [studies, setStudies] = useState<StudyItem[]>([{ ...EMPTY_STUDY }]);
  const [linkedConsultation, setLinkedConsultation] = useState<string | null>(consultationId ?? null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      let pid = params.petId;
      if (id) {
        const { data, error: err } = await supabase.from('prescriptions').select('*').eq('id', id).single();
        if (!alive) return;
        if (err || !data) {
          setError(err?.message ?? 'No se encontró el documento');
          setLoading(false);
          return;
        }
        const p = data as Prescription;
        pid = p.pet_id;
        setPetId(p.pet_id);
        setKind(p.kind);
        setIssuedOn(fmtDate(p.issued_on));
        setDiagnosis(p.diagnosis ?? '');
        setNotes(p.notes ?? '');
        setLinkedConsultation(p.consultation_id);
        if (p.kind === 'receta') setDrugs((p.items as DrugItem[]).map((d) => ({ ...EMPTY_DRUG, ...d })));
        else setStudies((p.items as StudyItem[]).map((s) => ({ ...EMPTY_STUDY, ...s })));
      } else if (consultationId) {
        // Desde una consulta: se sugiere su diagnóstico.
        const { data } = await supabase.from('consultations').select('diagnosis').eq('id', consultationId).maybeSingle();
        if (alive && data?.diagnosis) setDiagnosis(data.diagnosis);
      }
      const { data: pet } = await supabase.from('pets').select('name').eq('id', pid).maybeSingle();
      if (!alive) return;
      setPetName(pet?.name ?? '');
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [id, params.petId, consultationId]);

  const isRx = kind === 'receta';
  const missingProfessional = !profile?.license_number || !profile?.signature_path;

  const updateDrug = (i: number, key: keyof DrugItem) => (value: string) =>
    setDrugs((list) => list.map((d, j) => (j === i ? { ...d, [key]: value } : d)));
  const updateStudy = (i: number, key: keyof StudyItem) => (value: string) =>
    setStudies((list) => list.map((s, j) => (j === i ? { ...s, [key]: value } : s)));

  async function save() {
    setError(null);
    const issued = inputToDbDate(issuedOn);
    if (!issued) return setError('Revisá la fecha de emisión (DD/MM/AAAA).');

    const items = isRx
      ? drugs
          .filter((d) => d.drug.trim())
          .map((d) => ({
            drug: d.drug.trim(),
            dose: clean(d.dose),
            frequency: clean(d.frequency),
            duration: clean(d.duration),
            instructions: clean(d.instructions),
          }))
      : studies
          .filter((s) => s.study.trim() || s.region?.trim())
          .map((s) => ({ study_type: s.study_type, study: s.study.trim(), region: clean(s.region) }));
    if (items.length === 0)
      return setError(isRx ? 'Agregá al menos un medicamento.' : 'Agregá al menos un estudio a solicitar.');

    const payload = {
      pet_id: petId,
      consultation_id: linkedConsultation,
      kind,
      issued_on: issued,
      diagnosis: diagnosis.trim() || null,
      items,
      notes: notes.trim() || null,
    };

    setSaving(true);
    const res = id
      ? await supabase.from('prescriptions').update(payload).eq('id', id).select('id').single()
      : await supabase.from('prescriptions').insert(payload).select('id').single();
    setSaving(false);
    if (res.error) {
      toast.error(isRx ? 'No se pudo guardar la receta' : 'No se pudo guardar la orden', res.error.message);
      return setError(res.error.message);
    }
    toast.success(id ? 'Cambios guardados' : isRx ? 'Receta creada' : 'Orden creada', petName || undefined);
    if (id) goBack(`/recetas/${id}`);
    else router.replace(`/recetas/${res.data.id}`);
  }

  return (
    <Screen
      title={id ? (isRx ? 'Editar receta' : 'Editar orden') : isRx ? 'Nueva receta' : 'Nueva orden de estudios'}
      subtitle={petName ? `Paciente: ${petName}` : undefined}
      back
      loading={loading}
    >
      {missingProfessional ? (
        <Card style={styles.info}>
          <Icon name="information-outline" color={colors.info} />
          <View style={{ flex: 1, gap: 4 }}>
            <Txt variant="bodyStrong">Completá tu matrícula y tu firma</Txt>
            <Txt variant="small">
              Se cargan una sola vez en Mi perfil y después salen solas en todas las recetas y órdenes.
            </Txt>
          </View>
          <Button title="Ir a Mi perfil" variant="secondary" small onPress={() => router.push('/perfil')} />
        </Card>
      ) : null}

      <Card style={{ gap: space.lg }}>
        {!id ? (
          <Segmented<PrescriptionKind>
            value={kind}
            onChange={setKind}
            options={[
              { value: 'receta', label: 'Receta de medicamentos' },
              { value: 'orden', label: 'Orden de estudios' },
            ]}
          />
        ) : null}
        <FormRow>
          <Field label="Fecha de emisión" width={200}>
            <DateInput value={issuedOn} onChangeText={setIssuedOn} />
          </Field>
          <Field label={isRx ? 'Diagnóstico' : 'Motivo de la solicitud'} hint="Opcional">
            <Input
              value={diagnosis}
              onChangeText={setDiagnosis}
              placeholder={isRx ? 'Ej: Otitis externa bilateral' : 'Ej: Control de hepatopatía'}
            />
          </Field>
        </FormRow>
      </Card>

      {isRx ? (
        <Card style={{ gap: space.md }}>
          <SectionTitle title="Medicamentos (Rp/)" />
          {drugs.map((d, i) => (
            <View key={i} style={styles.item}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt variant="label">{`Medicamento ${i + 1}`}</Txt>
                {drugs.length > 1 ? (
                  <IconButton
                    icon="trash-can-outline"
                    label="Quitar medicamento"
                    onPress={() => setDrugs((list) => list.filter((_, j) => j !== i))}
                  />
                ) : null}
              </Row>
              <Field label="Medicamento y presentación" required>
                <Input value={d.drug} onChangeText={updateDrug(i, 'drug')} placeholder="Ej: Vigamox (moxifloxacina) colirio" />
              </Field>
              <FormRow>
                <Field label="Dosis">
                  <Input value={d.dose} onChangeText={updateDrug(i, 'dose')} placeholder="Ej: 1 gota" />
                </Field>
                <Field label="Frecuencia">
                  <Input value={d.frequency} onChangeText={updateDrug(i, 'frequency')} placeholder="Ej: cada 8 hs" />
                </Field>
                <Field label="Duración">
                  <Input value={d.duration} onChangeText={updateDrug(i, 'duration')} placeholder="Ej: 10 días" />
                </Field>
              </FormRow>
              <Field label="Indicaciones">
                <Input
                  value={d.instructions}
                  onChangeText={updateDrug(i, 'instructions')}
                  placeholder="Ej: en ambos ojos, después de limpiar"
                />
              </Field>
            </View>
          ))}
          <Button
            title="Agregar otro medicamento"
            icon="plus"
            variant="secondary"
            small
            onPress={() => setDrugs((list) => [...list, { ...EMPTY_DRUG }])}
            style={{ alignSelf: 'flex-start' }}
          />
        </Card>
      ) : (
        <Card style={{ gap: space.md }}>
          <SectionTitle title="Estudios a solicitar" />
          {studies.map((s, i) => (
            <View key={i} style={styles.item}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt variant="label">{`Estudio ${i + 1}`}</Txt>
                {studies.length > 1 ? (
                  <IconButton
                    icon="trash-can-outline"
                    label="Quitar estudio"
                    onPress={() => setStudies((list) => list.filter((_, j) => j !== i))}
                  />
                ) : null}
              </Row>
              <Segmented<StudyType>
                value={s.study_type}
                onChange={(v) => setStudies((list) => list.map((x, j) => (j === i ? { ...x, study_type: v } : x)))}
                options={studyTypeOptions}
              />
              <FormRow>
                <Field label="Estudio solicitado" required>
                  <Input
                    value={s.study}
                    onChangeText={updateStudy(i, 'study')}
                    placeholder={
                      s.study_type === 'laboratorio'
                        ? 'Ej: Hemograma completo y bioquímica'
                        : s.study_type === 'ecografia'
                          ? 'Ej: Ecografía abdominal completa'
                          : s.study_type === 'radiografia'
                            ? 'Ej: Radiografía de tórax, 2 incidencias'
                            : 'Ej: Electrocardiograma'
                    }
                  />
                </Field>
                <Field label="Región anatómica" hint="Cuando corresponda">
                  <Input value={s.region} onChangeText={updateStudy(i, 'region')} placeholder="Ej: Abdomen, miembro anterior izquierdo" />
                </Field>
              </FormRow>
            </View>
          ))}
          <Button
            title="Agregar otro estudio"
            icon="plus"
            variant="secondary"
            small
            onPress={() => setStudies((list) => [...list, { ...EMPTY_STUDY }])}
            style={{ alignSelf: 'flex-start' }}
          />
        </Card>
      )}

      <Card style={{ gap: space.lg }}>
        <Field label={isRx ? 'Indicaciones y recomendaciones' : 'Observaciones clínicas'} hint="Opcional">
          <Input
            value={notes}
            onChangeText={setNotes}
            multiline
            placeholder={isRx ? 'Ej: Collar isabelino permanente. Control en 7 días.' : 'Ej: Paciente con vómitos intermitentes hace 15 días.'}
          />
        </Field>
        {error ? <ErrorBox message={error} /> : null}
        <Row style={{ justifyContent: 'flex-end' }}>
          <Button title="Cancelar" variant="ghost" onPress={() => goBack(petId ? `/mascotas/${petId}` : '/mascotas')} />
          <Button
            title={id ? 'Guardar cambios' : isRx ? 'Crear receta' : 'Crear orden'}
            icon="file-document-check-outline"
            onPress={save}
            loading={saving}
          />
        </Row>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
  },
  info: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    flexWrap: 'wrap',
    backgroundColor: colors.infoSoft,
    borderColor: colors.infoSoft,
  },
});
