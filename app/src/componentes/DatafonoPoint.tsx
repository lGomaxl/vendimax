// Configuración → Datáfono Mercado Pago Point: qué terminal cobra en este punto.
// Solo el equipo de VendiMax (admin): la cuenta de Mercado Pago es una sola por ahora. Solo negocios de México.
import { useEffect, useState } from 'react'
import { puntoDeTrabajo, useNegocio, useNube, usePunto, usePuntos } from '../data/store'
import { asignarTerminal, terminalesPoint, type TerminalesPoint } from '../point'

export default function DatafonoPoint() {
  const negocio = useNegocio()
  const { admin } = useNube()
  const puntoSel = usePunto()
  const puntos = usePuntos()
  const [datos, setDatos] = useState<TerminalesPoint | null>(null)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const punto = puntoDeTrabajo()
  const nombrePunto = puntos.find((p) => p.id === punto)?.nombre ?? ''

  const cargar = async () => {
    setError('')
    const r = await terminalesPoint()
    if ('error' in r) return setError(r.error)
    setDatos(r)
  }
  useEffect(() => {
    setDatos(null)
    if (admin && negocio?.pais === 'MX' && punto != null) void cargar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admin, negocio?.id, negocio?.pais, puntoSel])

  if (!admin || negocio?.pais !== 'MX') return null

  const asignar = async (terminal: string | null) => {
    setOcupado(true)
    setError('')
    setAviso('')
    const r = await asignarTerminal(terminal)
    setOcupado(false)
    if ('error' in r) return setError(r.error)
    setAviso(
      terminal == null
        ? 'Listo: este punto ya no cobra con datáfono.'
        : r.pdv === 'pdv'
          ? 'Terminal asignada y pasada a modo PDV. Reiníciala y revisa en Más opciones → Configuraciones → Modo de vinculación que diga "Punto de Venta (PDV)".'
          : 'Terminal virtual de prueba asignada. Ya puedes cobrar con Tarjeta en este punto y simular el resultado.',
    )
    void cargar()
  }

  return (
    <section className="seccion-config">
      <h2 className="subtitulo">Datáfono Mercado Pago Point</h2>
      <p className="muted pequeno">
        Con un Point Smart 2 en modo PDV, al cobrar con Tarjeta el monto aparece solo en el datáfono y la venta se registra
        cuando Mercado Pago aprueba el pago. Una terminal por punto.
      </p>
      {punto == null ? (
        <p className="aviso">Elige arriba el punto de venta para asignarle su datáfono.</p>
      ) : (
        <div className="panel">
          <p>
            <strong>{nombrePunto}</strong>
            {datos && (
              <span className="muted pequeno">
                {' '}
                · {datos.actual ? `Terminal: ${datos.actual}` : 'Sin datáfono'} · Modo {datos.modo === 'prueba' ? 'prueba (sin dinero real)' : 'producción'}
              </span>
            )}
          </p>
          {!datos && !error && <p className="muted pequeno">Consultando Mercado Pago…</p>}
          {datos && (
            <div className="lista-terminales">
              {datos.terminales.map((t) => (
                <div key={t.id} className="en-fila">
                  <span>
                    {t.id} <span className="muted pequeno">· {t.modo || 'sin modo'}</span>
                  </span>
                  <button className="boton" disabled={ocupado || t.id === datos.actual} onClick={() => void asignar(t.id)}>
                    {t.id === datos.actual ? 'Asignada' : 'Usar en este punto'}
                  </button>
                </div>
              ))}
              {datos.virtual && (
                <div className="en-fila">
                  <span>
                    Terminal virtual de prueba <span className="muted pequeno">· {datos.virtual}</span>
                  </span>
                  <button className="boton" disabled={ocupado || datos.virtual === datos.actual} onClick={() => void asignar(datos.virtual)}>
                    {datos.virtual === datos.actual ? 'Asignada' : 'Usar en este punto'}
                  </button>
                </div>
              )}
              {datos.terminales.length === 0 && !datos.virtual && (
                <p className="muted pequeno">
                  No hay terminales en tu cuenta. Vincula el Point escaneando su QR con la app de Mercado Pago.
                </p>
              )}
              {datos.actual && (
                <button className="boton" disabled={ocupado} onClick={() => void asignar(null)}>
                  Quitar datáfono de este punto
                </button>
              )}
            </div>
          )}
          {aviso && <p className="aviso ok">{aviso}</p>}
          {error && <p className="aviso alerta">{error}</p>}
        </div>
      )}
    </section>
  )
}
