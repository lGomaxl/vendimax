// Asistente comercial independiente de Ayuda: solo consulta snapshots autorizados.
// La tarjeta de Intelligence abre una vista de conversación; regresar no borra los mensajes.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNegocio, useNube, usePunto, usePuntos } from '../data/store'
import { supabase } from '../data/nube'

type Punto = { id: number; nombre: string }
type Respuesta = {
  texto?: string; error?: string; modo?: 'gemini' | 'respaldo'; aviso?: string
  etapa?: string
}
type Mensaje = { pregunta: string; texto: string; modo?: Respuesta['modo']; aviso?: string }
const EJEMPLOS = [
  '¿Cuántos pedidos se venden por día?',
  '¿Qué productos se venden más?',
  '¿Qué artículos suelen comprarse juntos?',
]

function mensajeError(error?: string, status?: number, etapa?: string): string {
  if (status === 401 || error === 'sesion') return 'Tu sesión expiró o no se pudo validar. Cierra sesión y vuelve a entrar.'
  if (status === 429 || error === 'limite') return 'Se hicieron muchas consultas. Intenta de nuevo en unos minutos.'
  if (error === 'sin-resultados') return 'No hay un informe visible para esta sucursal y tu usuario. Verifica que puedas abrir el resumen en Intelligence.'
  if (error === 'informe-invalido') return 'El informe guardado no tiene el formato esperado. Necesita una nueva publicación.'
  if (error === 'alcance' || error === 'origen' || error === 'acceso') return 'No se autorizó esta consulta. Comprueba tu sesión y la sucursal.'
  if (error === 'pregunta') return 'Revisa la pregunta e inténtalo otra vez.'
  if (error === 'consulta' || etapa === 'informe') return 'Supabase no pudo entregar el informe al asistente. Revisa los permisos y los logs del Worker.'
  if (etapa === 'autenticacion') return 'El servidor no pudo validar la sesión con Supabase. Intenta entrar de nuevo.'
  if (etapa === 'limite') return 'El servidor no pudo verificar el límite de consultas. Revisa la configuración del Worker.'
  if (error === 'backend' || status === 502 || status === 503) return 'El servidor del asistente tuvo un problema. Revisa los logs del Worker.'
  return 'No se pudo obtener el informe. Comprueba la conexión e inténtalo de nuevo.'
}

function Consulta({ negocioId, puntos, abierto, onAbrir, onCerrar }: {
  negocioId: number; puntos: Punto[]; abierto: boolean; onAbrir: () => void; onCerrar: () => void
}) {
  const [punto, setPunto] = useState(puntos[0].id)
  const [pregunta, setPregunta] = useState('')
  const [mensajes, setMensajes] = useState<Mensaje[]>([])
  const [cargando, setCargando] = useState(false)
  const controlador = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const hiloRef = useRef<HTMLDivElement>(null)
  useEffect(() => () => controlador.current?.abort(), [])
  useEffect(() => {
    if (abierto) inputRef.current?.focus()
  }, [abierto])
  useEffect(() => {
    if (abierto && mensajes.length) hiloRef.current?.scrollTo({ top: hiloRef.current.scrollHeight, behavior: 'smooth' })
  }, [abierto, mensajes])
  useEffect(() => {
    if (!abierto) return
    function tecla(e: KeyboardEvent) {
      if (e.key === 'Escape') onCerrar()
    }
    document.addEventListener('keydown', tecla)
    return () => document.removeEventListener('keydown', tecla)
  }, [abierto, onCerrar])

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
          historial: mensajes.slice(-3).map(m => m.pregunta.slice(0,300)),
        }),
        signal: control.signal,
      })
      const tipo = res.headers.get('content-type') || ''
      if (!tipo.includes('application/json')) {
        setMensajes(a => [...a, {
          pregunta: texto,
          texto: 'La ruta del asistente no devolvió JSON (HTTP ' + res.status + '). Comprueba que /api/inteligencia-agente llegue al Worker y no a la página de Vite.',
        }])
        return
      }
      const respuesta = await res.json() as Respuesta
      if (control.signal.aborted) return
      setMensajes(a => [...a, {
        pregunta: texto,
        texto: res.ok && respuesta.texto ? respuesta.texto : mensajeError(respuesta.error, res.status, respuesta.etapa),
        modo: res.ok ? respuesta.modo : undefined,
        aviso: res.ok ? respuesta.aviso : 'HTTP ' + res.status + (respuesta.etapa ? ' · etapa: ' + respuesta.etapa : ''),
      }])
    } catch {
      if (!control.signal.aborted)
        setMensajes(a => [...a, { pregunta: texto, texto: 'No pudimos conectar con el servidor del asistente. Comprueba tu red y el estado del Worker.' }])
    } finally {
      if (!control.signal.aborted) setCargando(false)
    }
  }

  function abrirConPregunta(texto: string) {
    onAbrir()
    void consultar(texto)
  }
  function enviar(e: FormEvent) { e.preventDefault(); void consultar(pregunta) }

  if (!abierto) {
    return <section className="panel vm-assistant-teaser" aria-labelledby="vm-assistant-title">
      <div className="vm-assistant-teaser-head">
        <span className="vm-assistant-icon" aria-hidden="true">✦</span>
        <div>
          <span className="vm-intel-eyebrow">03 / Pregúntale a tus números</span>
          <h2 id="vm-assistant-title">Asistente de VendiMax</h2>
          <p className="muted">Resuelve dudas sobre tus ventas con los datos de esta sucursal.</p>
        </div>
        <button className="boton primario vm-assistant-open" type="button" onClick={onAbrir}>
          Abrir chat <span aria-hidden="true">↗</span>
        </button>
      </div>
      <div className="vm-assistant-teaser-suggestions" aria-label="Preguntas recomendadas">
        {EJEMPLOS.map(texto => <button key={texto} type="button" onClick={() => abrirConPregunta(texto)}>
          {texto}<span aria-hidden="true">↗</span>
        </button>)}
      </div>
    </section>
  }

  return <section className="vm-assistant-chat" aria-labelledby="vm-chat-title">
    <header className="vm-assistant-chat-header">
      <button className="vm-assistant-back" type="button" onClick={onCerrar}
        aria-label="Volver a Inteligencia"><span aria-hidden="true">←</span> <span>Volver a Inteligencia</span></button>
      <div className="vm-assistant-chat-identity">
        <span className="vm-assistant-icon" aria-hidden="true">✦</span>
        <div>
          <span className="vm-intel-eyebrow">Asistente de tu negocio</span>
          <h2 id="vm-chat-title">Asistente de VendiMax</h2>
          <p className="muted">Respuestas a partir de los informes de {puntos.find(p => p.id === punto)?.nombre ?? 'tu sucursal'}.</p>
        </div>
      </div>
      {puntos.length > 1 && <div className="vm-assistant-branches" role="group" aria-label="Sucursal para consultar">
        {puntos.map(p => <button key={p.id} type="button" className={'vm-segment ' + (punto === p.id ? 'activo' : '')}
          aria-pressed={punto === p.id} onClick={() => cambiarPunto(p.id)}>{p.nombre}</button>)}
      </div>}
    </header>
    <div className="vm-assistant-chat-body" ref={hiloRef} aria-live="polite" aria-label="Conversación del asistente">
      {!mensajes.length && <div className="vm-assistant-chat-empty">
        <span className="vm-assistant-icon" aria-hidden="true">✦</span>
        <h3>¿Qué quieres saber de tu negocio?</h3>
        <p className="muted">El asistente consulta los resultados disponibles. No cambia ventas, inventario ni compras.</p>
        <div className="vm-assistant-suggestions">
          {EJEMPLOS.map(texto => <button key={texto} type="button" onClick={() => void consultar(texto)}
            disabled={cargando}>{texto}<span aria-hidden="true">↗</span></button>)}
        </div>
      </div>}
      {mensajes.length > 0 && <div className="vm-assistant-thread">
        {mensajes.map((m, i) => <article className="vm-assistant-turn" key={i}>
          <div className="vm-assistant-question">{m.pregunta}</div>
          <div className="vm-assistant-response">
            <strong>{m.modo === 'gemini' ? 'Explicación con Gemini' : m.modo === 'respaldo' ? 'Respuesta verificada del informe' : 'Asistente'}</strong>
            <p>{m.texto}</p>
            {m.aviso && <small>{m.aviso}</small>}
          </div>
        </article>)}
      </div>}
      {cargando && <p className="muted pequeno vm-assistant-thinking" role="status">Consultando el informe…</p>}
    </div>
    <form className="vm-assistant-form vm-assistant-chat-form" onSubmit={enviar}>
      <label htmlFor="vm-assistant-question">Tu pregunta</label>
      <div className="vm-assistant-composer">
        <input id="vm-assistant-question" ref={inputRef} className="campo" type="text"
          placeholder="Ej. ¿Qué debería revisar hoy?" maxLength={600}
          value={pregunta} onChange={e => setPregunta(e.target.value)}/>
        <button className="boton primario" disabled={!pregunta.trim() || cargando}>
          {cargando ? 'Consultando…' : 'Consultar'}
        </button>
      </div>
      <p className="muted pequeno vm-assistant-privacy">
        No incluyas datos personales ni contraseñas. Gemini puede explicar evidencias anonimizadas
        para responder con mayor naturalidad; los números proceden del informe. Si la IA falla, se usa una respuesta verificada.
      </p>
    </form>
  </section>
}

export default function AgenteInteligencia({ puntoElegido, abierto, onAbrir, onCerrar }: {
  puntoElegido?: number | null; abierto: boolean; onAbrir: () => void; onCerrar: () => void
}) {
  const negocio = useNegocio(), nube = useNube(), punto = usePunto(), puntos = usePuntos()
  if (!negocio || ![1, 12].includes(negocio.id) || nube.estado !== 'listo' || nube.anonima || !nube.correo) return null
  const fijo = nube.puntosFijos[negocio.id]
  const permitidos = negocio.id === 1 ? [1, 5] : negocio.id === 19 ? [18] : [11]
  const visibles = puntos.filter(p => p.activo && permitidos.includes(p.id)
    && (punto == null || p.id === punto) && (puntoElegido == null || p.id === puntoElegido) && (fijo == null || fijo === p.id))
  if (!visibles.length) return null
  return <Consulta key={JSON.stringify([nube.correo, negocio.id, visibles.map(p => p.id)])}
    negocioId={negocio.id} puntos={visibles} abierto={abierto} onAbrir={onAbrir} onCerrar={onCerrar}/>
}
