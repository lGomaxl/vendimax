// Solicitudes de inventario para el jefe (dueño o equipo): las que piden los cajeros desde la caja del celular.
// Pendiente → Aprobar / Rechazar. Aprobada → pedir al proveedor por WhatsApp y, cuando llegue, confirmar lo que se
// compró: se suma al inventario del punto (con valor, queda también como egreso).
import { useState } from 'react'
import { confirmarCompra, responderSolicitud, useDatos, useNegocio, useNube } from '../data/store'
import { NOMBRE_METODO, type Insumo, type MetodoPago, type Solicitud } from '../data/tipos'
import { dinero, unidadCorta } from '../formato'
import { cantidadLegible, linkWhatsApp } from '../pedidoInventario'

const METODOS = Object.keys(NOMBRE_METODO) as MetodoPago[]

export const ESTADO_SOLICITUD: Record<Solicitud['estado'], { texto: string; clase: string }> = {
  pendiente: { texto: 'Esperando al jefe', clase: 'alerta' },
  aprobada: { texto: 'Aprobada: por comprar', clase: 'ok' },
  rechazada: { texto: 'Rechazada', clase: 'agotado' },
  comprada: { texto: 'Comprada y sumada', clase: 'ok' },
}

export const haceCuanto = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (min < 1) return 'ahora'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} h`
  return new Date(iso).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' })
}

// Abiertas (pendientes y aprobadas) del punto elegido, o de todos
export function useSolicitudesAbiertas() {
  const { solicitudes } = useDatos()
  return solicitudes.filter((s) => s.estado === 'pendiente' || s.estado === 'aprobada')
}

export default function SolicitudesInventario({ titulo = true }: { titulo?: boolean }) {
  const { caja } = useNube()
  const abiertas = useSolicitudesAbiertas()
  // El cajero no aprueba: solo el jefe
  if (caja || abiertas.length === 0) return null
  return (
    <div className="panel solicitudes">
      {titulo && (
        <h2 className="subtitulo">
          Solicitudes de inventario <span className="muted pequeno">({abiertas.length})</span>
        </h2>
      )}
      {abiertas.map((s) => (
        <TarjetaSolicitud key={s.id} s={s} />
      ))}
    </div>
  )
}

function TarjetaSolicitud({ s }: { s: Solicitud }) {
  const negocio = useNegocio()
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  if (!negocio) return null
  const { insumos, puntos, cajeros } = negocio.datos
  const punto = puntos.find((p) => p.id === s.puntoId)
  const cajero = cajeros.find((c) => c.id === s.cajeroId)
  const insumo = (id: number) => insumos.find((i) => i.id === id)
  const estado = ESTADO_SOLICITUD[s.estado]

  const responder = async (aprobar: boolean) => {
    setOcupado(true)
    setError((await responderSolicitud(s.id, aprobar)) ?? '')
    setOcupado(false)
  }

  const texto = [
    `📦 *Pedido · ${negocio.nombre}${punto ? ` (${punto.nombre})` : ''}*`,
    '',
    ...s.items.map((l) => {
      const i = insumo(l.insumoId)
      return `• ${i?.nombre ?? 'Insumo'}: ${i ? cantidadLegible(l.cantidad, i.unidad) : l.cantidad}`
    }),
    '',
    'Gracias.',
  ].join('\n')

  return (
    <article className="solicitud">
      <header className="solicitud-cabeza">
        <strong>
          {punto?.nombre ?? 'Punto'} · {cajero ? `pide ${cajero.nombre}` : s.origen === 'aviso' ? 'aviso automático' : 'caja'}
        </strong>
        <span className="muted pequeno">{haceCuanto(s.creadoEn)}</span>
        <span className={`etiqueta ${estado.clase}`}>{estado.texto}</span>
      </header>
      {s.items.map((l) => {
        const i = insumo(l.insumoId)
        const hay = i?.stockPorPunto?.[s.puntoId] ?? 0
        return (
          <div key={l.insumoId} className="linea-detalle">
            <span>
              {i?.nombre ?? 'Insumo borrado'}{' '}
              {i && <span className={`pequeno ${hay <= 0 ? 'texto-falta' : 'muted'}`}>hay {cantidadLegible(hay, i.unidad)}</span>}
            </span>
            <strong>{i ? cantidadLegible(l.cantidad, i.unidad) : l.cantidad}</strong>
          </div>
        )
      })}
      {s.nota && <p className="pequeno">📝 {s.nota}</p>}
      {error && <p className="aviso alerta">{error}</p>}

      {s.estado === 'pendiente' && (
        <div className="en-fila solicitud-acciones">
          <button className="boton primario" disabled={ocupado} onClick={() => void responder(true)}>
            ✅ Aprobar
          </button>
          <button className="boton" disabled={ocupado} onClick={() => void responder(false)}>
            Rechazar
          </button>
        </div>
      )}
      {s.estado === 'aprobada' && !confirmando && (
        <div className="en-fila solicitud-acciones">
          <a className="boton boton-wa" href={linkWhatsApp(texto)} target="_blank" rel="noopener noreferrer">
            📲 Pedir al proveedor
          </a>
          <button className="boton primario" onClick={() => setConfirmando(true)}>
            Ya llegó: confirmar compra
          </button>
        </div>
      )}
      {confirmando && <ConfirmarCompra s={s} insumo={insumo} onCerrar={() => setConfirmando(false)} />}
    </article>
  )
}

function ConfirmarCompra({ s, insumo, onCerrar }: { s: Solicitud; insumo: (id: number) => Insumo | undefined; onCerrar: () => void }) {
  // Por defecto llegó lo que se pidió; el jefe corrige si llegó distinto
  const [lineas, setLineas] = useState(s.items.map((l) => ({ insumoId: l.insumoId, cantidad: String(l.cantidad), valor: '' })))
  const [proveedor, setProveedor] = useState('')
  const [metodo, setMetodo] = useState<MetodoPago>('efectivo')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const numero = (t: string) => Number(t.replace(/\./g, '').replace(',', '.')) || 0
  const total = lineas.reduce((t, l) => t + numero(l.valor), 0)
  const cambiar = (i: number, campo: 'cantidad' | 'valor', v: string) =>
    setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, [campo]: v.replace(/[^\d.,]/g, '') } : l)))

  const confirmar = async () => {
    const recibido = lineas.map((l) => ({ insumoId: l.insumoId, cantidad: numero(l.cantidad), valor: numero(l.valor) }))
    if (!recibido.some((l) => l.cantidad > 0)) return setError('Escribe cuánto llegó de al menos un insumo.')
    setOcupado(true)
    const e = await confirmarCompra(s.id, recibido, proveedor.trim(), metodo)
    setOcupado(false)
    if (e) setError(e)
    else onCerrar()
  }

  return (
    <div className="confirmar-compra">
      <p className="muted pequeno">
        Corrige si llegó distinto (0 = no llegó). El valor es opcional: si lo pones, queda también en Egresos.
      </p>
      {lineas.map((l, i) => {
        const ins = insumo(l.insumoId)
        return (
          <div key={l.insumoId} className="confirmar-linea">
            <span>{ins?.nombre ?? 'Insumo'}</span>
            <label>
              <span className="muted pequeno">Llegó{ins ? ` (${unidadCorta(ins.unidad)})` : ''}</span>
              <input className="campo" inputMode="decimal" value={l.cantidad} onChange={(e) => cambiar(i, 'cantidad', e.target.value)} />
            </label>
            <label>
              <span className="muted pequeno">Valor $</span>
              <input className="campo" inputMode="numeric" placeholder="opcional" value={l.valor} onChange={(e) => cambiar(i, 'valor', e.target.value)} />
            </label>
          </div>
        )
      })}
      {total > 0 && (
        <div className="en-fila confirmar-pago">
          <input className="campo" placeholder="Proveedor (opcional)" maxLength={80} value={proveedor} onChange={(e) => setProveedor(e.target.value)} />
          <select className="campo" value={metodo} onChange={(e) => setMetodo(e.target.value as MetodoPago)}>
            {METODOS.map((m) => (
              <option key={m} value={m}>
                Pagado con {NOMBRE_METODO[m]}
              </option>
            ))}
          </select>
          <strong>Total {dinero(total)}</strong>
        </div>
      )}
      {error && <p className="aviso alerta">{error}</p>}
      <div className="en-fila solicitud-acciones">
        <button className="boton primario" disabled={ocupado} onClick={() => void confirmar()}>
          {ocupado ? 'Guardando…' : '✅ Confirmar y sumar al inventario'}
        </button>
        <button className="boton" disabled={ocupado} onClick={onCerrar}>
          Cancelar
        </button>
      </div>
    </div>
  )
}
