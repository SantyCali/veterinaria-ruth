-- =====================================================================
-- Recetas digitales, órdenes de estudios, firma del profesional y
-- "Eliminar" clientes y mascotas cargados por error.
--
-- 1. Datos del profesional (matrícula, título) y firma en profiles.
-- 2. Datos de la veterinaria para el encabezado y el pie de los documentos.
-- 3. Bucket privado clinic-assets para firmas y logos.
-- 4. Tabla prescriptions (recetas y órdenes de estudios).
-- 5. Eliminar clientes y mascotas: sigue siendo una baja lógica
--    (deleted_at). La fila queda en la base, pero deja de verse en la app.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Datos del profesional
-- ---------------------------------------------------------------------
alter table public.profiles
  add column license_number      text,  -- matrícula, ej. "MP 3452"
  add column professional_title  text,  -- título y especialidad, en una o varias líneas
  add column signature_path      text;  -- imagen de la firma en el bucket clinic-assets

-- ---------------------------------------------------------------------
-- 2. Datos de la veterinaria (encabezado y pie de recetas y PDF)
-- ---------------------------------------------------------------------
alter table public.clinics
  add column address    text,
  add column phone      text,
  add column whatsapp   text,
  add column email      text,
  add column instagram  text,
  add column logo_path  text;

-- El personal activo puede editar los datos de SU veterinaria (nunca el id).
grant update (name, address, phone, whatsapp, email, instagram, logo_path) on public.clinics to authenticated;

create policy "clinics_update_own" on public.clinics
  for update to authenticated
  using ((select public.is_active_staff()) and id = (select public.current_clinic_id()))
  with check ((select public.is_active_staff()) and id = (select public.current_clinic_id()));

-- ---------------------------------------------------------------------
-- 3. Bucket privado para firmas y logos: <clinic_id>/archivo.png
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clinic-assets', 'clinic-assets', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "clinic_assets_select_own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'clinic-assets'
    and (select public.is_active_staff())
    and (storage.foldername(objects.name))[1] = (select public.current_clinic_id())::text
  );

create policy "clinic_assets_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'clinic-assets'
    and (select public.is_active_staff())
    and (storage.foldername(objects.name))[1] = (select public.current_clinic_id())::text
  );

-- ---------------------------------------------------------------------
-- 4. Recetas y órdenes de estudios
-- ---------------------------------------------------------------------
create type public.prescription_kind as enum ('receta', 'orden');

create table public.prescriptions (
  id               uuid primary key default gen_random_uuid(),
  clinic_id        uuid not null default public.current_clinic_id() references public.clinics (id),
  pet_id           uuid not null references public.pets (id),
  consultation_id  uuid references public.consultations (id),
  vet_id           uuid references public.profiles (id) default auth.uid(),
  kind             public.prescription_kind not null,
  issued_on        date not null default current_date,
  -- Receta: diagnóstico. Orden: motivo de la solicitud.
  diagnosis        text,
  -- Receta: [{ drug, dose, frequency, duration, instructions }]
  -- Orden:  [{ study_type, study, region }]
  items            jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  -- Receta: observaciones y recomendaciones. Orden: observaciones clínicas.
  notes            text,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid references public.profiles (id) default auth.uid()
);

create index prescriptions_pet_idx on public.prescriptions (pet_id, issued_on desc);
create index prescriptions_clinic_idx on public.prescriptions (clinic_id);

create trigger prescriptions_updated_at before update on public.prescriptions
  for each row execute function public.set_updated_at();

alter table public.prescriptions enable row level security;

create policy "prescriptions_select_clinic" on public.prescriptions
  for select to authenticated
  using ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()));
create policy "prescriptions_insert_clinic" on public.prescriptions
  for insert to authenticated
  with check ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()));
create policy "prescriptions_update_clinic" on public.prescriptions
  for update to authenticated
  using ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()))
  with check ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()));

revoke delete, truncate on public.prescriptions from anon, authenticated;

alter publication supabase_realtime add table public.prescriptions;

-- ---------------------------------------------------------------------
-- 5. Eliminar clientes y mascotas (baja lógica con deleted_at)
-- ---------------------------------------------------------------------
alter table public.clients
  add column deleted_at  timestamptz,
  add column deleted_by  uuid references public.profiles (id);
alter table public.pets
  add column deleted_at  timestamptz,
  add column deleted_by  uuid references public.profiles (id);

-- Lo eliminado deja de verse en toda la app (listas, buscador, copia sin internet).
drop policy if exists "clients_select_clinic" on public.clients;
create policy "clients_select_clinic" on public.clients
  for select to authenticated
  using ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()) and deleted_at is null);

drop policy if exists "pets_select_clinic" on public.pets;
create policy "pets_select_clinic" on public.pets
  for select to authenticated
  using ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()) and deleted_at is null);

-- Eliminar un cliente: sus mascotas quedan sin dueño (el cambio queda en
-- pet_owner_history) y no se toca nada de su historia clínica.
-- Devuelve cuántas mascotas quedaron sin dueño.
create or replace function public.delete_client(p_client_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clinic uuid := public.current_clinic_id();
  v_released integer;
begin
  if not public.is_active_staff() then
    raise exception 'No tenés permiso para eliminar clientes';
  end if;
  if not exists (
    select 1 from public.clients c
    where c.id = p_client_id and c.clinic_id = v_clinic and c.deleted_at is null
  ) then
    raise exception 'Cliente no encontrado';
  end if;

  update public.pets p set client_id = null
   where p.client_id = p_client_id and p.clinic_id = v_clinic;
  get diagnostics v_released = row_count;

  update public.clients c
     set deleted_at = now(), deleted_by = auth.uid(), active = false
   where c.id = p_client_id;

  return v_released;
end;
$$;

-- Eliminar una mascota: no toca al dueño ni a sus otras mascotas. Sus
-- consultas, tratamientos y estudios quedan guardados en la base; los turnos
-- pendientes se cancelan para que no queden en la agenda.
-- Devuelve cuántos turnos se cancelaron.
create or replace function public.delete_pet(p_pet_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clinic uuid := public.current_clinic_id();
  v_cancelled integer;
begin
  if not public.is_active_staff() then
    raise exception 'No tenés permiso para eliminar mascotas';
  end if;
  if not exists (
    select 1 from public.pets p
    where p.id = p_pet_id and p.clinic_id = v_clinic and p.deleted_at is null
  ) then
    raise exception 'Mascota no encontrada';
  end if;

  update public.appointments a
     set status = 'cancelado', cancel_reason = 'Se eliminó la mascota'
   where a.pet_id = p_pet_id and a.clinic_id = v_clinic and a.status = 'pendiente';
  get diagnostics v_cancelled = row_count;

  update public.pets p
     set deleted_at = now(), deleted_by = auth.uid()
   where p.id = p_pet_id;

  return v_cancelled;
end;
$$;

revoke execute on function public.delete_client(uuid) from public, anon;
revoke execute on function public.delete_pet(uuid) from public, anon;
grant execute on function public.delete_client(uuid) to authenticated;
grant execute on function public.delete_pet(uuid) to authenticated;
