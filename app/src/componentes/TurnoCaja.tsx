// Caja del punto (computador): abrir con la base de efectivo, ver el turno y cerrarla.
// La caja es una por local: si la abre el computador, el celular de caja de ese punto también puede vender.
import { useState } from 'react'
import { abrirCaja, cerrarCaja, empleadosDePunto, useApertura, useDatos, useEncargado, usePunto, usePuntos } from '../data/store'
import ResponsableCaja, { paseDe, RESPONSABLE_VACIO, responsableListo, type Responsable } from './ResponsableCaja'
import type { Cierre } from '../data/tipos'
import { etiquetaPago } from '../pagos'
import { diaLocal, dinero } from '../formato'
import { ElegirPuntoAviso } from './SelectorPunto'

const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })
const textoDiferencia = (d: number) => (d === 0 ? 'cuadra' : d > 0 ? `sobran ${dinero(d)}` : `faltan ${dinero(-d)}`)

export default function TurnoCaja() {
  const punto = usePunto()
  const activos = usePuntos().filter((p) => p.activo)
  if (punto == null && activos.length > 1) return <ElegirPuntoAviso para="abrir o cerrar la caja" />
  return <Turno />
}

function Turno() {
  const apertura = useApertura()
  const { pedidos, egresos, cierres, cuentas, puntos, cajeros } = useDatos()
  const encargado = useEncargado()
  const punto = usePunto() ?? puntos.find((p) => p.activo)?.id
  const nombrePunto = puntos.find((p) => p.id === punto)?.nombre ?? ''
  const [base, setBase] = useState('')
  const [contado, setContado] = useState('')
  const [nota, setNota] = useState('')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [ultimo, setUltimo] = useState<Cierre | null>(null)
  // Empleado que responde por la caja (con su PIN). Si el punto no tiene empleados, se abre sin PIN.
  const empleados = empleadosDePunto(cajeros, punto)
  const [responsable, setResponsable] = useState<Responsable>(RESPONSABLE_VACIO)

  const hoy = diaLocal(new Date().toISOString())
  const cierresHoy = cierres.filter((c) => c.puntoId === punto && diaLocal(c.hasta) === hoy)

  const abrir = async () => {
    if (empleados.length > 0 && !responsableListo(responsable)) return setError('Elige el responsable de caja y que ponga su PIN.')
    setEnviando(true)
    setError('')
    const p = await paseDe(responsable)
    const err = 'error' in p ? p.error : await abrirCaja(Number(base) || 0, p.pase)
    setEnviando(false)
    setResponsable(RESPONSABLE_VACIO)
    if (err) return setError(err)
    setBase('')
    setUltimo(null)
  }

  if (!apertura)
    return (
      <>
        <section className="panel formulario turno-caja">
          <h2 className="subtitulo">Caja cerrada{nombrePunto && ` · ${nombrePunto}`}</h2>
          <p className="muted">Abre la caja para poder vender. Escribe con cuánto efectivo arranca (billetes y monedas para dar vueltas).</p>
          {ultimo && (
            <p className={`aviso ${ultimo.diferencia === 0 ? 'ok' : 'alerta'}`}>
              Caja cerrada: {ultimo.ventas} ventas por {dinero(ultimo.total)} · efectivo {textoDiferencia(ultimo.diferencia)}.
            </p>
          )}
          <label>
            Base de efectivo
            <input className="campo" type="number" min={0} inputMode="numeric" placeholder="0" value={base} onChange={(e) => setBase(e.target.value)} />
          </label>
          {empleados.length > 0 ? (
            <ResponsableCaja empleados={empleados} valor={responsable} onCambio={(r) => (setResponsable(r), setError(''))} />
          ) : (
            <p className="muted pequeno">
              Este punto no tiene empleados con PIN: la caja queda a tu nombre. Agrégalos en Configuración → Cajeros.
            </p>
          )}
          {error && <p className="aviso alerta">{error}</p>}
          <div className="en-fila">
            <button
              className="boton primario grande"
              disabled={enviando || (empleados.length > 0 && !responsableListo(responsable))}
              onClick={() => void abrir()}
            >
              {enviando ? 'Abriendo…' : `Abrir caja${Number(base) > 0 ? ` con ${dinero(Number(base))}` : ''}`}
            </button>
          </div>
        </section>
        <CierresDeHoy cierres={cierresHoy} />
      </>
    )

  const desde = new Date(apertura.abiertaEn).getTime()
  const delTurno = pedidos.filter((p) => p.puntoId === apertura.puntoId && new Date(p.fecha).getTime() >= desde)
  const validas = delTurno.filter((p) => p.estado !== 'anulado')
  const anuladas = pedidos.filter((p) => p.puntoId === apertura.puntoId && p.anuladoEn && new Date(p.anuladoEn).getTime() >= desde)
  const efectivo = validas.filter((p) => p.metodo === 'efectivo').reduce((s, p) => s + p.total, 0)
  const gastos = egresos
    .filter((e) => e.puntoId === apertura.puntoId && e.metodo === 'efectivo' && e.creadoEn && new Date(e.creadoEn).getTime() >= desde)
    .reduce((s, e) => s + e.valor, 0)
  const esperado = apertura.base + efectivo - gastos
  const etiquetas = [...new Set(validas.map((p) => etiquetaPago(p.metodo, p.cuenta)))]
  const porMetodo = etiquetas
    .map((m) => ({ m, total: validas.filter((p) => etiquetaPago(p.metodo, p.cuenta) === m).reduce((s, p) => s + p.total, 0) }))
    .sort((a, b) => b.total - a.total)
  const abiertas = cuentas.filter((k) => k.puntoId === apertura.puntoId)
  const diferencia = (Number(contado) || 0) - esperado

  // Cerrar: PIN de un empleado del punto (por defecto el responsable). El dueño puede cerrar sin PIN.
  const pideCierre = apertura.cajeroId != null && empleados.length > 0
  const cerrar = async () => {
    if (pideCierre && encargado && !responsableListo(responsable)) return setError('Pide el PIN del responsable para cerrar.')
    setEnviando(true)
    setError('')
    const p = await paseDe(responsable)
    const r = 'error' in p ? p : await cerrarCaja(Number(contado) || 0, nota, p.pase)
    setEnviando(false)
    setResponsable(RESPONSABLE_VACIO)
    if ('error' in r) return setError(r.error)
    setUltimo(r.cierre)
    setContado('')
    setNota('')
  }

  return (
    <>
      <section className="panel formulario turno-caja">
        <h2 className="subtitulo">
          Caja abierta{nombrePunto && ` · ${nombrePunto}`}
        </h2>
        <p className="muted">
          Desde las {hora(apertura.abiertaEn)} · {apertura.cajeroId != null ? 'responsable' : 'la abrió'}{' '}
          <strong>{apertura.abiertaPor}</strong> · base {dinero(apertura.base)}
        </p>

        <div className="cards sin-margen">
          <div className="card">
            <div className="muted">Vendido en el turno</div>
            <div className="value">{dinero(validas.reduce((s, p) => s + p.total, 0))}</div>
            <div className="muted pequeno">
              {validas.length} {validas.length === 1 ? 'venta' : 'ventas'}
              {anuladas.length > 0 && ` · ${anuladas.length} anuladas`}
            </div>
          </div>
          <div className="card">
            <div className="muted">Efectivo que debe haber</div>
            <div className="value">{dinero(esperado)}</div>
            <div className="muted pequeno">
              base {dinero(apertura.base)} + ventas {dinero(efectivo)}
              {gastos > 0 && ` − gastos ${dinero(gastos)}`}
            </div>
          </div>
        </div>

        {porMetodo.map(({ m, total }) => (
          <div key={m} className="linea-detalle">
            <span>{m}</span>
            <span>{dinero(total)}</span>
          </div>
        ))}

        {abiertas.length > 0 && (
          <p className="aviso alerta">
            Hay {abiertas.length} {abiertas.length === 1 ? 'cuenta abierta' : 'cuentas abiertas'} ({abiertas.map((k) => k.nombre).join(', ')}).
            Cóbralas o cancélalas en Ventas antes de cerrar.
          </p>
        )}

        <label>
          Efectivo contado
          <input className="campo" type="number" min={0} inputMode="numeric" placeholder="0" value={contado} onChange={(e) => setContado(e.target.value)} />
        </label>
        {contado !== '' && (
          <p className={`aviso ${diferencia === 0 ? 'ok' : 'alerta'}`}>
            {diferencia === 0 ? 'Cuadra exacto.' : diferencia > 0 ? `Sobran ${dinero(diferencia)}.` : `Faltan ${dinero(-diferencia)}.`}
          </p>
        )}
        <label>
          Nota <span className="muted pequeno">(opcional)</span>
          <input className="campo" maxLength={500} value={nota} onChange={(e) => setNota(e.target.value)} />
        </label>
        {pideCierre && (
          <ResponsableCaja
            empleados={empleados}
            titulo="Quién cierra"
            valor={responsable.cajeroId == null && responsable.pin === '' && encargado ? { cajeroId: apertura.cajeroId ?? null, pin: '' } : responsable}
            onCambio={(r) => (setResponsable(r), setError(''))}
            opcional={encargado ? undefined : 'Como dueño puedes cerrar sin PIN (si el responsable se fue sin cerrar). El turno sigue a su nombre.'}
          />
        )}
        {error && <p className="aviso alerta">{error}</p>}
        <div className="en-fila">
          <button className="boton primario grande" disabled={enviando || contado === '' || abiertas.length > 0} onClick={() => void cerrar()}>
            {enviando ? 'Cerrando…' : 'Cerrar caja'}
          </button>
        </div>
      </section>
      <CierresDeHoy cierres={cierresHoy} />
    </>
  )
}

function CierresDeHoy({ cierres }: { cierres: Cierre[] }) {
  if (cierres.length === 0) return null
  return (
    <section className="panel tabla-envoltura">
      <h2 className="subtitulo">Cierres de hoy</h2>
      <table className="tabla">
        <thead>
          <tr>
            <th>Turno</th>
            <th>Cerró</th>
            <th className="derecha">Ventas</th>
            <th className="derecha">Total</th>
            <th className="derecha">Esperado</th>
            <th className="derecha">Contado</th>
            <th className="derecha">Diferencia</th>
          </tr>
        </thead>
        <tbody>
          {cierres.map((c) => (
            <tr key={c.id}>
              <td>
                {hora(c.desde)} a {hora(c.hasta)}
              </td>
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
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
