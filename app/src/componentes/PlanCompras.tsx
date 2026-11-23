// Plan de compras y perecederos (public.plan_compras en la base):
//  - Comprar pronto: cuándo cada insumo llega a su mínimo al ritmo de gasto de las ventas reales, menos los días
//    que tarda el proveedor = fecha límite para comprar.
//  - Se puede dañar: con la vida útil desde la última entrada, lo que sobraría sin gastarse cuando venza.
// Lo mismo le llega al jefe por Telegram (aviso inmediato y mensaje de la mañana).
import { useEffect, useState } from 'react'
import { supabase } from '../data/nube'
import { useDatos, useNegocio, usePunto } from '../data/store'
import type { Unidad } from '../data/tipos'
import { cantidadLegible } from '../pedidoInventario'
import { diaLocal, idiomaActual } from '../formato'

type Fila = {
  punto_id: number
  punto: string
  insumo_id: number
  nombre: string
  unidad: Unidad
  hay: number
  minimo: number | null
  consumo_dia: number
  dias_entrega: number | null
  fecha_minimo: string | null
  comprar_antes: string | null
  pedir: number
  vida_util_dias: number | null
  entrada: string | null
  vence: string | null
  sobraria: number
}

const hoyLocal = () => diaLocal(new Date().toISOString())
const sumarDias = (dia: string, dias: number) => {
  const d = new Date(`${dia}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}
const fechaCorta = (dia: string) =>
  new Intl.DateTimeFormat(idiomaActual(), {
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date(`${dia}T12:00:00Z`))

export default function PlanCompras() {
  const negocio = useNegocio()
  const punto = usePunto()
  const { insumos, pedidos } = useDatos()
  const [filas, setFilas] = useState<Fila[] | null>(null)

  // Se vuelve a pedir cuando cambian las ventas o el inventario (tiempo real de la app)
  useEffect(() => {
    if (!negocio) return
    let vivo = true
    void supabase.rpc('plan_compras', { p_negocio: negocio.id, p_punto: punto }).then(({ data, error }) => {
      if (vivo && !error) setFilas((data ?? []) as Fila[])
    })
    return () => void (vivo = false)
  }, [negocio, punto, insumos, pedidos])

  if (!filas) return null
  const hoy = hoyLocal()
  const limite7 = sumarDias(hoy, 7)
  const comprar = filas.filter((f) => f.comprar_antes && f.comprar_antes <= limite7)
  const danos = filas.filter((f) => f.sobraria > 0).sort((a, b) => (a.vence ?? '').localeCompare(b.vence ?? ''))
  const varios = new Set(filas.map((f) => f.punto_id)).size > 1
  const sinEntrega = insumos.filter((i) => i.stockMinimo != null && i.diasEntrega == null).length
  const sinVida = insumos.filter((i) => i.vidaUtilDias == null).length

  return (
    <div className="panel plan-compras">
      <h2>🛒 Comprar a tiempo</h2>
      <p className="muted pequeno">
        Fecha límite = el día que llegas al mínimo, al ritmo de gasto de tus ventas, menos los días que tarda el proveedor.
      </p>
      {comprar.length === 0 ? (
        <p className="muted">Nada por comprar en los próximos 7 días.</p>
      ) : (
        <ul className="pc-lista">
          {comprar.map((f) => {
            const urgente = f.comprar_antes! <= hoy
            return (
              <li key={`${f.punto_id}-${f.insumo_id}`}>
                <span className={`pc-fecha ${urgente ? 'urgente' : ''}`}>
                  {urgente ? 'Hoy' : `Antes del ${fechaCorta(f.comprar_antes!)}`}
                </span>
                <span className="pc-nombre">
                  <strong>{f.nombre}</strong>
                  {varios && <span className="muted"> · {f.punto}</span>}
                  <span className="muted pequeno">
                    Hay {cantidadLegible(f.hay, f.unidad)} · gastas ~{cantidadLegible(f.consumo_dia, f.unidad)}/día · mínimo{' '}
                    {cantidadLegible(f.minimo ?? 0, f.unidad)}
                    {f.dias_entrega ? ` · el proveedor tarda ${f.dias_entrega} d` : ''}
                  </span>
                </span>
                <span className="pc-pedir">Pedir {cantidadLegible(f.pedir, f.unidad)}</span>
              </li>
            )
          })}
        </ul>
      )}

      <h3 className="pc-subtitulo">🥀 Se puede dañar</h3>
      {danos.length === 0 ? (
        <p className="muted pequeno">Nada en riesgo con la vida útil que tienes configurada.</p>
      ) : (
        <ul className="pc-lista">
          {danos.map((f) => (
            <li key={`d-${f.punto_id}-${f.insumo_id}`}>
              <span className={`pc-fecha ${f.vence! <= hoy ? 'urgente' : 'aviso'}`}>
                {f.vence! < hoy ? 'Venció' : `Vence ${fechaCorta(f.vence!)}`}
              </span>
              <span className="pc-nombre">
                <strong>{f.nombre}</strong>
                {varios && <span className="muted"> · {f.punto}</span>}
                <span className="muted pequeno">
                  Entró el {fechaCorta(f.entrada!)} · aguanta {f.vida_util_dias} d · al ritmo de hoy sobrarían{' '}
                  {cantidadLegible(f.sobraria, f.unidad)}
                </span>
              </span>
              <span className="pc-pedir aviso">Úsalo primero o haz una promo</span>
            </li>
          ))}
        </ul>
      )}
      {(sinEntrega > 0 || sinVida > 0) && (
        <p className="muted pequeno pc-nota">
          Para que esto sea exacto, pon en Inventario (editar insumo) los <strong>días que tarda el proveedor</strong>
          {sinEntrega > 0 ? ` (faltan ${sinEntrega})` : ''} y la <strong>vida útil</strong> de lo que se daña
          {sinVida > 0 ? ` (sin vida útil: ${sinVida})` : ''}.
        </p>
      )}
    </div>
  )
}
