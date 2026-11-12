import { useState } from 'react'
import { useDatos, usePunto } from '../data/store'
import { type Cierre, type MetodoPago, type Pedido } from '../data/tipos'
import { etiquetaPago } from '../pagos'
import { diaLocal, dinero } from '../formato'
import { useRecordado } from '../periodo'

// Dónde termina la plata de cada método de pago.
const DESTINO: Record<MetodoPago, 'efectivo' | 'banco'> = {
  efectivo: 'efectivo',
  transferencia: 'banco',
  nequi: 'banco',
  daviplata: 'banco',
  tarjeta_credito: 'banco',
  tarjeta_debito: 'banco',
}

const suma = (ps: Pedido[]) => ps.reduce((s, p) => s + p.total, 0)

// Por defecto: del 1 del mes actual a hoy
const hoyLocal = () => diaLocal(new Date().toISOString())

export default function Caja() {
  const { pedidos, egresos, cierres, aperturas } = useDatos()
  const punto = usePunto()
  const [desde, setDesde] = useRecordado('desde', () => `${hoyLocal().slice(0, 8)}01`)
  const [hasta, setHasta] = useRecordado('hasta', hoyLocal)
  const [contadoEfectivo, setContadoEfectivo] = useState('')
  const [saldoBanco, setSaldoBanco] = useState('')

  const enRango = pedidos.filter((p) => {
    const d = diaLocal(p.fecha)
    return p.estado !== 'anulado' && d >= desde && d <= hasta
  })
  const efectivo = enRango.filter((p) => DESTINO[p.metodo] === 'efectivo')
  const banco = enRango.filter((p) => DESTINO[p.metodo] === 'banco')
  // Lo que se pagó sale de donde se pagó
  const pagos = egresos.filter((e) => e.fecha >= desde && e.fecha <= hasta)
  const pagadoEfectivo = pagos.filter((e) => DESTINO[e.metodo] === 'efectivo').reduce((s, e) => s + e.valor, 0)
  const pagadoBanco = pagos.filter((e) => DESTINO[e.metodo] === 'banco').reduce((s, e) => s + e.valor, 0)

  // Base de caja: la del PRIMER turno del periodo en cada punto (la base no es plata nueva: es lo que quedó de
  // antes en la caja, así que no se suma cada vez que se abre)
  const turnos = [
    ...cierres.map((c) => ({ puntoId: c.puntoId, desde: c.desde, base: c.base })),
    ...aperturas.map((a) => ({ puntoId: a.puntoId, desde: a.abiertaEn, base: a.base })),
  ].filter((t) => (punto == null || t.puntoId === punto) && diaLocal(t.desde) >= desde && diaLocal(t.desde) <= hasta)
  const primeros = new Map<number, (typeof turnos)[number]>()
  for (const t of turnos) {
    const y = primeros.get(t.puntoId)
    if (!y || t.desde < y.desde) primeros.set(t.puntoId, t)
  }
  const baseInicial = [...primeros.values()].reduce((s, t) => s + t.base, 0)

  const porMetodo = (ps: Pedido[]) => {
    // En transferencias, una línea por cuenta (Transferencia · Nequi, Transferencia · BBVA…)
    const m = new Map<string, Pedido[]>()
    for (const p of ps) {
      const k = etiquetaPago(p.metodo, p.cuenta)
      m.set(k, [...(m.get(k) ?? []), p])
    }
    return [...m.entries()].sort((a, b) => suma(b[1]) - suma(a[1]))
  }

  const dias = [...new Set(enRango.map((p) => diaLocal(p.fecha)))].sort().reverse()

  return (
    <>
      <div className="barra">
        <label className="en-linea">
          Desde <input className="campo" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        </label>
        <label className="en-linea">
          Hasta <input className="campo" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </label>
        <span className="espacio" />
        <span>
          Total vendido: <strong>{dinero(suma(enRango))}</strong>
        </span>
      </div>

      <div className="dos-columnas iguales">
        <Bolsillo
          titulo="Efectivo"
          descripcion="Lo que se recibió en billetes y monedas: debería estar en la caja."
          pedidos={efectivo}
          desglose={porMetodo(efectivo)}
          pagado={pagadoEfectivo}
          base={baseInicial}
          etiquetaReal="Efectivo contado"
          real={contadoEfectivo}
          onReal={setContadoEfectivo}
        />
        <Bolsillo
          titulo="Banco"
          descripcion="Transferencias, Nequi, DaviPlata y tarjetas: debería haber llegado a la cuenta."
          pedidos={banco}
          desglose={porMetodo(banco)}
          pagado={pagadoBanco}
          etiquetaReal="Saldo que ves en el banco"
          real={saldoBanco}
          onReal={setSaldoBanco}
        />
      </div>

      <CierresGuardados desde={desde} hasta={hasta} />

      <div className="panel tabla-envoltura">
        <table className="tabla">
          <thead>
            <tr>
              <th>Día</th>
              <th className="derecha">Ventas</th>
              <th className="derecha">Efectivo</th>
              <th className="derecha">Banco</th>
              <th className="derecha">Total</th>
            </tr>
          </thead>
          <tbody>
            {dias.map((d) => {
              const delDia = enRango.filter((p) => diaLocal(p.fecha) === d)
              return (
                <tr key={d}>
                  <td>{new Date(`${d}T12:00`).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                  <td className="derecha muted">{delDia.length}</td>
                  <td className="derecha">{dinero(suma(delDia.filter((p) => DESTINO[p.metodo] === 'efectivo')))}</td>
                  <td className="derecha">{dinero(suma(delDia.filter((p) => DESTINO[p.metodo] === 'banco')))}</td>
                  <td className="derecha">
                    <strong>{dinero(suma(delDia))}</strong>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {dias.length === 0 && <p className="muted vacio">No hay ventas en ese periodo.</p>}
      </div>
    </>
  )
}

// Cierres que hicieron los cajeros (o el dueño) desde la caja del celular, con lo que faltó o sobró.
function CierresGuardados({ desde, hasta }: { desde: string; hasta: string }) {
  const { cierres, puntos } = useDatos()
  const punto = usePunto()
  const lista = cierres.filter((c) => {
    const d = diaLocal(c.hasta)
    return d >= desde && d <= hasta
  })
  const faltantes = lista.filter((c) => c.diferencia < 0).reduce((s, c) => s - c.diferencia, 0)
  const anuladas = lista.reduce((s, c) => s + c.anuladas, 0)
  const nombrePunto = (c: Cierre) => puntos.find((p) => p.id === c.puntoId)?.nombre ?? ''
  const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })

  return (
    <div className="panel tabla-envoltura">
      <div className="barra">
        <h2 className="subtitulo">Cierres de caja</h2>
        <span className="espacio" />
        {lista.length > 0 && (
          <span className="muted pequeno">
            {lista.length} cierres · faltantes {dinero(faltantes)} · {anuladas} anuladas
          </span>
        )}
      </div>
      <table className="tabla">
        <thead>
          <tr>
            <th>Cuándo</th>
            {punto == null && puntos.length > 1 && <th>Punto</th>}
            <th>Cerró</th>
            <th className="derecha">Ventas</th>
            <th className="derecha">Total</th>
            <th className="derecha">Efectivo esperado</th>
            <th className="derecha">Contado</th>
            <th className="derecha">Diferencia</th>
            <th className="derecha">Anuladas</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((c) => (
            <tr key={c.id}>
              <td>
                {new Date(c.hasta).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' })}
                <div className="muted pequeno">
                  {hora(c.desde)} a {hora(c.hasta)}
                </div>
              </td>
              {punto == null && puntos.length > 1 && <td>{nombrePunto(c)}</td>}
              <td>
                {c.hechoPor}
                {c.nota && <div className="muted pequeno">“{c.nota}”</div>}
              </td>
              <td className="derecha muted">{c.ventas}</td>
              <td className="derecha">
                <strong>{dinero(c.total)}</strong>
              </td>
              <td className="derecha">{dinero(c.efectivoEsperado)}</td>
              <td className="derecha">{dinero(c.efectivoContado)}</td>
              <td className={`derecha ${c.diferencia < 0 ? 'texto-falta' : c.diferencia > 0 ? 'texto-sobra' : 'texto-ok'}`}>
                {c.diferencia === 0 ? 'Cuadra' : c.diferencia > 0 ? `+${dinero(c.diferencia)}` : `−${dinero(-c.diferencia)}`}
              </td>
              <td className="derecha">
                {c.anuladas ? (
                  <>
                    {c.anuladas} <span className="muted pequeno">({dinero(c.anuladoTotal)})</span>
                  </>
                ) : (
                  <span className="muted">0</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {lista.length === 0 && (
        <p className="muted vacio">
          No hay cierres guardados en ese periodo. Se hacen en Ingresos → Caja o en la caja del celular (“Cierre de caja”).
        </p>
      )}
    </div>
  )
}

function Bolsillo({
  titulo,
  descripcion,
  pedidos,
  desglose,
  pagado,
  base = 0,
  etiquetaReal,
  real,
  onReal,
}: {
  titulo: string
  descripcion: string
  pedidos: Pedido[]
  desglose: [string, Pedido[]][]
  pagado: number
  base?: number
  etiquetaReal: string
  real: string
  onReal: (v: string) => void
}) {
  const esperado = base + suma(pedidos) - pagado
  const diferencia = Number(real) - esperado

  return (
    <div className="panel bolsillo">
      <div className="muted">{titulo}: debería haber</div>
      <div className="value">{dinero(esperado)}</div>
      <p className="muted pequeno">
        {descripcion} {pedidos.length} ventas.
      </p>

      {base > 0 && (
        <div className="linea-detalle" title="Lo que había en la caja al abrir el primer turno del periodo. Se cuenta una sola vez.">
          <span>Base al abrir la caja</span>
          <span>{dinero(base)}</span>
        </div>
      )}
      {desglose.map(([m, ps]) => (
        <div key={m} className="linea-detalle">
          <span>
            {m} <span className="muted">({ps.length})</span>
          </span>
          <span>{dinero(suma(ps))}</span>
        </div>
      ))}
      {pagado > 0 && (
        <div className="linea-detalle">
          <span>Egresos pagados</span>
          <span>−{dinero(pagado)}</span>
        </div>
      )}

      <label>
        {etiquetaReal}
        <input className="campo" type="number" min={0} placeholder="0" value={real} onChange={(e) => onReal(e.target.value)} />
      </label>
      {real !== '' && (
        <div className={`aviso ${diferencia === 0 ? 'ok' : 'alerta'}`}>
          {diferencia === 0
            ? 'Cuadra exacto.'
            : diferencia > 0
              ? `Sobran ${dinero(diferencia)}.`
              : `Faltan ${dinero(-diferencia)}.`}
        </div>
      )}
    </div>
  )
}
