// Cobro con el datáfono Mercado Pago Point: al tocar "Cobrar" con Tarjeta, el monto aparece solo en el datáfono
// y la venta se registra cuando Mercado Pago confirma el pago. Lo usan la caja del computador y la del celular.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNegocio, usePunto } from '../data/store'
import type { MetodoPago } from '../data/tipos'
import { dinero } from '../formato'
import {
  cancelarPoint,
  cobrarPoint,
  configPoint,
  estadoPoint,
  PENDIENTE,
  simularPoint,
  textoEstado,
  vincularPoint,
  type CobroPoint,
  type ConfigPoint,
} from '../point'

export type ResultadoPoint = { ok: true; metodo: MetodoPago; cobroId: number } | { ok: false }

export function useCobroPoint(): {
  disponible: boolean
  // Pregunta de nuevo (la terminal se pudo asignar con esta pantalla abierta)
  usar: () => Promise<boolean>
  cobrar: (monto: number) => Promise<ResultadoPoint>
  vincular: (cobroId: number, numero: string) => void
  dialogo: ReactNode
} {
  const negocio = useNegocio()
  const punto = usePunto()
  const [config, setConfig] = useState<ConfigPoint | null>(null)
  const [monto, setMonto] = useState<number | null>(null)
  const resolver = useRef<((r: ResultadoPoint) => void) | null>(null)
  // Pago aprobado cuya venta no se alcanzó a registrar (p. ej. sin internet): no se vuelve a cobrar
  const aprobado = useRef<{ monto: number; metodo: MetodoPago; cobroId: number } | null>(null)

  useEffect(() => {
    setConfig(null)
    if (negocio?.pais !== 'MX') return
    let vivo = true
    void configPoint().then((r) => vivo && setConfig('error' in r ? null : r))
    return () => {
      vivo = false
    }
  }, [negocio?.id, negocio?.pais, punto])

  const usar = useCallback(async () => {
    if (negocio?.pais !== 'MX') return false
    const r = await configPoint()
    if ('error' in r) return false
    setConfig(r)
    return r.activo
  }, [negocio?.pais])

  const cobrar = useCallback((m: number) => {
    const a = aprobado.current
    if (a && a.monto === m) return Promise.resolve<ResultadoPoint>({ ok: true, metodo: a.metodo, cobroId: a.cobroId })
    return new Promise<ResultadoPoint>((res) => {
      resolver.current = res
      setMonto(m)
    })
  }, [])

  const terminar = (r: ResultadoPoint) => {
    if (r.ok && monto != null) aprobado.current = { monto, metodo: r.metodo, cobroId: r.cobroId }
    setMonto(null)
    resolver.current?.(r)
    resolver.current = null
  }

  const vincular = useCallback((cobroId: number, numero: string) => {
    if (aprobado.current?.cobroId === cobroId) aprobado.current = null
    void vincularPoint(cobroId, numero)
  }, [])

  return {
    disponible: Boolean(config?.activo),
    usar,
    cobrar,
    vincular,
    dialogo: monto != null ? <DialogoPoint monto={monto} prueba={config?.modo === 'prueba'} onFin={terminar} /> : null,
  }
}

function DialogoPoint({ monto, prueba, onFin }: { monto: number; prueba: boolean; onFin: (r: ResultadoPoint) => void }) {
  const dialogo = useRef<HTMLDialogElement>(null)
  const [cobro, setCobro] = useState<CobroPoint | null>(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [intento, setIntento] = useState(0)

  useEffect(() => {
    const d = dialogo.current
    if (d && !d.open) d.showModal()
    return () => d?.close()
  }, [])

  // Manda el cobro al datáfono (y otra vez con "Intentar otra vez")
  useEffect(() => {
    let vivo = true
    setCobro(null)
    setError('')
    void cobrarPoint(monto).then((r) => {
      if (!vivo) return
      if ('error' in r) setError(r.error)
      else setCobro(r)
    })
    return () => {
      vivo = false
    }
  }, [monto, intento])

  // Mientras esté pendiente, pregunta cada 2,5 s cómo va
  const id = cobro?.id
  const pendiente = cobro != null && PENDIENTE.includes(cobro.estado)
  useEffect(() => {
    if (id == null || !pendiente) return
    let vivo = true
    const t = setInterval(() => {
      void estadoPoint(id).then((r) => {
        if (vivo && !('error' in r)) setCobro((c) => (c && c.id === r.id ? { ...r, cancelando: c.cancelando && PENDIENTE.includes(r.estado) } : c))
      })
    }, 2500)
    return () => {
      vivo = false
      clearInterval(t)
    }
  }, [id, pendiente])

  // Aprobado: se muestra un momento y sigue con la venta
  useEffect(() => {
    if (cobro?.estado !== 'processed') return
    navigator.vibrate?.(40)
    const t = setTimeout(() => onFin({ ok: true, metodo: cobro.metodo, cobroId: cobro.id }), 1200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cobro?.estado])

  const cancelar = async () => {
    if (!cobro) return onFin({ ok: false })
    setOcupado(true)
    const r = await cancelarPoint(cobro.id)
    setOcupado(false)
    if ('error' in r) return setError(r.error)
    setCobro(r)
  }

  const simular = async (resultado: 'processed' | 'failed', tipo?: 'credit_card' | 'debit_card') => {
    if (!cobro) return
    setOcupado(true)
    const r = await simularPoint(cobro.id, resultado, tipo)
    setOcupado(false)
    if ('error' in r) setError(r.error)
  }

  const terminado = cobro != null && !pendiente
  const fallo = (terminado && cobro.estado !== 'processed') || (cobro == null && error !== '')
  const clase = cobro?.estado === 'processed' ? 'ok' : fallo ? 'mal' : 'espera'

  return (
    <dialog
      ref={dialogo}
      className="dialogo-point"
      aria-labelledby="point-titulo"
      aria-live="polite"
      onCancel={(e) => {
        e.preventDefault()
        if (fallo) onFin({ ok: false })
      }}
    >
      <h3 id="point-titulo">Cobro con datáfono</h3>
      <div className={`point-monto ${clase}`}>{dinero(monto)}</div>
      <p className="point-estado">
        {cobro ? textoEstado(cobro) : error || 'Enviando el cobro al datáfono…'}
      </p>
      {cobro && error && <p className="aviso alerta">{error}</p>}
      {prueba && <p className="muted pequeno">Modo prueba: no se mueve dinero real.</p>}

      {pendiente && prueba && cobro.estado !== 'creando' && (
        <div className="en-fila">
          <button className="boton" disabled={ocupado} onClick={() => void simular('processed', 'debit_card')}>
            Simular aprobado
          </button>
          <button className="boton" disabled={ocupado} onClick={() => void simular('failed')}>
            Simular rechazado
          </button>
        </div>
      )}

      <div className="acciones">
        {fallo ? (
          <>
            <button className="boton" onClick={() => onFin({ ok: false })}>
              Cerrar
            </button>
            <button className="boton primario" onClick={() => setIntento((n) => n + 1)}>
              Intentar otra vez
            </button>
          </>
        ) : (
          !terminado && (
            <button className="boton" disabled={ocupado || cobro?.cancelando || cobro == null} onClick={() => void cancelar()}>
              Cancelar cobro
            </button>
          )
        )}
      </div>
    </dialog>
  )
}
