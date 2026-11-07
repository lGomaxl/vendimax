-- Datos del recibo impreso de cada negocio: ancho del papel, encabezado (NIT, dirección, teléfono) y mensaje al pie.
-- Lo edita el dueño en Configuración (misma política de edición del negocio). La caja lo lee para imprimir.
alter table public.negocio
  add column recibo jsonb not null default '{}' check (jsonb_typeof(recibo) = 'object' and length(recibo::text) <= 2000);
