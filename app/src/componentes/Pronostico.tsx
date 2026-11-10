// Pronóstico de ventas de los próximos días (Prophet). Lo calcula cada madrugada un trabajo aparte
// (prediccion/pronostico_nocturno.py en GitHub Actions); aquí solo se muestra, con su nivel de confianza.
import { useEffect, useState } from 'react'
import { cargarPronostico, useNegocio, usePunto, usePuntos } from '../data/store'
import type { Confianza, DiaPronostico, ModeloPronostico, Pronostico } from '../data/tipos'
import { dinero } from '../formato'

export const CONFIANZA: Record<Confianza, { texto: string; clase: string }> = {
  baja: { texto: 'Confianza baja', clase: 'alerta' },
  media: { texto: 'Confianza media', clase: 'media' },
  alta: { texto: 'Confianza alta', clase: 'ok' },
}

const hoyLocal = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const comoFecha = (dia: string) => new Date(`${dia}T12:00:00`)
const largo = (dia: string) => comoFecha(dia).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })
const corto = (dia: string) =>
  `${comoFecha(dia).toLocaleDateString('es-CO', { weekday: 'short' }).replace('.', '').slice(0, 2)} ${comoFecha(dia).getDate()}`

// undefined = cargando · null = no se pudo leer
export function usePronostico(): Pronostico | null | undefined {
  const negocio = useNegocio()
  const [p, setP] = useState<Pronostico | null | undefined>(undefined)
  useEffect(() => {
    let vivo = true
    setP(undefined)
    void cargarPronostico().then((x) => vivo && setP(x))
    return () => {
      vivo = false
    }
  }, [negocio?.id])
  return p
}

export default function PronosticoVentas() {
  const p = usePronostico()
  const punto = usePunto()
  const puntos = usePuntos()
  if (p === undefined) return null
  const ids = punto != null ? [punto] : puntos.filter((x) => x.activo).map((x) => x.id)
  const modelos = ids.flatMap((id) => p?.modelos.filter((m) => m.puntoId === id) ?? [])
  if (!p || modelos.length === 0)
    return (
      <div className="panel">
        <h2 className="subtitulo">Pronóstico de los próximos días</h2>
        <p className="muted pequeno">
          Todavía no hay pronóstico para {punto != null ? 'este punto' : 'tus puntos'}. Se calcula cada madrugada a partir de las
          ventas registradas.
        </p>
      </div>
    )
  const hoy = hoyLocal()
  return (
    <>
      {modelos.map((m) => (
        <PronosticoPunto
          key={m.puntoId}
          modelo={m}
          nombre={ids.length > 1 ? puntos.find((x) => x.id === m.puntoId)?.nombre : undefined}
          dias={p.dias.filter((d) => d.puntoId === m.puntoId && d.dia >= hoy)}
        />
      ))}
    </>
  )
}

function PronosticoPunto({ modelo, nombre, dias }: { modelo: ModeloPronostico; nombre?: string; dias: DiaPronostico[] }) {
  const [activa, setActiva] = useState<number | null>(null)
  const c = CONFIANZA[modelo.confianza]
  const max = Math.max(1, ...dias.map((d) => d.maximo))
  const detalle = (d: DiaPronostico) =>
    `${largo(d.dia)}: ${dinero(d.esperado)} (entre ${dinero(d.minimo)} y ${dinero(d.maximo)})${d.evento ? ` · ${d.evento}` : ''}`
  const fuertes = [...dias].sort((a, b) => b.esperado - a.esperado).slice(0, 3)
  const total = dias.reduce((s, d) => s + d.esperado, 0)
  const calculado = new Date(modelo.generadoEn).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

  return (
    <div className="panel pronostico">
      <div className="pronostico-cabeza">
        <h2 className="subtitulo">Pronóstico de los próximos días{nombre ? ` · ${nombre}` : ''}</h2>
        <span className={`etiqueta ${c.clase}`}>{c.texto}</span>
      </div>

      {dias.length === 0 ? (
        <p className="muted pequeno">{modelo.nota}</p>
      ) : (
        <>
          <p className="pronostico-total">
            <strong>{dinero(total)}</strong> esperados en {dias.length} {dias.length === 1 ? 'día' : 'días'}
            <span className="muted pequeno">
              {' '}
              · entre {dinero(dias.reduce((s, d) => s + d.minimo, 0))} y {dinero(dias.reduce((s, d) => s + d.maximo, 0))}
            </span>
          </p>
          <p className="muted pequeno lectura" aria-live="polite">
            {activa != null ? detalle(dias[activa]) : 'Barra: lo esperado · recuadro: el rango probable (8 de cada 10 veces)'}
          </p>
          <div className="grafico" role="list" aria-label="Ventas esperadas por día">
            {dias.map((d, i) => (
              <div
                key={d.dia}
                role="listitem"
                tabIndex={0}
                aria-label={detalle(d)}
                className={`columna ${activa === i ? 'activa' : ''}`}
                onMouseEnter={() => setActiva(i)}
                onMouseLeave={() => setActiva(null)}
                onFocus={() => setActiva(i)}
                onBlur={() => setActiva(null)}
                onClick={() => setActiva(i)}
              >
                <div className="pista">
                  <div
                    className="rango"
                    style={{ bottom: `${(d.minimo / max) * 100}%`, height: `${Math.max(1, ((d.maximo - d.minimo) / max) * 100)}%` }}
                  />
                  <div className="relleno" style={{ height: `${Math.max(2, (d.esperado / max) * 100)}%` }} />
                </div>
                <span className={`eje ${d.evento ? 'con-evento' : ''}`}>{corto(d.dia)}</span>
              </div>
            ))}
          </div>
          <div className="pronostico-fuertes">
            <span className="muted pequeno">Días más fuertes</span>
            <ol>
              {fuertes.map((d) => (
                <li key={d.dia}>
                  <strong>{largo(d.dia)}</strong> · {dinero(d.esperado)}
                  {d.evento && <span className="muted"> · {d.evento}</span>}
                </li>
              ))}
            </ol>
          </div>
          <p className="muted pequeno">{modelo.nota}</p>
        </>
      )}
      <p className="muted pequeno">
        Calculado el {calculado} con {modelo.diasDatos} días de ventas ({modelo.desde} a {modelo.hasta}).
        {modelo.maeProphet != null && modelo.maeBase != null && (
          <>
            {' '}
            Error promedio por día: {dinero(modelo.maeProphet)} el pronóstico y {dinero(modelo.maeBase)} el promedio de 30 días.
          </>
        )}
      </p>
    </div>
  )
}
