-- Auditoría de procedencia de ventas (SOLO LECTURA; ejecutar en Supabase SQL Editor).
-- NO se cambian registros ni se actualizan esquemas.

-- 1. Distribución completa de los distintos orígenes, por negocio y sucursal.
SELECT
    p.negocio_id,
    p.punto_id,
    COALESCE(NULLIF(LOWER(BTRIM(p.origen)), ''), '(sin origen / vendimax)') AS origen,
    COUNT(*) AS pedidos,
    COUNT(*) FILTER (WHERE p.estado = 'anulado') AS anulados,
    MIN(p.fecha) AS primera_venta_utc,
    MAX(p.fecha) AS ultima_venta_utc
FROM public.pedido p
GROUP BY p.negocio_id, p.punto_id, COALESCE(NULLIF(LOWER(BTRIM(p.origen)), ''), '(sin origen / vendimax)')
ORDER BY p.negocio_id, p.punto_id, pedidos DESC;

-- 2. ¿Aún quedan pedidos con origen 'estimado' (incluyendo mayúsculas/espacios)?
SELECT
    p.id, p.numero, p.negocio_id, p.punto_id,
    p.fecha AS fecha_utc,
    p.fecha AT TIME ZONE n.zona AS fecha_local,
    p.estado, p.origen, p.total
FROM public.pedido p
JOIN public.negocio n ON n.id = p.negocio_id
WHERE LOWER(BTRIM(p.origen)) = 'estimado'
ORDER BY p.fecha DESC, p.id DESC
LIMIT 500;

-- 3. Verificar si las ventas de Restrepo (negocio 1, punto 5)
--    aparecen como 'cargada' en vez de 'estimado'.
SELECT
    COALESCE(NULLIF(LOWER(BTRIM(p.origen)), ''), '(sin origen / vendimax)') AS origen,
    COUNT(*) AS pedidos,
    MIN(p.fecha AT TIME ZONE n.zona) AS primera_fecha_local,
    MAX(p.fecha AT TIME ZONE n.zona) AS ultima_fecha_local
FROM public.pedido p
JOIN public.negocio n ON n.id = p.negocio_id
WHERE p.negocio_id = 1 AND p.punto_id = 5
GROUP BY COALESCE(NULLIF(LOWER(BTRIM(p.origen)), ''), '(sin origen / vendimax)')
ORDER BY pedidos DESC;

-- Nota: prediccion/datos/ventas.csv es una exportación versionada antigua.
-- No debe confundirse su origen='estimado' con el valor actual en Supabase.
