// Vista read-only del motor de demanda V2, prevista para la sección Inteligencia.
// Integrada en Inteligencia de feature/danielmalvaez tras sincronizar main hacia esta rama.
// No recurre a modelos viejos, no calcula compras, no muestra intervalos sin calibrar.
import { useEffect, useMemo, useState } from 'react'
import { useNegocio, usePunto, usePuntos } from '../data/store'
import { cargarPronosticoV2 } from '../data/pronosticoV2'
import type { PronosticoPuntoV2, PronosticoRespuestaV2 } from '../data/pronosticoV2'

const diaHoy = (zona: string): string => {
  // AAAA-MM-DD de la zona del NEGOCIO. No del teléfono del administrador.
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? ''
  return `${parte('year')}-${parte('month')}-${parte('day')}`
}

const mostrarDia = (fecha: string) =>
  new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', day: 'numeric', month: 'short' })
    .format(new Date(`${fecha}T12:00:00Z`))

function VistaPunto({ datos, nombre, hoy }: {
  datos: PronosticoPuntoV2
  nombre?: string
  hoy: string
}) {
  const { run } = datos
  // No mostrar snapshots desactualizados: aunque contengan filas futuras.
  const origenEdad = Math.floor(
    (Date.parse(`${hoy}T12:00:00Z`) - Date.parse(`${run.fecha_origen}T12:00:00Z`)) / 86400000,
  )
  const filas = datos.dias.filter((d) => d.dia >= hoy)
  const vigente = origenEdad >= 0 && origenEdad <= 7 && filas.length > 0
  if (!vigente)
    return (
      <section className="panel" aria-label="Estimación de demanda">
        <h2 className="subtitulo">Demanda estimada{nombre ? ` · ${nombre}` : ''}</h2>
        <p className="muted pequeno">
          No hay una estimación reciente para esta sucursal. Sigue registrando tus ventas
          para que VendiMax pueda actualizar el cálculo.
        </p>
      </section>
    )

  const siguiente = filas[0]
  const esPreliminar = run.estado === 'estimacion_preliminar'
  const mostrarMae = run.mae_historico != null && run.bloques_mae >= 3
    && (run.modelo !== 'media7' || run.dias_muestra >= 7)
  return (
    <section className="panel" aria-label="Estimación de demanda">
      <h2 className="subtitulo">Demanda estimada{nombre ? ` · ${nombre}` : ''}</h2>
      <p className="muted pequeno">
        {esPreliminar ? 'Estimación preliminar' : 'Estimación actual'}
        {' · '}
        {run.modelo === 'media7' ? 'Promedio de ventas recientes' : 'Modelo Prophet'}
      </p>
      <p className="pronostico-total">
        <strong>≈ {Math.round(siguiente.esperado)} pedidos</strong>
        <span className="muted pequeno"> para el {mostrarDia(siguiente.dia)}</span>
      </p>
      <p className="muted pequeno">
        {run.modelo === 'media7'
          ? `Basado en ${run.dias_muestra} jornadas registradas de los últimos ${run.ventana_dias} días.`
          : run.descripcion}
      </p>
      <ol aria-label="Estimaciones diarias" className="pronostico-fuertes">
        {filas.slice(0, 7).map((d) => (
          <li key={d.dia}>
            <strong>{mostrarDia(d.dia)}</strong>
            {' · '}
            aproximadamente {Math.round(d.esperado)} pedidos
          </li>
        ))}
      </ol>
      {mostrarMae && (
        <p className="muted pequeno">
          MAE histórico: {Number(run.mae_historico).toFixed(2)} pedidos
          en {run.bloques_mae} bloques de evaluación. No es un margen de error garantizado.
        </p>
      )}
      <p className="muted pequeno">
        {run.disclaimer || (
          'Esta estimación es orientativa, no una garantía. Registrar más ventas de forma constante ' +
          'permitirá evaluar y personalizar mejor las predicciones.'
        )}
      </p>
      <p className="muted pequeno">
        Último registro: {mostrarDia(run.ultima_venta)}. Actualizado con los datos disponibles
        el {mostrarDia(run.fecha_origen)}.
      </p>
      <p className="muted pequeno">Este cálculo todavía no genera compras ni alertas automáticas.</p>
    </section>
  )
}

export default function PronosticoAdaptativo() {
  const negocio = useNegocio()
  const punto = usePunto()
  const puntos = usePuntos()
  const ids = useMemo(
    () => punto != null ? [punto] : puntos.filter((p) => p.activo).map((p) => p.id),
    [punto, puntos],
  )
  const [resultado, setResultado] = useState<PronosticoRespuestaV2 | null>(null)

  useEffect(() => {
    let activo = true
    const negocioId = negocio?.id
    setResultado(null)
    if (negocioId != null && ids.length > 0)
      void cargarPronosticoV2(negocioId, ids)
        .then((respuesta) => {
          if (activo) setResultado(respuesta)
        })
        .catch(() => {
          if (activo) setResultado({ estado: 'pendiente', puntos: [] })
        })
    return () => { activo = false }
  }, [negocio?.id, ids])

  if (!negocio) return null
  const visible = resultado?.estado === 'disponible'
    ? resultado.puntos.filter((p) => ids.includes(p.run.punto_id))
    : []
  if (!visible.length)
    return (
      <section className="panel intel-modelo">
        <span className="intel-etiqueta">En construcción</span>
        <h2 className="subtitulo">🔮 Estimación de demanda</h2>
        <p className="muted">
          Estamos preparando estimaciones basadas en las ventas de tu negocio.
          Mientras tanto, sigue registrando tus ventas para mejorar la información disponible.
        </p>
      </section>
    )
  const hoy = diaHoy(negocio.zona || 'America/Mexico_City')
  return (
    <>
      {visible.map((p) => (
        <VistaPunto
          key={p.run.id}
          datos={p}
          nombre={ids.length > 1 ? puntos.find((x) => x.id === p.run.punto_id)?.nombre : undefined}
          hoy={hoy}
        />
      ))}
    </>
  )
}
