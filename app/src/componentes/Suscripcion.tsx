// Suscripción de VendiMax en Configuración (solo el dueño) y el aviso de arriba cuando se acerca el fin de la prueba
// o del mes pagado. México: suscripción automática de Mercado Pago. Colombia: un pago por mes con Wompi.
import { useEffect, useState } from 'react'
import { useNegocio } from '../data/store'
import { dinero } from '../formato'
import {
  cancelarSuscripcion,
  DIAS_GRACIA,
  estadoSuscripcion,
  leerSuscripcion,
  pagarSuscripcion,
  revisarSuscripcion,
  vigencia,
  type EstadoSuscripcion,
} from '../suscripcion'

const fecha = (iso: string | Date | null) =>
  iso ? new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }) : ''

const PROVEEDOR: Record<string, string> = { mercadopago: 'Mercado Pago', wompi: 'Wompi', manual: 'Pago registrado por VendiMax' }

export default function Suscripcion() {
  const negocio = useNegocio()!
  const [s, setS] = useState<EstadoSuscripcion | null>(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [cancelando, setCancelando] = useState(false)

  useEffect(() => {
    // Al volver de pagar (Mercado Pago o Wompi) se le pregunta al proveedor por si el aviso aún no llegó
    const q = new URLSearchParams(location.search)
    const volvio = q.has('suscripcion') || q.has('preapproval_id')
    const transaccion = q.get('id') ?? undefined
    if (volvio) history.replaceState(null, '', location.pathname)
    let vivo = true
    ;(volvio ? revisarSuscripcion(negocio.id, transaccion) : estadoSuscripcion(negocio.id)).then((r) => {
      if (!vivo) return
      if ('error' in r) setError(r.error)
      else setS(r)
    })
    return () => {
      vivo = false
    }
  }, [negocio.id])

  const pagar = async () => {
    setOcupado(true)
    setError('')
    const r = await pagarSuscripcion(negocio.id)
    if ('error' in r) {
      setOcupado(false)
      return setError(r.error)
    }
    location.href = r.url
  }

  const revisar = async () => {
    setOcupado(true)
    const r = await revisarSuscripcion(negocio.id)
    setOcupado(false)
    if ('error' in r) setError(r.error)
    else setS(r)
  }

  const cancelar = async () => {
    setOcupado(true)
    const r = await cancelarSuscripcion(negocio.id)
    setOcupado(false)
    setCancelando(false)
    if ('error' in r) return setError(r.error)
    const nuevo = await estadoSuscripcion(negocio.id)
    if (!('error' in nuevo)) setS(nuevo)
  }

  if (!s)
    return (
      <div className="panel">
        <h2 className="subtitulo">Suscripción de VendiMax</h2>
        {error ? <p className="aviso alerta">{error}</p> : <p className="muted">Cargando…</p>}
      </div>
    )

  const v = vigencia(s)
  const precio = `${dinero(s.precio.monto, s.pais)} ${s.precio.moneda} al mes`
  const mx = s.pais === 'MX'

  return (
    <div className="panel suscripcion">
      <h2 className="subtitulo">Suscripción de VendiMax</h2>

      {s.plan === 'cortesia' ? (
        <p>Este negocio no paga suscripción (cortesía de VendiMax).</p>
      ) : (
        <>
          <div className="suscripcion-estado">
            <strong>
              {v.bloqueada
                ? 'Vencida: no se puede vender'
                : v.vencida
                  ? `Vencida: tienes ${DIAS_GRACIA} días de gracia`
                  : s.plan === 'prueba' && !s.pagadoHasta
                    ? 'Mes de prueba gratis'
                    : s.automatica
                      ? 'Activa · pago automático'
                      : 'Activa'}
            </strong>
            <span className="muted">
              {v.vencida
                ? `Venció el ${fecha(v.hasta)}.`
                : `${s.plan === 'prueba' && !s.pagadoHasta ? 'Gratis' : 'Pagado'} hasta el ${fecha(v.hasta)} (${v.dias === 1 ? 'falta 1 día' : `faltan ${v.dias} días`}).`}
            </span>
          </div>
          <p className="muted">
            {precio}. {mx ? 'Se cobra solo cada mes a tu tarjeta con Mercado Pago.' : 'Pagas cada mes con Wompi: tarjeta, PSE, Nequi o Bancolombia.'} Si
            se vence, tienes {DIAS_GRACIA} días de gracia; después no se puede abrir caja ni vender hasta pagar. Tus datos no se borran.
          </p>

          {s.puedePagar && (
            <div className="acciones-fila">
              {mx && s.automatica ? (
                cancelando ? (
                  <>
                    <span>¿Cancelar el pago automático? Lo ya pagado sigue valiendo hasta el {fecha(v.hasta)}.</span>
                    <button className="boton peligro" disabled={ocupado} onClick={cancelar}>
                      Sí, cancelar
                    </button>
                    <button className="boton" disabled={ocupado} onClick={() => setCancelando(false)}>
                      No
                    </button>
                  </>
                ) : (
                  <button className="boton" onClick={() => setCancelando(true)}>
                    Cancelar pago automático
                  </button>
                )
              ) : (
                <button className="boton primario" disabled={ocupado || !s.disponible} onClick={pagar}>
                  {ocupado
                    ? 'Abriendo…'
                    : mx
                      ? s.plan === 'prueba' && !s.pagadoHasta
                        ? 'Activar pago automático'
                        : 'Pagar con Mercado Pago'
                      : 'Pagar un mes con Wompi'}
                </button>
              )}
              <button className="boton" disabled={ocupado} onClick={revisar}>
                Ya pagué: revisar
              </button>
            </div>
          )}
          {mx && !s.automatica && s.plan === 'prueba' && !s.pagadoHasta && (
            <p className="muted pequeno">
              Si lo activas durante la prueba, el primer cobro llega cuando termina el mes gratis ({fecha(v.hasta)}).
            </p>
          )}
          {!s.disponible && <p className="muted pequeno">El cobro en línea aún no está activo. Escríbele al equipo de VendiMax.</p>}
          {!s.puedePagar && <p className="muted pequeno">Solo el dueño del negocio puede pagar la suscripción.</p>}
        </>
      )}

      {error && <p className="aviso alerta">{error}</p>}

      {s.pagos.length > 0 && (
        <>
          <h3 className="subtitulo pequeno">Pagos</h3>
          {s.pagos.map((p) => (
            <div key={p.id} className="linea-detalle">
              <span>
                {fecha(p.creado_en)} <span className="muted pequeno">{PROVEEDOR[p.proveedor] ?? p.proveedor}</span>
              </span>
              <span className={p.estado === 'aprobado' ? '' : 'texto-falta'}>
                {dinero(p.monto, s.pais)} {p.moneda} · {p.estado === 'aprobado' ? `hasta el ${fecha(p.periodo_hasta)}` : 'rechazado'}
              </span>
            </div>
          ))}
        </>
      )}

      <p className="muted pequeno">
        Ver los <a href="/terminos" target="_blank" rel="noopener">términos y condiciones</a>.
      </p>
    </div>
  )
}

// Aviso arriba del Inicio: faltan 5 días o menos (sin pago automático) o ya venció
export function AvisoSuscripcion() {
  const negocio = useNegocio()
  const [s, setS] = useState<Awaited<ReturnType<typeof leerSuscripcion>>>(null)
  useEffect(() => {
    if (negocio) leerSuscripcion(negocio.id).then(setS)
  }, [negocio])
  if (!negocio || !s || s.plan === 'cortesia') return null
  const v = vigencia(s)
  if (v.dias > 5 || (s.automatica && !v.vencida)) return null
  const irAPagar = () => {
    history.pushState(null, '', `/${negocio.slug}/configuracion`)
    dispatchEvent(new PopStateEvent('popstate'))
  }
  return (
    <div className={`aviso ${v.vencida ? 'alerta' : ''} aviso-suscripcion`}>
      <span>
        {v.bloqueada
          ? 'Tu suscripción de VendiMax venció: no se puede abrir caja ni vender hasta pagar.'
          : v.vencida
            ? `Tu suscripción venció el ${fecha(v.hasta)}. Tienes ${DIAS_GRACIA} días de gracia para pagar.`
            : `${s.plan === 'prueba' && !s.pagadoHasta ? 'Tu mes de prueba' : 'Tu mes pagado'} termina el ${fecha(v.hasta)} (${v.dias === 1 ? 'falta 1 día' : `faltan ${v.dias} días`}).`}
      </span>
      <button className="boton primario" onClick={irAPagar}>
        Pagar
      </button>
    </div>
  )
}
