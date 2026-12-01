-- =====================================================================
-- Cada cuenta ve solo sus datos
-- =====================================================================
-- Hasta acá, todo el personal activo veía todo: un veterinario veía los
-- clientes y mascotas de otro, y los admins (que no son médicos) también.
--
-- Desde esta migración, cada dato pertenece a una CLÍNICA: la cuenta que en el
-- futuro paga la suscripción. Cada usuario pertenece a una clínica y solo puede
-- ver, crear y modificar datos de la suya. Al registrarse, a cada usuario se le
-- crea su propia clínica, así que hoy cada veterinario ve solo lo que cargó él.
-- (Más adelante se podría sumar a un segundo veterinario a la misma clínica.)
--
-- Los admins aprueban usuarios y cambian roles, pero NO ven datos clínicos de
-- otras clínicas: lo que cargan queda en su propia clínica, de prueba.
--
-- Los datos que ya existían quedan en la clínica de quien los cargó (created_by).
-- Se revisó antes de aplicarla: no había datos mezclados entre usuarios.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Clínicas (la cuenta que se suscribe)
-- ---------------------------------------------------------------------
create table public.clinics (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger clinics_updated_at before update on public.clinics
  for each row execute function public.set_updated_at();

alter table public.clinics enable row level security;

-- ---------------------------------------------------------------------
-- 2. Cada usuario pertenece a una clínica: una por cada usuario que ya existe
-- ---------------------------------------------------------------------
alter table public.profiles add column clinic_id uuid references public.clinics (id);

do $$
declare
  p record;
  new_clinic uuid;
begin
  for p in select id, first_name, last_name, email from public.profiles where clinic_id is null loop
    insert into public.clinics (name)
    values (coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), p.email))
    returning id into new_clinic;
    update public.profiles set clinic_id = new_clinic where id = p.id;
  end loop;
end;
$$;

alter table public.profiles alter column clinic_id set not null;
create index profiles_clinic_idx on public.profiles (clinic_id);

-- La clínica del usuario que hace la consulta.
create or replace function public.current_clinic_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.clinic_id from public.profiles p where p.id = auth.uid();
$$;

-- ---------------------------------------------------------------------
-- 3. clinic_id en cada tabla de datos
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'clients', 'pets', 'pet_owner_history', 'appointments', 'consultations',
    'treatments', 'vaccinations', 'pet_files', 'tasks', 'daily_notes'
  ] loop
    execute format('alter table public.%I add column clinic_id uuid references public.clinics (id)', t);
  end loop;
end;
$$;

-- Para completar la columna no se toca updated_at (no es un cambio del usuario).
do $$
declare
  t text;
begin
  foreach t in array array[
    'clients', 'pets', 'appointments', 'consultations', 'treatments', 'vaccinations', 'tasks', 'daily_notes'
  ] loop
    execute format('alter table public.%I disable trigger %I', t, t || '_updated_at');
  end loop;
end;
$$;

-- Lo que se carga suelto queda en la clínica de quien lo cargó...
update public.clients     x set clinic_id = p.clinic_id from public.profiles p where p.id = x.created_by;
update public.pets        x set clinic_id = p.clinic_id from public.profiles p where p.id = x.created_by;
update public.tasks       x set clinic_id = p.clinic_id from public.profiles p where p.id = x.created_by;
update public.daily_notes x set clinic_id = p.clinic_id from public.profiles p where p.id = x.created_by;

-- ...y lo que cuelga de una mascota queda en la clínica de la mascota.
update public.pet_owner_history x set clinic_id = pe.clinic_id from public.pets pe where pe.id = x.pet_id;
update public.appointments      x set clinic_id = pe.clinic_id from public.pets pe where pe.id = x.pet_id;
update public.consultations     x set clinic_id = pe.clinic_id from public.pets pe where pe.id = x.pet_id;
update public.treatments        x set clinic_id = pe.clinic_id from public.pets pe where pe.id = x.pet_id;
update public.vaccinations      x set clinic_id = pe.clinic_id from public.pets pe where pe.id = x.pet_id;
update public.pet_files         x set clinic_id = pe.clinic_id from public.pets pe where pe.id = x.pet_id;

do $$
declare
  t text;
begin
  foreach t in array array[
    'clients', 'pets', 'appointments', 'consultations', 'treatments', 'vaccinations', 'tasks', 'daily_notes'
  ] loop
    execute format('alter table public.%I enable trigger %I', t, t || '_updated_at');
  end loop;
end;
$$;

-- Lo nuevo toma solo la clínica de quien lo carga. Si quedara alguna fila sin
-- clínica, el "not null" corta la migración y no se aplica nada.
do $$
declare
  t text;
begin
  foreach t in array array[
    'clients', 'pets', 'pet_owner_history', 'appointments', 'consultations',
    'treatments', 'vaccinations', 'pet_files', 'tasks', 'daily_notes'
  ] loop
    execute format('alter table public.%I alter column clinic_id set default public.current_clinic_id()', t);
    execute format('alter table public.%I alter column clinic_id set not null', t);
    execute format('create index %I on public.%I (clinic_id)', t || '_clinic_idx', t);
  end loop;
end;
$$;

-- El historial de dueños lo escribe un trigger: hereda la clínica de la mascota.
create or replace function public.track_pet_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.pet_owner_history (pet_id, client_id, clinic_id)
    values (new.id, new.client_id, new.clinic_id);
  elsif new.client_id is distinct from old.client_id then
    update public.pet_owner_history
       set ended_at = now()
     where pet_id = new.id and ended_at is null;
    insert into public.pet_owner_history (pet_id, client_id, clinic_id)
    values (new.id, new.client_id, new.clinic_id);
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Permisos (RLS): personal activo Y misma clínica
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'clients', 'pets', 'appointments', 'consultations',
    'treatments', 'vaccinations', 'pet_files', 'tasks', 'daily_notes'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_staff', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert_staff', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_staff', t);

    execute format(
      'create policy %I on public.%I for select to authenticated
         using ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()))',
      t || '_select_clinic', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()))',
      t || '_insert_clinic', t);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()))
         with check ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()))',
      t || '_update_clinic', t);
  end loop;
end;
$$;

drop policy if exists "pet_owner_history_select_staff" on public.pet_owner_history;
create policy "pet_owner_history_select_clinic" on public.pet_owner_history
  for select to authenticated
  using ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()));

-- Perfiles: cada uno ve el suyo y los de su clínica. El admin ve todos (para
-- aprobar usuarios y cambiar roles), pero no ve sus datos clínicos.
drop policy if exists "profiles_select_staff" on public.profiles;
create policy "profiles_select_clinic_or_admin" on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (select public.is_admin())
    or ((select public.is_active_staff()) and clinic_id = (select public.current_clinic_id()))
  );

-- Nadie se cambia de clínica desde la app (solo un admin).
create or replace function public.protect_profile_admin_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.role is distinct from old.role or new.active is distinct from old.active
      or new.email is distinct from old.email or new.clinic_id is distinct from old.clinic_id)
     and not public.is_admin() then
    raise exception 'Solo un administrador puede cambiar rol, estado, email o clínica';
  end if;
  return new;
end;
$$;

-- Clínicas: cada uno ve la suya; el admin, todas. Se crean solo al registrarse.
create policy "clinics_select_own_or_admin" on public.clinics
  for select to authenticated
  using (id = (select public.current_clinic_id()) or (select public.is_admin()));

revoke insert, update, delete, truncate on public.clinics from anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Registro: cada usuario nuevo arranca con su propia clínica
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  is_first boolean := not exists (select 1 from public.profiles);
  full_name text := trim(
    coalesce(new.raw_user_meta_data ->> 'first_name', '') || ' ' ||
    coalesce(new.raw_user_meta_data ->> 'last_name', '')
  );
  new_clinic uuid;
begin
  insert into public.clinics (name)
  values (coalesce(nullif(full_name, ''), coalesce(new.email, '')))
  returning id into new_clinic;

  insert into public.profiles (id, email, first_name, last_name, role, active, clinic_id)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'first_name', ''),
    coalesce(new.raw_user_meta_data ->> 'last_name', ''),
    case when is_first then 'admin'::public.user_role else 'veterinario'::public.user_role end,
    is_first,
    new_clinic
  );
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Archivos (estudios y fotos): solo de mascotas de la propia clínica.
-- Las rutas del bucket empiezan con el id de la mascota: "<pet_id>/archivo".
-- ---------------------------------------------------------------------
drop policy if exists "pet_files_storage_select_staff" on storage.objects;
drop policy if exists "pet_files_storage_insert_staff" on storage.objects;

create policy "pet_files_storage_select_clinic" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'pet-files'
    and (select public.is_active_staff())
    and exists (
      select 1 from public.pets p
      where p.id::text = (storage.foldername(name))[1]
        and p.clinic_id = (select public.current_clinic_id())
    )
  );

create policy "pet_files_storage_insert_clinic" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'pet-files'
    and (select public.is_active_staff())
    and exists (
      select 1 from public.pets p
      where p.id::text = (storage.foldername(name))[1]
        and p.clinic_id = (select public.current_clinic_id())
    )
  );
