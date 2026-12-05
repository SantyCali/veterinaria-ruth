-- =====================================================================
-- Arreglo: no se podían subir estudios ni fotos de mascotas.
--
-- En las políticas de storage de 20261201120000_datos_por_cuenta.sql,
-- dentro del "exists (select ... from public.pets p ...)", la palabra
-- "name" se tomaba como el NOMBRE DE LA MASCOTA (pets.name) y no como la
-- ruta del archivo (storage.objects.name). Entonces nunca coincidía con el
-- id de la mascota y Supabase rechazaba la subida con
-- "new row violates row-level security policy".
--
-- Se vuelven a crear las dos políticas indicando "objects.name".
-- =====================================================================

drop policy if exists "pet_files_storage_select_clinic" on storage.objects;
drop policy if exists "pet_files_storage_insert_clinic" on storage.objects;

create policy "pet_files_storage_select_clinic" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'pet-files'
    and (select public.is_active_staff())
    and exists (
      select 1 from public.pets p
      where p.id::text = (storage.foldername(objects.name))[1]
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
      where p.id::text = (storage.foldername(objects.name))[1]
        and p.clinic_id = (select public.current_clinic_id())
    )
  );
