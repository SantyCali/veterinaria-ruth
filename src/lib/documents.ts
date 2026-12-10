// Documentos imprimibles: historia clínica completa, recetas y órdenes de estudios.
//
// Cada documento se arma como HTML y después se convierte (doc-output.ts):
// - en la web se dibuja con html2canvas y se arma el PDF o la imagen;
// - en el celu se imprime a PDF con expo-print.
// Por eso hay dos modos: 'capture' (ancho fijo en píxeles, para dibujarlo) y
// 'print' (tamaño de hoja con @page, para imprimir o para expo-print).

import { clinicAssetDataUrl } from './clinic-assets';
import { fmtAge, fmtDate, fmtDateTime, toDbDate } from './dates';
import { fileCategoryLabel, petStatus, sexLabel, speciesLabel, studyTypeLabel } from './labels';
import { supabase } from './supabase';
import type {
  Clinic,
  ConsultationFull,
  DrugItem,
  PetFile,
  PetOwnerHistory,
  PetWithClient,
  Prescription,
  Profile,
  StudyItem,
  Treatment,
  Vaccination,
} from './types';

// ---------------------------------------------------------------- Hojas

export type PageFormat = 'a4' | 'a5';

export const PAGES: Record<PageFormat, { widthMm: number; heightMm: number; cssWidth: number; points: [number, number] }> = {
  // cssWidth: ancho de la hoja a 96 ppp; points: tamaño para expo-print (72 ppp).
  a4: { widthMm: 210, heightMm: 297, cssWidth: 794, points: [595, 842] },
  a5: { widthMm: 148, heightMm: 210, cssWidth: 560, points: [420, 595] },
};

/** Alto de la hoja en píxeles CSS, con el mismo ancho que `cssWidth`. */
export const pageCssHeight = (format: PageFormat) =>
  Math.round((PAGES[format].cssWidth * PAGES[format].heightMm) / PAGES[format].widthMm);

/** Todo lo necesario para generar un documento en cualquier plataforma. */
export type DocSpec = {
  /** HTML para dibujar (web: PDF e imagen, vista previa). */
  html: string;
  /** HTML para imprimir (impresora o expo-print en el celu). */
  printHtml: string;
  format: PageFormat;
  /** Margen de arriba y de abajo de cada hoja del PDF (web). */
  marginMm: number;
  /** Nombre del archivo, sin extensión. */
  fileName: string;
  /** Texto chico al pie de cada hoja (web), ej. "Historia clínica de Simón". */
  footer?: string;
};

// ---------------------------------------------------------------- Contexto

/** Quién firma y de qué veterinaria: encabezado, firma y pie. */
export type DocContext = {
  clinic: Clinic | null;
  vetName: string;
  license: string | null;
  title: string | null;
  signature: string | null;
  logo: string | null;
};

/**
 * Carga los datos del profesional (vetId, o el usuario actual) y de su
 * veterinaria, con la firma y el logo como imágenes embebidas.
 */
export async function loadDocContext(me: Profile, vetId?: string | null): Promise<DocContext> {
  let vet: Profile = me;
  if (vetId && vetId !== me.id) {
    const { data } = await supabase.from('profiles').select('*').eq('id', vetId).maybeSingle();
    if (data) vet = data as Profile;
  }
  const clinicId = vet.clinic_id ?? me.clinic_id;
  const { data: clinic } = clinicId
    ? await supabase.from('clinics').select('*').eq('id', clinicId).maybeSingle()
    : { data: null };
  const [signature, logo] = await Promise.all([
    clinicAssetDataUrl(vet.signature_path),
    clinicAssetDataUrl((clinic as Clinic | null)?.logo_path),
  ]);
  return {
    clinic: (clinic as Clinic | null) ?? null,
    vetName: `${vet.first_name} ${vet.last_name}`.trim() || vet.email,
    license: vet.license_number?.trim() || null,
    title: vet.professional_title?.trim() || null,
    signature,
    logo,
  };
}

// ---------------------------------------------------------------- Ayudas de HTML

const esc = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Texto con saltos de línea respetados. */
const multiline = (value: string | null | undefined) => esc(value).replace(/\r?\n/g, '<br>');

const join = (parts: (string | null | undefined | false)[], sep = ' · ') => parts.filter(Boolean).join(sep);

const INK = '#0b1c30';
const MUTED = '#5b6675';
const BRAND = '#00685f';
const LINE = '#d6dee9';

function baseCss(format: PageFormat, mode: 'capture' | 'print', opts: { fullPage?: boolean; padding: number }) {
  const page = PAGES[format];
  const sheet =
    mode === 'capture'
      ? `width:${page.cssWidth}px; padding:${opts.padding}px ${opts.padding}px; ${
          opts.fullPage ? `min-height:${pageCssHeight(format) - 2}px;` : ''
        }`
      : 'width:auto; padding:0;';
  return `
    ${mode === 'print' ? `@page { size: ${format.toUpperCase()}; margin: 12mm; }` : ''}
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #ffffff; }
    body {
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      color: ${INK};
      font-size: ${format === 'a5' ? 12.5 : 12}px;
      line-height: 1.45;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    .sheet { ${sheet} position: relative; display: flex; flex-direction: column; }
    .grow { flex: 1; }
    .serif { font-family: Georgia, 'Times New Roman', serif; }
    .muted { color: ${MUTED}; }
    .small { font-size: 0.86em; }
    .strong { font-weight: 700; }

    .lh { display: flex; gap: 14px; align-items: center; padding-bottom: 10px; border-bottom: 2.5px solid ${BRAND}; }
    .lh img.logo { width: 64px; height: 64px; object-fit: contain; }
    .lh .who { flex: 1; text-align: center; }
    .lh .clinic { font-family: Georgia, serif; font-weight: 700; font-style: italic; font-size: 1.75em; line-height: 1.15; color: ${INK}; }
    .lh .vet { font-family: Georgia, serif; font-style: italic; font-weight: 700; font-size: 1.05em; margin-top: 2px; }
    .lh .title { font-family: Georgia, serif; font-style: italic; font-size: 0.95em; color: #2c3a4a; }

    .watermark { position: absolute; left: 50%; top: 52%; width: 62%; transform: translate(-50%, -50%); opacity: 0.07; pointer-events: none; }

    .doc-title { margin: 14px 0 8px; display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
    .doc-title h1 { margin: 0; font-size: 1.25em; letter-spacing: 0.08em; color: ${BRAND}; }

    .strip { display: flex; flex-wrap: wrap; gap: 4px 18px; padding: 8px 12px; border-radius: 8px; background: #f2f6fb; }
    .strip b { color: ${INK}; }

    h2 { font-size: 1.02em; margin: 18px 0 6px; padding-bottom: 4px; border-bottom: 1px solid ${LINE}; color: ${BRAND}; letter-spacing: 0.04em; text-transform: uppercase; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 18px; }
    .kv { padding: 2px 0; }
    .kv span { color: ${MUTED}; }

    .alert { margin-top: 8px; padding: 8px 12px; border-radius: 8px; background: #ffe9ec; color: #8a0f2c; }

    table { width: 100%; border-collapse: collapse; font-size: 0.95em; }
    th { text-align: left; color: ${MUTED}; font-weight: 600; border-bottom: 1px solid ${LINE}; padding: 4px 6px; }
    td { border-bottom: 1px solid #eef2f7; padding: 4px 6px; vertical-align: top; }

    .entry { padding: 8px 0 10px; border-bottom: 1px solid ${LINE}; }
    .entry .head { display: flex; justify-content: space-between; gap: 10px; }
    .entry .reason { font-weight: 700; font-size: 1.05em; }
    .entry .field { margin-top: 3px; }
    .entry .field b { color: ${INK}; }
    .entry .sub { margin-top: 5px; padding-left: 10px; border-left: 3px solid #cfe9e4; }

    .rx { font-family: Georgia, serif; font-style: italic; font-weight: 700; font-size: 2.1em; color: ${INK}; margin: 14px 0 6px; }
    .item { padding: 7px 0; }
    .item .name { font-size: 1.15em; font-weight: 700; }
    .item .how { margin-top: 1px; }
    .item .extra { margin-top: 2px; font-style: italic; color: #2c3a4a; }
    .note { margin-top: 12px; }
    .note .label { font-weight: 700; color: ${BRAND}; font-size: 0.9em; letter-spacing: 0.04em; text-transform: uppercase; }

    .sign { display: flex; justify-content: flex-end; margin-top: 22px; }
    .sign .box { width: 46%; min-width: 200px; text-align: center; }
    .sign img { max-width: 100%; max-height: 90px; object-fit: contain; display: block; margin: 0 auto -4px; }
    .sign .space { height: 64px; }
    .sign .line { border-top: 1px solid ${INK}; padding-top: 4px; font-size: 0.9em; }

    .foot { margin-top: 18px; padding-top: 8px; border-top: 2.5px solid ${BRAND}; display: flex; flex-wrap: wrap; justify-content: center; gap: 2px 16px; font-size: 0.82em; color: #2c3a4a; }
    ${mode === 'print' ? '.blk { break-inside: avoid; } .entry { break-inside: auto; }' : ''}
  `;
}

function page(content: string, css: string, title: string) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${content}</body></html>`;
}

/** Encabezado tipo recetario: logo, veterinaria, profesional y matrícula. */
function letterhead(ctx: DocContext) {
  const clinicName = ctx.clinic?.name?.trim();
  // Si la veterinaria todavía tiene como nombre el del profesional, no se repite.
  const showClinic = clinicName && clinicName.toLowerCase() !== ctx.vetName.toLowerCase();
  const vetLine = join([ctx.vetName, ctx.license ? `(${ctx.license})` : null], ' ');
  return `
    <div class="lh blk">
      ${ctx.logo ? `<img class="logo" src="${ctx.logo}" alt="">` : ''}
      <div class="who">
        ${showClinic ? `<div class="clinic">${esc(clinicName)}</div><div class="vet">${esc(vetLine)}</div>` : `<div class="clinic">${esc(vetLine)}</div>`}
        ${ctx.title ? `<div class="title">${multiline(ctx.title)}</div>` : ''}
      </div>
      ${ctx.logo ? '<div style="width:64px"></div>' : ''}
    </div>`;
}

function footerContact(ctx: DocContext) {
  const c = ctx.clinic;
  if (!c) return '';
  const parts = [
    c.address ? `📍 ${esc(c.address)}` : null,
    c.phone ? `📞 ${esc(c.phone)}` : null,
    c.whatsapp ? `WhatsApp ${esc(c.whatsapp)}` : null,
    c.instagram ? `Instagram ${esc(c.instagram.startsWith('@') ? c.instagram : `@${c.instagram}`)}` : null,
    c.email ? `✉ ${esc(c.email)}` : null,
  ].filter(Boolean);
  return parts.length ? `<div class="foot blk">${parts.map((p) => `<span>${p}</span>`).join('')}</div>` : '';
}

function signatureBlock(ctx: DocContext) {
  return `
    <div class="sign blk">
      <div class="box">
        ${ctx.signature ? `<img src="${ctx.signature}" alt="Firma">` : '<div class="space"></div>'}
        <div class="line">
          <div class="strong">${esc(ctx.vetName)}</div>
          ${ctx.license ? `<div>${esc(ctx.license)}</div>` : ''}
        </div>
      </div>
    </div>`;
}

const petLine = (pet: PetWithClient) =>
  join([speciesLabel[pet.species], pet.breed, fmtAge(pet.birth_date), pet.sex ? sexLabel[pet.sex] : null]);

const ownerName = (pet: PetWithClient) => (pet.client ? `${pet.client.first_name} ${pet.client.last_name}` : null);

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\w]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();

// ---------------------------------------------------------------- Receta / orden

export function prescriptionTitle(p: Pick<Prescription, 'kind'>) {
  return p.kind === 'receta' ? 'Receta' : 'Orden de estudios complementarios';
}

function drugHtml(item: DrugItem, i: number) {
  const how = join([item.dose, item.frequency, item.duration ? `durante ${item.duration}` : null]);
  return `
    <div class="item blk">
      <div class="name">${i + 1}. ${esc(item.drug)}</div>
      ${how ? `<div class="how">${esc(how)}</div>` : ''}
      ${item.instructions ? `<div class="extra">${multiline(item.instructions)}</div>` : ''}
    </div>`;
}

/** "Ecografía — abdominal", sin repetir el tipo si el estudio ya empieza con él. */
function studyName(item: StudyItem) {
  const type = studyTypeLabel[item.study_type] ?? 'Estudio';
  const study = item.study?.trim();
  if (!study) return type;
  const norm = (t: string) =>
    t
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  return norm(study).startsWith(norm(type).split(' ')[0]) ? study : `${type} — ${study}`;
}

function studyHtml(item: StudyItem, i: number) {
  return `
    <div class="item blk">
      <div class="name">${i + 1}. ${esc(studyName(item))}</div>
      ${item.region ? `<div class="how"><span class="muted">Región anatómica:</span> ${esc(item.region)}</div>` : ''}
    </div>`;
}

export function prescriptionDoc(p: Prescription, pet: PetWithClient, ctx: DocContext): DocSpec {
  const isRx = p.kind === 'receta';
  const build = (mode: 'capture' | 'print') => {
    const owner = ownerName(pet);
    const body = `
      <div class="sheet">
        ${ctx.logo ? `<img class="watermark" src="${ctx.logo}" alt="">` : ''}
        ${letterhead(ctx)}
        <div class="doc-title blk">
          <h1>${isRx ? 'RECETA' : 'ORDEN DE ESTUDIOS'}</h1>
          <div class="muted">${fmtDate(p.issued_on)}</div>
        </div>
        <div class="strip blk">
          <div>Paciente: <b>${esc(pet.name)}</b></div>
          <div>${esc(petLine(pet))}</div>
          ${owner ? `<div>Tutor: <b>${esc(owner)}</b></div>` : ''}
        </div>
        ${isRx ? '<div class="rx blk">Rp/</div>' : '<div class="note blk" style="margin-top:14px"><div class="label">Se solicita</div></div>'}
        ${p.diagnosis ? `<div class="note blk" style="margin-top:2px"><span class="label">${isRx ? 'Diagnóstico' : 'Motivo de la solicitud'}:</span> ${multiline(p.diagnosis)}</div>` : ''}
        <div>
          ${p.items.map((item, i) => (isRx ? drugHtml(item as DrugItem, i) : studyHtml(item as StudyItem, i))).join('')}
        </div>
        ${p.notes ? `<div class="note blk"><div class="label">${isRx ? 'Indicaciones y recomendaciones' : 'Observaciones clínicas'}</div><div>${multiline(p.notes)}</div></div>` : ''}
        <div class="grow"></div>
        ${signatureBlock(ctx)}
        ${footerContact(ctx)}
      </div>`;
    return page(body, baseCss('a5', mode, { fullPage: true, padding: 30 }), `${prescriptionTitle(p)} - ${pet.name}`);
  };
  return {
    html: build('capture'),
    printHtml: build('print'),
    format: 'a5',
    marginMm: 0,
    fileName: `${isRx ? 'receta' : 'orden'}-${slug(pet.name)}-${p.issued_on}`,
  };
}

/** Resumen de una línea, para listas y para el historial. */
export function prescriptionSummary(p: Prescription) {
  if (p.kind === 'receta') return (p.items as DrugItem[]).map((d) => d.drug).filter(Boolean).join(', ');
  return (p.items as StudyItem[])
    .map((s) => join([studyName(s), s.region ? `(${s.region})` : null], ' '))
    .filter(Boolean)
    .join(', ');
}

// ---------------------------------------------------------------- Historia clínica

export type HistoryData = {
  pet: PetWithClient;
  consultations: ConsultationFull[];
  treatments: Treatment[];
  vaccinations: Vaccination[];
  files: PetFile[];
  owners: PetOwnerHistory[];
  prescriptions: Prescription[];
};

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

const kv = (label: string, value: string | null | undefined) =>
  value ? `<div class="kv"><span>${esc(label)}:</span> ${esc(value)}</div>` : '';

function treatmentText(t: Treatment) {
  return join([
    t.dose,
    t.frequency,
    t.duration,
    t.start_date ? `desde ${fmtDate(t.start_date)}` : null,
    t.end_date ? `hasta ${fmtDate(t.end_date)}` : null,
  ]);
}

export function historyDoc(d: HistoryData, ctx: DocContext): DocSpec {
  const { pet } = d;
  const today = new Date();
  // Historia clínica en orden cronológico: de la consulta más vieja a la más nueva.
  const consultations = [...d.consultations].sort((a, b) => a.consulted_at.localeCompare(b.consulted_at));
  const lastWeight = [...consultations].reverse().find((c) => c.weight_kg)?.weight_kg;
  const owner = ownerName(pet);

  const build = (mode: 'capture' | 'print') => {
    const consultHtml = consultations
      .map((c) => {
        const linkedT = d.treatments.filter((t) => t.consultation_id === c.id);
        const linkedF = d.files.filter((f) => f.consultation_id === c.id);
        const linkedP = d.prescriptions.filter((p) => p.consultation_id === c.id);
        const fields = CONSULT_FIELDS.filter(({ key }) => c[key])
          .map(({ key, label }) => `<div class="field blk"><b>${label}:</b> ${multiline(String(c[key]))}</div>`)
          .join('');
        return `
          <div class="entry blk">
            <div class="head blk">
              <div class="reason">${esc(c.reason)}</div>
              <div class="muted small" style="white-space:nowrap">${fmtDateTime(c.consulted_at)}</div>
            </div>
            <div class="muted small">${esc(join([c.vet ? `Atendió: ${c.vet.first_name} ${c.vet.last_name}` : null, c.weight_kg ? `Peso: ${c.weight_kg} kg` : null]))}</div>
            ${fields || '<div class="field muted">Sin detalles cargados.</div>'}
            ${linkedT.length ? `<div class="sub blk"><b>Tratamientos:</b> ${linkedT.map((t) => `${esc(t.name)}${treatmentText(t) ? ` (${esc(treatmentText(t))})` : ''}`).join('; ')}</div>` : ''}
            ${linkedP.map((p) => `<div class="sub blk"><b>${prescriptionTitle(p)} del ${fmtDate(p.issued_on)}:</b> ${esc(prescriptionSummary(p))}</div>`).join('')}
            ${linkedF.length ? `<div class="sub blk"><b>Estudios adjuntos:</b> ${linkedF.map((f) => esc(f.file_name)).join(', ')}</div>` : ''}
          </div>`;
      })
      .join('');

    const treatmentsRows = [...d.treatments]
      .sort((a, b) => (a.start_date ?? '').localeCompare(b.start_date ?? ''))
      .map(
        (t) =>
          `<tr class="blk"><td><b>${esc(t.name)}</b>${t.instructions ? `<div class="muted small">${multiline(t.instructions)}</div>` : ''}</td><td>${esc(t.dose)}</td><td>${esc(t.frequency)}</td><td>${esc(t.duration)}</td><td>${fmtDate(t.start_date)}${t.end_date ? ` al ${fmtDate(t.end_date)}` : ''}</td></tr>`,
      )
      .join('');

    const vaccineRows = [...d.vaccinations]
      .sort((a, b) => a.applied_on.localeCompare(b.applied_on))
      .map(
        (v) =>
          `<tr class="blk"><td><b>${esc(v.vaccine)}</b>${v.notes ? `<div class="muted small">${esc(v.notes)}</div>` : ''}</td><td>${fmtDate(v.applied_on)}</td><td>${fmtDate(v.next_due)}</td><td>${esc(v.batch)}</td></tr>`,
      )
      .join('');

    const rxRows = [...d.prescriptions]
      .sort((a, b) => a.issued_on.localeCompare(b.issued_on))
      .map(
        (p) =>
          `<tr class="blk"><td>${fmtDate(p.issued_on)}</td><td>${p.kind === 'receta' ? 'Receta' : 'Orden de estudios'}</td><td>${esc(prescriptionSummary(p))}${p.diagnosis ? `<div class="muted small">${esc(p.diagnosis)}</div>` : ''}</td></tr>`,
      )
      .join('');

    const fileRows = [...d.files]
      .sort((a, b) => (a.study_date ?? a.created_at).localeCompare(b.study_date ?? b.created_at))
      .map(
        (f) =>
          `<tr class="blk"><td>${fmtDate(f.study_date ?? new Date(f.created_at))}</td><td>${esc(fileCategoryLabel[f.category])}</td><td>${esc(f.file_name)}${f.description ? `<div class="muted small">${esc(f.description)}</div>` : ''}</td></tr>`,
      )
      .join('');

    const ownersHtml =
      d.owners.length > 1
        ? `<h2 class="blk">Historial de dueños</h2>${[...d.owners]
            .sort((a, b) => a.started_at.localeCompare(b.started_at))
            .map(
              (o) =>
                `<div class="kv blk">${esc(o.client ? `${o.client.first_name} ${o.client.last_name}` : o.client_id ? 'Cliente eliminado' : 'Sin dueño')} <span>— desde ${fmtDate(new Date(o.started_at))}${o.ended_at ? ` hasta ${fmtDate(new Date(o.ended_at))}` : ' (actual)'}</span></div>`,
            )
            .join('')}`
        : '';

    const body = `
      <div class="sheet">
        ${letterhead(ctx)}
        <div class="doc-title blk">
          <h1>HISTORIA CLÍNICA</h1>
          <div class="muted small">Emitida el ${fmtDate(today)}</div>
        </div>

        <h2 class="blk">Datos del paciente</h2>
        <div class="grid blk">
          ${kv('Nombre', pet.name)}
          ${kv('Especie', speciesLabel[pet.species])}
          ${kv('Raza', pet.breed)}
          ${kv('Sexo', pet.sex ? sexLabel[pet.sex] : null)}
          ${kv('Nacimiento', pet.birth_date ? `${fmtDate(pet.birth_date)} (${fmtAge(pet.birth_date)})` : null)}
          ${kv('Esterilizado/a', pet.sterilized ? 'Sí' : 'No')}
          ${kv('Microchip', pet.microchip)}
          ${kv('Estado', pet.status === 'fallecida' && pet.deceased_at ? `Fallecida el ${fmtDate(pet.deceased_at)}` : petStatus[pet.status].label)}
          ${kv('Último peso', lastWeight ? `${lastWeight} kg` : null)}
        </div>
        ${pet.allergies ? `<div class="alert blk"><b>Alerta médica:</b> ${multiline(pet.allergies)}</div>` : ''}
        ${pet.notes ? `<div class="kv blk" style="margin-top:6px"><span>Notas:</span> ${multiline(pet.notes)}</div>` : ''}

        <h2 class="blk">Tutor</h2>
        <div class="grid blk">
          ${owner ? kv('Nombre', owner) : '<div class="kv">Sin dueño registrado</div>'}
          ${kv('Teléfono', pet.client?.phone)}
          ${kv('Email', pet.client?.email)}
          ${kv('Dirección', pet.client?.address)}
        </div>

        <h2 class="blk">Consultas (${consultations.length})</h2>
        ${consultHtml || '<div class="muted blk">Sin consultas registradas.</div>'}

        ${treatmentsRows ? `<h2 class="blk">Tratamientos y medicamentos</h2><table><thead><tr class="blk"><th>Medicamento</th><th>Dosis</th><th>Frecuencia</th><th>Duración</th><th>Fechas</th></tr></thead><tbody>${treatmentsRows}</tbody></table>` : ''}
        ${vaccineRows ? `<h2 class="blk">Vacunas</h2><table><thead><tr class="blk"><th>Vacuna</th><th>Aplicada</th><th>Próxima dosis</th><th>Lote</th></tr></thead><tbody>${vaccineRows}</tbody></table>` : ''}
        ${rxRows ? `<h2 class="blk">Recetas y órdenes</h2><table><thead><tr class="blk"><th>Fecha</th><th>Tipo</th><th>Detalle</th></tr></thead><tbody>${rxRows}</tbody></table>` : ''}
        ${fileRows ? `<h2 class="blk">Estudios adjuntos</h2><table><thead><tr class="blk"><th>Fecha</th><th>Tipo</th><th>Archivo</th></tr></thead><tbody>${fileRows}</tbody></table><div class="muted small blk" style="margin-top:4px">Los archivos de los estudios se consultan en el sistema o se envían por separado.</div>` : ''}
        ${ownersHtml}

        ${signatureBlock(ctx)}
        ${footerContact(ctx)}
      </div>`;
    return page(body, baseCss('a4', mode, { padding: 40 }), `Historia clínica - ${pet.name}`);
  };

  return {
    html: build('capture'),
    printHtml: build('print'),
    format: 'a4',
    marginMm: 10,
    fileName: `historia-clinica-${slug(pet.name)}-${toDbDate(today)}`,
    footer: `Historia clínica de ${pet.name} · ${fmtDate(today)}`,
  };
}
