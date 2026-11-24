// Botón flotante de Ayuda con conversación tipo chat.
// Pregunta a la IA (DeepSeek, vía /api/ayuda en el servidor) con el manual de data/ayuda.ts como guía.
// Si la IA no está disponible (sin clave, sin saldo, sin internet, límite), responde con el manual local.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ARTICULOS, buscarAyuda, sugeridos, type Articulo } from '../data/ayuda'
import { useNegocio } from '../data/store'
import AgenteInteligencia from './AgenteInteligencia'

type Mensaje =
  | { de: 'persona'; texto: string }
  | { de: 'bot'; texto: string; articulo?: Articulo; opciones?: Articulo[]; ia?: boolean }

// Pregunta a la IA; devuelve null si no se pudo (y entonces se usa el manual)
async function preguntarIA(
  historial: Mensaje[],
  pantalla: string,
  negocio?: { nombre: string; minimo: number; premio: string; bonoPrimera: number; meta: number },
): Promise<string | null> {
  try {
    const r = await fetch('/api/ayuda', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mensajes: historial.map((m) => ({ de: m.de, texto: m.texto })), pantalla, negocio }),
      signal: AbortSignal.timeout(30000),
    })
    if (!r.ok) return null
    const datos = (await r.json()) as { texto?: string }
    return datos.texto ?? null
  } catch {
    return null
  }
}

export default function Ayuda({ pantalla, onIr }: { pantalla: string; onIr?: (ruta: string) => void }) {
  const negocio = useNegocio()
  const [abierta, setAbierta] = useState(false)
  const [pensando, setPensando] = useState(false)
  const [texto, setTexto] = useState('')
  const [mensajes, setMensajes] = useState<Mensaje[]>([])
  const fin = useRef<HTMLDivElement>(null)
  const campo = useRef<HTMLInputElement>(null)

  const inicio: Mensaje = {
    de: 'bot',
    texto: '¡Hola! Cuéntame qué pasó o toca uno de los problemas más comunes de esta pantalla.',
    opciones: sugeridos(pantalla).length ? sugeridos(pantalla) : ARTICULOS.slice(0, 4),
  }
  const todos = [inicio, ...mensajes]

  useEffect(() => {
    fin.current?.scrollIntoView({ block: 'end' })
  }, [mensajes, abierta, pensando])

  useEffect(() => {
    if (!abierta) return
    campo.current?.focus()
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && setAbierta(false)
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [abierta])

  const responderManual = (pregunta: string): Mensaje => {
    const r = buscarAyuda(pregunta, pantalla)
    if (r.length === 0)
      return {
        de: 'bot',
        texto:
          'Todavía no tengo eso en mi manual. Prueba con otras palabras (por ejemplo "caja", "código" o "inventario"), o mira estos temas:',
        opciones: sugeridos(pantalla).length ? sugeridos(pantalla) : ARTICULOS.slice(0, 4),
      }
    const [primero, ...otros] = r
    return { de: 'bot', texto: primero.respuesta, articulo: primero, opciones: otros.length ? otros : undefined }
  }

  const preguntar = async (e: FormEvent) => {
    e.preventDefault()
    const t = texto.trim()
    if (!t || pensando) return
    const historial: Mensaje[] = [...mensajes, { de: 'persona', texto: t }]
    setMensajes(historial)
    setTexto('')
    setPensando(true)
    const f = negocio?.datos.fidelidad
    const ia = await preguntarIA(
      historial,
      pantalla,
      negocio && f ? { nombre: negocio.nombre, minimo: f.minimo, premio: f.premio, bonoPrimera: f.bonoPrimera, meta: f.meta } : undefined,
    )
    setPensando(false)
    if (ia) {
      // La IA explica; los temas del manual que coinciden quedan como atajos (con su botón "Ir a…")
      const relacionados = buscarAyuda(t, pantalla)
      setMensajes((m) => [...m, { de: 'bot', texto: ia, ia: true, opciones: relacionados.length ? relacionados : undefined }])
    } else setMensajes((m) => [...m, responderManual(t)])
  }

  const elegir = (a: Articulo) =>
    setMensajes((m) => [
      ...m,
      { de: 'persona', texto: a.titulo },
      { de: 'bot', texto: a.respuesta, articulo: a },
    ])

  return (
    <>
      {abierta && (
        <section className="ayuda" role="dialog" aria-label="Ayuda de VendiMax">
          <header className="ayuda-cabeza">
            <div>
              <strong>Ayuda</strong>
              <span className="pequeno">Errores comunes y cómo resolverlos</span>
            </div>
            <button className="ayuda-cerrar" onClick={() => setAbierta(false)} aria-label="Cerrar ayuda">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <AgenteInteligencia />
          <div className="ayuda-mensajes" aria-live="polite">
            {todos.map((m, i) =>
              m.de === 'persona' ? (
                <p key={i} className="burbuja persona">
                  {m.texto}
                </p>
              ) : (
                <div key={i} className="burbuja bot">
                  {m.articulo && <strong className="burbuja-titulo">{m.articulo.titulo}</strong>}
                  <p className="texto-bot">{m.texto}</p>
                  {m.articulo?.pasos && (
                    <ol>
                      {m.articulo.pasos.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ol>
                  )}
                  {m.articulo?.ir && onIr && m.articulo.ir.ruta !== pantalla && (
                    <button className="boton primario ayuda-ir" onClick={() => (onIr(m.articulo!.ir!.ruta), setAbierta(false))}>
                      Ir a {m.articulo.ir.nombre}
                    </button>
                  )}
                  {m.opciones && (
                    <div className="ayuda-opciones">
                      {(m.articulo || m.ia) && (
                        <span className="pequeno muted">{m.ia ? 'Temas relacionados:' : '¿O era alguno de estos?'}</span>
                      )}
                      {m.opciones.map((a) => (
                        <button key={a.id} className="ayuda-opcion" onClick={() => elegir(a)}>
                          {a.titulo}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ),
            )}
            {pensando && (
              <div className="burbuja bot escribiendo" aria-label="Escribiendo respuesta">
                <span />
                <span />
                <span />
              </div>
            )}
            <div ref={fin} />
          </div>

          <form className="ayuda-escribir" onSubmit={preguntar}>
            <input
              ref={campo}
              className="campo"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder="Ej.: la caja no me cuadra"
              aria-label="Escribe tu pregunta"
            />
            <button className="boton primario" disabled={!texto.trim() || pensando}>
              Enviar
            </button>
          </form>
          <p className="ayuda-privacidad">Responde una IA. No escribas datos personales de clientes (nombres completos, celulares).</p>
        </section>
      )}

      <button
        className={`boton-ayuda ${abierta ? 'abierta' : ''}`}
        onClick={() => setAbierta(!abierta)}
        aria-expanded={abierta}
        aria-label={abierta ? 'Cerrar ayuda' : 'Abrir ayuda'}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12c0 4.4-4 8-9 8-1.4 0-2.7-.3-3.9-.8L3 20l1.3-3.9C3.5 14.9 3 13.5 3 12c0-4.4 4-8 9-8s9 3.6 9 8z" />
          <path d="M9.5 9.5a2.5 2.5 0 0 1 4.9.7c0 1.7-2.4 2.2-2.4 3.3M12 16.5h.01" />
        </svg>
        {!abierta && <span>Ayuda</span>}
      </button>
    </>
  )
}
