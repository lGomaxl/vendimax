// Asistente de negocio aislado del chat de Ayuda: solo consulta snapshots autorizados.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNegocio, useNube, usePunto, usePuntos } from '../data/store'
import { supabase } from '../data/nube'

type Punto = { id: number; nombre: string }
type Respuesta = { texto?: string; error?: string; modo?: 'gemini' | 'respaldo'; aviso?: string }
type Mensaje = { pregunta: string; texto: string; modo?: Respuesta['modo']; aviso?: string }
const EJEMPLOS = [
  '¿Cuántos pedidos se venden por día?',
  '¿Qué productos se venden más?',
  '¿Qué artículos suelen comprarse juntos?',
]

function mensajeError(error?: string, status?: number): string {
  if (status === 401 || error === 'sesion') return 'Tu sesión expiró. Vuelve a entrar a VendiMax.'
  if (status === 429 || error === 'limite') return 'Se hicieron muchas consultas. Intenta de nuevo en unos minutos.'
  if (error === 'sin-resultados') return 'Esta sucursal aún no tiene un informe disponible.'
  if (error === 'alcance' || error === 'origen') return 'No tienes acceso a esta consulta. Revisa la sucursal seleccionada.'
  if (error === 'sin-clave') return 'Gemini no está configurado en el servidor.'
  if (error === 'modelo') return 'El modelo de Gemini necesita revisión en la configuración del servidor.'
  return 'No se pudo obtener el informe. Comprueba la conexión e inténtalo de nuevo.'
}

function Consulta({ negocioId, puntos }: { negocioId: number; puntos: Punto[] }) {
  const [punto, setPunto] = useState(puntos[0].id)
  const [pregunta, setPregunta] = useState('')
  const [mensajes, setMensajes] = useState<Mensaje[]>([])
  const [cargando, setCargando] = useState(false)
  const controlador = useRef<AbortController | null>(null)
  useEffect(() => () => controlador.current?.abort(), [])

  function cambiarPunto(id: number) {
    controlador.current?.abort()
    controlador.current = null
    setCargando(false)
    setMensajes([])
    setPunto(id)
  }

  async function consultar(valor: string) {
    const texto = valor.trim()
    if (!texto || cargando || texto.length > 600 || !puntos.some(p => p.id === punto)) return
    const control = new AbortController()
    controlador.current?.abort()
    controlador.current = control
    setCargando(true)
    setPregunta('')
    try {
      const { data } = await supabase.auth.getSession()
      if (control.signal.aborted) return
      if (!data.session) {
        setMensajes(a => [...a, { pregunta: texto, texto: mensajeError('sesion') }])
        return
      }
      const res = await fetch('/api/inteligencia-agente', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + data.session.access_token,
        },
        body: JSON.stringify({
          negocio_id: negocioId, punto_id: punto, pregunta: texto, confirmar: true,
        }),
        signal: control.signal,
      })
      const respuesta = await res.json() as Respuesta
      if (control.signal.aborted) return
      setMensajes(a => [...a, {
        pregunta: texto,
        texto: res.ok && respuesta.texto ? respuesta.texto : mensajeError(respuesta.error, res.status),
        modo: res.ok ? respuesta.modo : undefined,
        aviso: res.ok ? respuesta.aviso : undefined,
      }])
    } catch {
      if (!control.signal.aborted)
        setMensajes(a => [...a, { pregunta: texto, texto: 'No pudimos conectar con el asistente. Vuelve a intentarlo.' }])
    } finally {
      if (!control.signal.aborted) setCargando(false)
    }
  }

  function enviar(e: FormEvent) { e.preventDefault(); void consultar(pregunta) }

  return <section className="panel vm-assistant" aria-labelledby="vm-assistant-title">
    <div className="vm-section-heading">
      <div>
        <span className="vm-intel-eyebrow">03 / Pregúntale a tus números</span>
        <h2 id="vm-assistant-title">Asistente de VendiMax</h2>
        <p className="muted">Te explica los resultados de tu negocio con palabras sencillas. No modifica ventas, inventario ni compras.</p>
      </div>
      <span className="vm-assistant-icon" aria-hidden="true">✦</span>
    </div>
    {puntos.length > 1 && <div className="vm-assistant-branches" role="group" aria-label="Sucursal para consultar">
      <span>Consultar sucursal:</span>
      {puntos.map(p => <button key={p.id} type="button" className={'vm-segment ' + (punto === p.id ? 'activo' : '')}
        aria-pressed={punto === p.id} onClick={() => cambiarPunto(p.id)}>{p.nombre}</button>)}
    </div>}
    <div className="vm-assistant-examples">
      <p className="muted pequeno">Puedes empezar con una pregunta:</p>
      <div className="vm-assistant-suggestions">
        {EJEMPLOS.map(texto => <button key={texto} type="button" onClick={() => void consultar(texto)}
          disabled={cargando}>{texto}<span aria-hidden="true">↗</span></button>)}
      </div>
    </div>
    {mensajes.length > 0 && <div className="vm-assistant-thread" aria-live="polite" aria-label="Respuestas del asistente">
      {mensajes.map((m, i) => <article className="vm-assistant-turn" key={i}>
        <div className="vm-assistant-question">{m.pregunta}</div>
        <div className="vm-assistant-response">
          <strong>{m.modo === 'gemini' ? 'Interpretado con Gemini' : m.modo === 'respaldo' ? 'Respuesta del informe' : 'Asistente'}</strong>
          <p>{m.texto}</p>
          {m.aviso && <small>{m.aviso}</small>}
        </div>
      </article>)}
    </div>}
    <form className="vm-assistant-form" onSubmit={enviar}>
      <label htmlFor="vm-assistant-question">Tu pregunta</label>
      <div className="vm-assistant-composer">
        <input id="vm-assistant-question" className="campo" type="text"
          placeholder="Ej. ¿Qué debería revisar hoy?" maxLength={600}
          value={pregunta} onChange={e => setPregunta(e.target.value)}/>
        <button className="boton primario" disabled={!pregunta.trim() || cargando}>
          {cargando ? 'Consultando…' : 'Consultar'}
        </button>
      </div>
    </form>
    <p className="muted pequeno vm-assistant-privacy">
      Las preguntas se envían a Gemini cuando está disponible; no incluyas nombres de clientes, teléfonos ni contraseñas.
      La respuesta se basa en informes autorizados y puede usar una consulta básica si Gemini no está disponible.
    </p>
  </section>
}

export default function AgenteInteligencia({ puntoElegido }: { puntoElegido?: number | null }) {
  const negocio = useNegocio(), nube = useNube(), punto = usePunto(), puntos = usePuntos()
  if (!negocio || ![1, 12].includes(negocio.id) || nube.estado !== 'listo' || nube.anonima || !nube.correo) return null
  const fijo = nube.puntosFijos[negocio.id]
  const permitidos = negocio.id === 1 ? [1, 5] : [11]
  const visibles = puntos.filter(p => p.activo && permitidos.includes(p.id)
    && (punto == null || p.id === punto) && (puntoElegido == null || p.id === puntoElegido) && (fijo == null || fijo === p.id))
  if (!visibles.length) return null
  return <Consulta key={JSON.stringify([nube.correo, negocio.id, visibles.map(p => p.id)])}
    negocioId={negocio.id} puntos={visibles}/>
}
