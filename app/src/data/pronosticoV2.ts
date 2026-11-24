// Lectura tipada de pronósticos V2. NO usa tablas antiguas ni realiza escrituras.
// Requiere que la migración REVIEW-ONLY haya sido aprobada y aplicada.
// Hasta entonces, el dashboard puede mostrar "En construcción" sin romperse.
import { supabase } from './nube'

export type EstadoPronosticoV2 = 'estimacion_preliminar' | 'calculado_no_publicado'
export type MetodoPronosticoV2 = 'media7' | 'prophet'

export type PronosticoRunV2 = {
  id: string
  negocio_id: number
  punto_id: number
  objetivo: 'tickets'
  modelo: MetodoPronosticoV2
  estado: EstadoPronosticoV2
  research_only: boolean
  fecha_origen: string
  generado_en: string
  ultima_venta: string
  dias_observados: number
  dias_muestra: number
  ventana_dias: number
  mae_historico: number | null
  bloques_mae: number
  descripcion: string
  mensaje: string
  disclaimer: string
}

export type PronosticoValorV2 = {
  run_id: string
  negocio_id: number
  punto_id: number
  objetivo: 'tickets'
  dia: string
  esperado: number
  minimo: number | null
  maximo: number | null
}

export type PronosticoPuntoV2 = {
  run: PronosticoRunV2
  dias: PronosticoValorV2[]
}

export type PronosticoRespuestaV2 =
  | { estado: 'disponible'; puntos: PronosticoPuntoV2[] }
  | { estado: 'pendiente'; puntos: [] }

// Solo consulta lo que el usuario autenticado tiene permitido por RLS.
// Ambas consultas restringen negocio_id; la primera restringe además punto_id.
// Ninguna tabla V1 ni PRONOSTICO_TOKEN se utiliza.
export async function cargarPronosticoV2(
  negocioId: number,
  puntoIds: number[],
): Promise<PronosticoRespuestaV2> {
  const ids = [...new Set(puntoIds)].filter((x) => Number.isInteger(x) && x > 0)
  if (!Number.isInteger(negocioId) || negocioId <= 0 || ids.length === 0)
    return { estado: 'pendiente', puntos: [] }

  const { data: filas, error } = await supabase
    .from('forecast_run')
    .select('id,negocio_id,punto_id,objetivo,modelo,estado,research_only,fecha_origen,generado_en,ultima_venta,dias_observados,dias_muestra,ventana_dias,mae_historico,bloques_mae,descripcion,mensaje,disclaimer')
    .eq('negocio_id', negocioId)
    .eq('objetivo', 'tickets')
    .eq('research_only', false)
    .in('punto_id', ids)
    .order('generado_en', { ascending: false })
    .limit(300)

  // Tablas aún no migradas / política RLS no aprobada / error: no inventar datos.
  if (error || !filas?.length) return { estado: 'pendiente', puntos: [] }

  const porPunto = new Map<number, PronosticoRunV2>()
  for (const fila of filas) {
    const run = fila as PronosticoRunV2
    if (
      run.negocio_id === negocioId &&
      ids.includes(run.punto_id) &&
      !run.research_only &&
      (run.estado === 'estimacion_preliminar' || run.estado === 'calculado_no_publicado') &&
      !porPunto.has(run.punto_id)
    ) {
      porPunto.set(run.punto_id, run)
    }
  }
  const runs = [...porPunto.values()]
  if (!runs.length) return { estado: 'pendiente', puntos: [] }

  const { data: valores, error: errorValores } = await supabase
    .from('forecast_value')
    .select('run_id,negocio_id,punto_id,objetivo,dia,esperado,minimo,maximo')
    .eq('negocio_id', negocioId)
    .eq('objetivo', 'tickets')
    .in('run_id', runs.map((r) => r.id))
    .in('punto_id', ids)
    .order('dia', { ascending: true })
    .limit(1000)

  if (errorValores) return { estado: 'pendiente', puntos: [] }

  const puntos: PronosticoPuntoV2[] = runs.map((run) => ({
    run,
    dias: (valores ?? [])
      .filter((v) => v.run_id === run.id && v.negocio_id === negocioId && v.punto_id === run.punto_id && v.objetivo === 'tickets')
      .map((v) => ({
        ...v,
        esperado: Number(v.esperado),
        minimo: v.minimo == null ? null : Number(v.minimo),
        maximo: v.maximo == null ? null : Number(v.maximo),
      } as PronosticoValorV2))
      .filter((v) => Number.isFinite(v.esperado) && v.esperado >= 0),
  }))
  return { estado: 'disponible', puntos }
}
