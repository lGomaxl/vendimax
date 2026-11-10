// Página pública del QR (/<negocio>/registro): el comprador se registra, ve su tarjeta de sellos
// y escribe el código que le da la caja para sumar los sellos de su compra.
// No pide sesión: habla con la nube por las funciones públicas de data/publico.ts.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { aplicarTema } from '../tema'
import TarjetaSellos from '../componentes/TarjetaSellos'
import { canjearCodigo, miTarjeta, negocioPublico, registrarme, type NegocioPublico, type TarjetaPublica } from '../data/publico'
import { DIAS_CODIGO, normalizarCodigo, sellosDe } from '../data/sellos'
import { dinero, ponerPais } from '../formato'
import { estiloMarca, LogoNegocio } from '../componentes/MarcaNegocio'
import PoliticaDatos from './Privacidad'
import TerminosTarjeta from './Terminos'

// Celular y clave se recuerdan en el celular del propio cliente para no pedirlos cada vez
// (lo viejo, solo el celular, ya no sirve: se pide la clave)
type Recordado = { telefono: string; clave: string }
const claveRecordar = (negocioId: number) => `vendimax:mi-tarjeta:${negocioId}`
const leerRecordado = (negocioId: number): Recordado | null => {
  try {
    const r = JSON.parse(localStorage.getItem(claveRecordar(negocioId)) ?? 'null') as Partial<Recordado> | null
    return r && typeof r.telefono === 'string' && typeof r.clave === 'string' ? (r as Recordado) : null
  } catch {
    return null
  }
}
const recordar = (negocioId: number, r: Recordado | null) => {
  try {
    if (r) localStorage.setItem(claveRecordar(negocioId), JSON.stringify(r))
    else localStorage.removeItem(claveRecordar(negocioId))
  } catch {
    // sin almacenamiento: solo dura mientras la página esté abierta
  }
}

function Aviso({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div className="registro">
      <div className="panel">
        <h1>{titulo}</h1>
        <p className="muted">{texto}</p>
      </div>
    </div>
  )
}

// vista: páginas legales del negocio (/<slug>/privacidad, /<slug>/terminos); sin vista, el registro y la tarjeta
export default function Registro({ slug, id, vista }: { slug?: string; id?: number; vista?: 'privacidad' | 'terminos' }) {
  const [negocio, setNegocio] = useState<NegocioPublico | null | 'cargando' | 'error'>('cargando')
  const [tarjeta, setTarjeta] = useState<TarjetaPublica | null>(null)
  const [buscando, setBuscando] = useState(false)

  // La página del cliente final siempre va en claro, con el color del negocio
  useEffect(() => aplicarTema('claro'), [])

  useEffect(() => {
    let vivo = true
    void negocioPublico({ slug, id }).then(async (n) => {
      if (!vivo) return
      // Moneda del país del negocio antes de pintar precios y mínimos
      if (n && n !== 'error') ponerPais(n.pais)
      setNegocio(n)
      if (!n || n === 'error' || vista) return
      // Si ya se registró en este celular, se abre su tarjeta directo
      const r = leerRecordado(n.id)
      if (!r) return recordar(n.id, null)
      setBuscando(true)
      const t = await miTarjeta(n.id, r.telefono, r.clave)
      if (!vivo) return
      setBuscando(false)
      if (!('error' in t)) setTarjeta(t)
      else if (!/conexión/.test(t.error)) recordar(n.id, null)
    })
    return () => {
      vivo = false
    }
  }, [slug, id, vista])

  if (negocio === 'cargando' || buscando) return <Aviso titulo="Cargando…" texto="Un momento, estamos abriendo tu tarjeta." />
  if (negocio === 'error')
    return <Aviso titulo="Sin conexión" texto="No pudimos abrir la página. Revisa tu internet y vuelve a intentarlo." />
  if (!negocio)
    return <Aviso titulo="Enlace no disponible" texto="Este código ya no está activo. Pregunta en el negocio por el nuevo." />

  const abrir = (t: TarjetaPublica | null) => {
    recordar(negocio.id, t ? { telefono: t.cliente.telefono, clave: t.cliente.clave } : null)
    setTarjeta(t)
  }

  return (
    <div className="registro" style={estiloMarca(negocio.color)}>
      <div className="cabeza-registro">
        <LogoNegocio negocio={negocio} />
      </div>
      {vista === 'privacidad' ? (
        <PoliticaDatos negocio={negocio} />
      ) : vista === 'terminos' ? (
        <TerminosTarjeta negocio={negocio} />
      ) : tarjeta ? (
        <MiTarjeta negocio={negocio} tarjeta={tarjeta} onCambio={setTarjeta} onSalir={() => abrir(null)} />
      ) : (
        <Formulario negocio={negocio} onListo={abrir} />
      )}
      <p className="muted pequeno centrado">
        Hecho con VendiMax
        {vista !== 'terminos' && (
          <>
            {' · '}
            <a className="enlace-politica" href={`/${negocio.slug}/terminos`} target="_blank" rel="noopener">
              Términos
            </a>
          </>
        )}
        {vista !== 'privacidad' && (
          <>
            {' · '}
            <a className="enlace-politica" href={`/${negocio.slug}/privacidad`} target="_blank" rel="noopener">
              {negocio.pais === 'MX' ? 'Aviso de privacidad' : 'Tratamiento de datos'}
            </a>
          </>
        )}
      </p>
    </div>
  )
}

function Formulario({ negocio, onListo }: { negocio: NegocioPublico; onListo: (t: TarjetaPublica) => void }) {
  const { fidelidad } = negocio
  const [modo, setModo] = useState<'nuevo' | 'entrar'>('nuevo')
  const [nombre, setNombre] = useState('')
  const [telefono, setTelefono] = useState('')
  const [clave, setClave] = useState('')
  const [cumple, setCumple] = useState('')
  const [autoriza, setAutoriza] = useState(false)
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const digitos = telefono.replace(/\D/g, '')
  const valido = digitos.length >= 7 && /^\d{4}$/.test(clave) && (modo === 'entrar' || (nombre.trim().length >= 2 && autoriza))

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    if (!valido || enviando) return
    setEnviando(true)
    const r =
      modo === 'entrar'
        ? await miTarjeta(negocio.id, telefono, clave)
        : await registrarme(negocio.id, { nombre, telefono, clave, cumple: cumple ? cumple.slice(5) : undefined, autoriza })
    setEnviando(false)
    if ('error' in r) return setError(r.error)
    onListo(r)
  }

  return (
    <div className="panel">
      <h1>{modo === 'nuevo' ? 'Tu tarjeta de fidelidad' : 'Entra a tu tarjeta'}</h1>
      {modo === 'nuevo' && (
        <>
          <p className="muted">
            Junta {fidelidad.meta} sellos y te llevas <strong>{fidelidad.premio.toLowerCase()}</strong>. ¡Tu primera
            compra cuenta doble ({fidelidad.bonoPrimera} sellos)!
            {fidelidad.minimo > 0 && ` Suma sello toda compra desde ${dinero(fidelidad.minimo)}.`}
          </p>
          <TarjetaSellos sellos={0} meta={fidelidad.meta} sello={negocio.sello} />
        </>
      )}
      <form className="formulario" onSubmit={enviar}>
        {modo === 'nuevo' && (
          <label>
            Nombre
            <input
              className="campo"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              autoComplete="name"
              placeholder="Ej: Laura"
              required
            />
          </label>
        )}
        <label>
          Celular (WhatsApp)
          <input
            className="campo"
            type="tel"
            inputMode="tel"
            value={telefono}
            onChange={(e) => (setTelefono(e.target.value), setError(''))}
            autoComplete="tel"
            placeholder={negocio.pais === 'MX' ? 'Ej: 55 1234 5678' : 'Ej: 300 123 4567'}
            required
          />
        </label>
        <label>
          {modo === 'nuevo' ? 'Crea una clave de 4 números' : 'Tu clave de 4 números'}
          <input
            className="campo"
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            value={clave}
            onChange={(e) => (setClave(e.target.value.replace(/\D/g, '').slice(0, 4)), setError(''))}
            autoComplete={modo === 'nuevo' ? 'new-password' : 'current-password'}
            required
          />
          {modo === 'nuevo' && (
            <span className="muted pequeno">Recuérdala: la necesitas para entrar desde otro celular.</span>
          )}
        </label>
        {modo === 'nuevo' && (
          <label>
            Cumpleaños <span className="muted pequeno">(opcional, para un detalle ese día)</span>
            <input className="campo" type="date" value={cumple} onChange={(e) => setCumple(e.target.value)} />
          </label>
        )}
        {modo === 'nuevo' && (
          <label className="autoriza">
            <input type="checkbox" checked={autoriza} onChange={(e) => (setAutoriza(e.target.checked), setError(''))} required />
            <span>
              Acepto los{' '}
              <a href={`/${negocio.slug}/terminos`} target="_blank" rel="noopener">
                términos de la tarjeta
              </a>{' '}
              {negocio.pais === 'MX' ? (
                <>
                  y doy mi consentimiento para que {negocio.nombre} trate mis datos (nombre, celular y cumpleaños) para
                  manejarla y enviarme beneficios, según su{' '}
                  <a href={`/${negocio.slug}/privacidad`} target="_blank" rel="noopener">
                    aviso de privacidad
                  </a>
                  .
                </>
              ) : (
                <>
                  y autorizo a {negocio.nombre} a tratar mis datos (nombre, celular y cumpleaños) para manejarla y
                  enviarme beneficios, según su{' '}
                  <a href={`/${negocio.slug}/privacidad`} target="_blank" rel="noopener">
                    política de tratamiento de datos
                  </a>
                  .
                </>
              )}
            </span>
          </label>
        )}
        {error && <p className="aviso alerta">{error}</p>}
        <button className="boton primario grande" disabled={!valido || enviando}>
          {enviando ? 'Un momento…' : modo === 'nuevo' ? 'Obtener mi tarjeta' : 'Ver mi tarjeta'}
        </button>
      </form>
      <p className="centrado">
        <button className="enlace cambiar-modo" onClick={() => (setModo(modo === 'nuevo' ? 'entrar' : 'nuevo'), setError(''))}>
          {modo === 'nuevo' ? '¿Ya tienes tarjeta? Entra con tu celular y tu clave' : 'No tengo tarjeta, quiero registrarme'}
        </button>
      </p>
    </div>
  )
}

function MiTarjeta({
  negocio,
  tarjeta: t,
  onCambio,
  onSalir,
}: {
  negocio: NegocioPublico
  tarjeta: TarjetaPublica
  onCambio: (t: TarjetaPublica) => void
  onSalir: () => void
}) {
  const { fidelidad } = negocio
  const { cliente } = t
  const tarjeta = sellosDe(cliente.canjes, t.compras, t.comprasConSello, fidelidad)
  const [codigo, setCodigo] = useState('')
  const [validando, setValidando] = useState(false)
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null)
  // Cada canje vuelve a montar la tarjeta para que la animación arranque de cero
  const [anim, setAnim] = useState({ vez: 0, nuevos: 0 })

  // Si la caja anula una venta o entrega el premio, la tarjeta se pone al día al volver a la página
  const refrescar = useCallback(async () => {
    const nueva = await miTarjeta(negocio.id, cliente.telefono, cliente.clave)
    if (!('error' in nueva)) onCambio(nueva)
    return nueva
  }, [negocio.id, cliente.telefono, cliente.clave, onCambio])
  useEffect(() => {
    const alVolver = () => document.visibilityState === 'visible' && void refrescar()
    document.addEventListener('visibilitychange', alVolver)
    return () => document.removeEventListener('visibilitychange', alVolver)
  }, [refrescar])

  const validar = async (e: FormEvent) => {
    e.preventDefault()
    if (validando) return
    setValidando(true)
    const antes = tarjeta.sellos
    const r = await canjearCodigo(negocio.id, cliente.telefono, cliente.clave, codigo)
    if (!r.ok) {
      setValidando(false)
      setAviso({ ok: false, texto: r.motivo })
      navigator.vibrate?.(120)
      return
    }
    const nueva = await refrescar()
    setValidando(false)
    const despues = !('error' in nueva) ? sellosDe(nueva.cliente.canjes, nueva.compras, nueva.comprasConSello, fidelidad).sellos : antes
    const nuevos = Math.max(0, despues - antes)
    setAnim((a) => ({ vez: a.vez + 1, nuevos }))
    setCodigo('')
    setAviso({
      ok: true,
      texto:
        nuevos > 0
          ? `¡Compra validada! +${nuevos} ${nuevos === 1 ? 'sello' : 'sellos'}.`
          : 'Compra validada. Tu tarjeta ya estaba llena: reclama tu premio en la caja.',
    })
    // Un toquecito por cada sello, al ritmo de la animación
    navigator.vibrate?.(Array.from({ length: nuevos }, () => [25, 255]).flat())
  }

  return (
    <div className="panel tarjeta-cliente">
      <div className="saludo">
        <div>
          <span className="muted pequeno">Tarjeta de</span>
          <h1>{cliente.nombre}</h1>
        </div>
        <span className="contador-sellos">
          <strong>{tarjeta.sellos}</strong>/{fidelidad.meta}
        </span>
      </div>

      <TarjetaSellos
        key={anim.vez}
        sellos={tarjeta.sellos}
        meta={fidelidad.meta}
        premio={fidelidad.premio}
        sello={negocio.sello}
        nuevos={anim.vez ? anim.nuevos : 0}
      />

      {tarjeta.compras === 0 && (
        <p className="muted pequeno">
          En tu primera compra{fidelidad.minimo > 0 && ` desde ${dinero(fidelidad.minimo)}`} te marcamos{' '}
          {fidelidad.bonoPrimera} sellos de una.
        </p>
      )}

      <form className="validar-codigo" onSubmit={validar}>
        <label htmlFor="codigo">¿Compraste? Pide tu código en la caja y escríbelo aquí</label>
        <div className="fila-codigo">
          <input
            id="codigo"
            className={`campo codigo ${aviso && !aviso.ok ? 'error' : ''}`}
            value={codigo}
            onChange={(e) => (setCodigo(normalizarCodigo(e.target.value).slice(0, 6)), setAviso(null))}
            placeholder="ABC123"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
          />
          <button className="boton primario" disabled={codigo.length < 6 || validando}>
            {validando ? '…' : 'Validar'}
          </button>
        </div>
        {aviso && (
          <p className={`aviso ${aviso.ok ? 'ok' : 'alerta'}`} role="status">
            {aviso.texto}
          </p>
        )}
        <p className="muted pequeno">El código sirve una sola vez y dura {DIAS_CODIGO} días.</p>
      </form>

      <p className="centrado">
        <button className="enlace muted pequeno" onClick={onSalir}>
          No soy {cliente.nombre.split(' ')[0]}
        </button>
      </p>
    </div>
  )
}
