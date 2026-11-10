-- Fotos de productos, logos y sellos en Supabase Storage en vez de data URL dentro de la base (2026-11-10).
-- Así la base no crece con imágenes y la app carga más liviana (la imagen se baja aparte y queda en caché).
-- Bucket público de solo lectura (las fotos del menú y el logo se ven en la página pública del QR).
-- Escritura: cada negocio solo en su carpeta "<negocio_id>/…"; el equipo de VendiMax también en "plataforma/…"
-- (logos de un negocio que todavía no existe, al crearlo desde el panel). Máx. 2 MB, solo webp, jpeg o png.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imagenes', 'imagenes', true, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ¿Puede este usuario escribir en esta ruta? "<id de un negocio que opera>/archivo" o, si es admin, "plataforma/archivo"
create function private.puede_subir_imagen(p_nombre text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (storage.foldername(p_nombre))[1] = 'plataforma' then (select private.es_admin())
    when (storage.foldername(p_nombre))[1] ~ '^[0-9]{1,18}$'
      then (storage.foldername(p_nombre))[1]::bigint in (select private.negocios_operables())
    else false
  end
  and array_length(storage.foldername(p_nombre), 1) = 1
$$;
revoke all on function private.puede_subir_imagen(text) from public, anon;
grant execute on function private.puede_subir_imagen(text) to authenticated;

-- Las cuentas anónimas (celulares de caja) no suben imágenes
create policy imagenes_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'imagenes' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false)
              and private.puede_subir_imagen(name));
create policy imagenes_cambiar on storage.objects for update to authenticated
  using (bucket_id = 'imagenes' and private.puede_subir_imagen(name))
  with check (bucket_id = 'imagenes' and private.puede_subir_imagen(name));
create policy imagenes_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'imagenes' and private.puede_subir_imagen(name));
-- Leer: el bucket es público (URL /object/public/imagenes/…); no hace falta política de select para verlas.
