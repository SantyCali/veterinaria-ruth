-- "En vivo": avisa a las apps abiertas cuando cambia algo en la base, para que
-- actualicen la pantalla y la copia sin internet al instante (ver src/lib/offline.ts).
-- Supabase Realtime respeta RLS: cada usuario solo recibe cambios de filas que puede leer.

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'clients', 'pets', 'pet_owner_history', 'appointments', 'consultations',
    'treatments', 'vaccinations', 'pet_files', 'tasks', 'daily_notes'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
