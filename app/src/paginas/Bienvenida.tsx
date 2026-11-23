// Página de inicio pública de VendiMax, al estilo de apple.com: pocas palabras, letra grande, una idea por sección
// y secciones que reaccionan al scroll. Sin sesión vive en / ; con sesión, en /inicio (el logo lleva ahí sin cerrarla).
// Los beneficios salen de compartir/VendiMax_resumen.md. La gráfica de pronóstico es ILUSTRATIVA (datos de muestra):
// el modelo real lo hace el equipo en Colab; aquí solo se muestra cómo se vería en VendiMax.
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import LogoVendiMax from '../componentes/LogoVendiMax'
import BotonTema from '../componentes/BotonTema'

export type VistaAfuera = 'inicio' | 'entrar' | 'registro'

// Panel del equipo de VendiMax (lista de restaurantes y equipo): link propio, aparte de la landing (/ o /inicio)
export const RUTA_ADMIN = '/admin'
export const RUTA_VISTA: Record<VistaAfuera, string> = { inicio: '/', entrar: '/entrar', registro: '/crear-cuenta' }

// Con sesión la página de inicio vive en /inicio (en / está el panel); el logo de VendiMax lleva ahí sin cerrar la sesión
export const RUTA_INICIO_CON_SESION = '/inicio'

export function enInicioConSesion() {
  return location.pathname.replace(/\/+$/, '') === RUTA_INICIO_CON_SESION
}

function navegar(ruta: string) {
  history.pushState(null, '', ruta)
  dispatchEvent(new PopStateEvent('popstate'))
  scrollTo(0, 0)
}

// Al volver con "Ir a mi panel" se regresa a la pantalla donde estaba (p. ej. /barona-pizza/reportes)
const CLAVE_VOLVER = 'vendimax:volver-al-panel'

export const irAlInicioGeneral = () => {
  try {
    if (!enInicioConSesion()) sessionStorage.setItem(CLAVE_VOLVER, location.pathname)
  } catch {
    // sin almacenamiento: vuelve al panel general
  }
  navegar(RUTA_INICIO_CON_SESION)
}

const irAMiPanel = () => {
  let ruta = '/'
  try {
    ruta = sessionStorage.getItem(CLAVE_VOLVER) || '/'
  } catch {
    // sin almacenamiento
  }
  navegar(ruta.startsWith('/') && !ruta.startsWith('//') ? ruta : '/')
}

export function vistaAfuera(): VistaAfuera {
  const p = location.pathname.replace(/\/+$/, '')
  if (p === RUTA_INICIO_CON_SESION) return 'inicio'
  if (p === '/entrar') return 'entrar'
  if (p === '/crear-cuenta') return 'registro'
  // La app instalada (o un link de correo de Supabase con #access_token) va directo a Entrar
  const instalada = matchMedia('(display-mode: standalone)').matches
  if (instalada || /access_token|error_description/.test(location.hash)) return 'entrar'
  return 'inicio'
}

export function irA(vista: VistaAfuera) {
  navegar(RUTA_VISTA[vista])
}


// Progreso de scroll de cada [data-scroll] (0 cuando asoma abajo, 1 cuando sale arriba) en la variable CSS --p,
// y clase .visible a cada [data-revelar] cuando entra en pantalla.
function useScrollVivo(raiz: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = raiz.current
    if (!el) return
    const revelar = el.querySelectorAll<HTMLElement>('[data-revelar]')
    const io = new IntersectionObserver(
      (entradas) =>
        entradas.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('visible')
            io.unobserve(e.target)
          }
        }),
      { threshold: 0.2 },
    )
    revelar.forEach((r) => io.observe(r))

    const conScroll = el.querySelectorAll<HTMLElement>('[data-scroll]')
    let pendiente = 0
    const medir = () => {
      pendiente = 0
      const alto = innerHeight
      conScroll.forEach((s) => {
        const r = s.getBoundingClientRect()
        const p = Math.min(1, Math.max(0, (alto - r.top) / (alto + r.height)))
        s.style.setProperty('--p', p.toFixed(4))
      })
    }
    const alMover = () => {
      if (!pendiente) pendiente = requestAnimationFrame(medir)
    }
    medir()
    addEventListener('scroll', alMover, { passive: true })
    addEventListener('resize', alMover)
    return () => {
      io.disconnect()
      removeEventListener('scroll', alMover)
      removeEventListener('resize', alMover)
      if (pendiente) cancelAnimationFrame(pendiente)
    }
  }, [raiz])
}

// ───── Gráfica de pronóstico (datos de muestra) ─────
type Punto = { fecha: Date; valor: number; bajo?: number; alto?: number; futuro: boolean }

const FACTOR_DIA = [1.0, 0.68, 0.72, 0.78, 0.9, 1.38, 1.55] // domingo…sábado: fines de semana fuertes
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

function datosMuestra(modo: 'ventas' | 'insumo'): Punto[] {
  const hoy = new Date()
  hoy.setHours(0, 0, 0, 0)
  const puntos: Punto[] = []
  const base = modo === 'ventas' ? 900_000 : 9.5 // pesos por día o kg de queso por día
  for (let i = -42; i < 14; i++) {
    const fecha = new Date(hoy)
    fecha.setDate(hoy.getDate() + i)
    const tendencia = 1 + (i + 42) * 0.004
    const esperado = base * FACTOR_DIA[fecha.getDay()] * tendencia
    const futuro = i >= 0
    if (!futuro) {
      const ruido = 1 + Math.sin(i * 12.9898) * 0.09 + Math.cos(i * 3.7) * 0.05
      puntos.push({ fecha, valor: esperado * ruido, futuro })
    } else {
      const ancho = 0.08 + i * 0.008 // la incertidumbre crece con los días
      puntos.push({ fecha, valor: esperado, bajo: esperado * (1 - ancho), alto: esperado * (1 + ancho), futuro })
    }
  }
  return puntos
}

const W = 800
const H = 320
const M = { izq: 12, der: 12, arr: 20, aba: 28 }

function GraficaPronostico() {
  const [modo, setModo] = useState<'ventas' | 'insumo'>('ventas')
  const [activo, setActivo] = useState<number | null>(null)
  const datos = useMemo(() => datosMuestra(modo), [modo])
  const max = Math.max(...datos.map((d) => d.alto ?? d.valor)) * 1.08
  const x = (i: number) => M.izq + (i / (datos.length - 1)) * (W - M.izq - M.der)
  const y = (v: number) => M.arr + (1 - v / max) * (H - M.arr - M.aba)
  const corte = datos.findIndex((d) => d.futuro)
  const linea = (desde: number, hasta: number) =>
    datos
      .slice(desde, hasta)
      .map((d, k) => `${k ? 'L' : 'M'}${x(desde + k).toFixed(1)},${y(d.valor).toFixed(1)}`)
      .join(' ')
  const historia = linea(0, corte)
  const pronostico = linea(corte - 1, datos.length)
  const banda =
    datos
      .slice(corte)
      .map((d, k) => `${k ? 'L' : 'M'}${x(corte + k).toFixed(1)},${y(d.alto!).toFixed(1)}`)
      .join(' ') +
    ' ' +
    datos
      .slice(corte)
      .reverse()
      .map((d, k) => `L${x(datos.length - 1 - k).toFixed(1)},${y(d.bajo!).toFixed(1)}`)
      .join(' ') +
    ' Z'

  const formato = (v: number) =>
    modo === 'ventas' ? `$ ${(Math.round(v / 100) * 100).toLocaleString('es-CO')}` : `${v.toFixed(1)} kg`

  const mover = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    const i = Math.round(((px - M.izq) / (W - M.izq - M.der)) * (datos.length - 1))
    setActivo(Math.min(datos.length - 1, Math.max(0, i)))
  }

  const d = activo !== null ? datos[activo] : datos[datos.length - 1]
  const proximos7 = datos.slice(corte, corte + 7).reduce((s, p) => s + p.valor, 0)

  return (
    <div className="bv-grafica" data-scroll>
      <div className="bv-grafica-cabeza">
        <div className="bv-segmento" role="tablist" aria-label="Qué pronosticar">
          <button role="tab" aria-selected={modo === 'ventas'} onClick={() => (setModo('ventas'), setActivo(null))}>
            Ventas por día
          </button>
          <button role="tab" aria-selected={modo === 'insumo'} onClick={() => (setModo('insumo'), setActivo(null))}>
            Queso que vas a gastar
          </button>
        </div>
        <div className="bv-lectura" aria-live="polite">
          <span>
            {DIAS[d.fecha.getDay()]} {d.fecha.getDate()} {MESES[d.fecha.getMonth()]} · {d.futuro ? 'pronóstico' : 'real'}
          </span>
          <strong>{formato(d.valor)}</strong>
          {d.futuro && (
            <small>
              entre {formato(d.bajo!)} y {formato(d.alto!)}
            </small>
          )}
        </div>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Gráfica de muestra: ${modo === 'ventas' ? 'ventas' : 'consumo de queso'} de las últimas 6 semanas y pronóstico de las próximas 2`}
        onPointerMove={mover}
        onPointerDown={mover}
        onPointerLeave={() => setActivo(null)}
      >
        <defs>
          <clipPath id="bv-dibujar">
            <rect x="0" y="0" height={H} className="bv-dibujar" width={W} />
          </clipPath>
          <linearGradient id="bv-relleno" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1={x(corte)} x2={x(corte)} y1={M.arr - 8} y2={H - M.aba} className="bv-hoy" />
        <text x={x(corte) + 6} y={M.arr + 2} className="bv-eje">
          hoy
        </text>
        <g clipPath="url(#bv-dibujar)">
          <path
            d={`${historia} L${x(corte - 1)},${H - M.aba} L${x(0)},${H - M.aba} Z`}
            fill="url(#bv-relleno)"
          />
          <path d={banda} className="bv-banda" />
          <path d={historia} className="bv-linea" />
          <path d={pronostico} className="bv-linea futuro" />
        </g>
        {activo !== null && (
          <g>
            <line x1={x(activo)} x2={x(activo)} y1={M.arr} y2={H - M.aba} className="bv-guia" />
            <circle cx={x(activo)} cy={y(d.valor)} r="6" className={d.futuro ? 'bv-punto futuro' : 'bv-punto'} />
          </g>
        )}
        {[0, 14, 28, 42, 55].map((i) => (
          <text key={i} x={x(i)} y={H - 8} className="bv-eje" textAnchor={i === 0 ? 'start' : i === 55 ? 'end' : 'middle'}>
            {datos[i].fecha.getDate()} {MESES[datos[i].fecha.getMonth()]}
          </text>
        ))}
      </svg>
      <div className="bv-grafica-pie">
        <span>
          <i className="bv-muestra real" /> Lo que pasó
        </span>
        <span>
          <i className="bv-muestra futuro" /> Lo que viene
        </span>
        <span>
          <i className="bv-muestra banda" /> Rango probable
        </span>
        <span className="bv-total">
          Próximos 7 días: <strong>{formato(proximos7)}</strong>
        </span>
      </div>
    </div>
  )
}

// ───── Calculadora de tiempo: la hace el dueño con sus propios minutos (no prometemos una cifra inventada) ─────
function CalculadoraTiempo() {
  const [minutos, setMinutos] = useState(30)
  const horasMes = Math.round((minutos * 30) / 60)
  const diasAnio = Math.round((minutos * 365) / 60 / 8)
  return (
    <div className="bv-calculadora" data-revelar>
      <label htmlFor="bv-minutos">
        ¿Cuántos minutos se van al día cuadrando la caja, contando inventario y armando el pedido al proveedor?
      </label>
      <div className="bv-calc-fila">
        <input
          id="bv-minutos"
          type="range"
          min={5}
          max={120}
          step={5}
          value={minutos}
          onChange={(e) => setMinutos(Number(e.target.value))}
        />
        <output htmlFor="bv-minutos">{minutos} min</output>
      </div>
      <p className="bv-calc-resultado" aria-live="polite">
        Son hasta <strong>{horasMes} horas al mes</strong>
        {diasAnio > 0 && (
          <>
            {' '}
            y <strong>{diasAnio} {diasAnio === 1 ? 'jornada' : 'jornadas'} de 8 horas al año</strong>
          </>
        )}{' '}
        que VendiMax hace por ti.
      </p>
    </div>
  )
}

// ───── Celular con la caja de VendiMax (maqueta en HTML) ─────
function CelularCaja() {
  return (
    <div className="bv-celular" aria-hidden="true">
      <div className="bv-pantalla">
        <div className="bv-isla" />
        <p className="bv-hola">Hola, Laura :)</p>
        <p className="bv-hoy-txt">Vendido hoy</p>
        <p className="bv-hoy-valor">$ 1.284.000</p>
        <div className="bv-mosaicos">
          <div className="bv-mosaico naranja">
            <span>🧾</span>Venta
          </div>
          <div className="bv-mosaico cobalto">
            <span>💵</span>Cierre de caja
          </div>
          <div className="bv-mosaico noche ancho">
            <span>📦</span>Solicitar inventario <em>Faltan 2</em>
          </div>
        </div>
        <ul className="bv-recientes">
          <li>
            <span>#312 · Hawaiana x2</span>$ 26.000
          </li>
          <li>
            <span>#311 · Familiar 3 sabores</span>$ 89.900
          </li>
        </ul>
      </div>
    </div>
  )
}

const bento: { titulo: string; texto: string; clase?: string }[] = [
  { titulo: 'Inventario que se descuenta solo.', texto: 'Cada producto tiene su receta. Vendes una pizza y salen los gramos exactos.', clase: 'grande' },
  { titulo: 'Tarjeta de sellos en el celular.', texto: 'Tu cliente se registra con un QR, junta sellos con cada compra y vuelve por su premio. Tú eliges la meta y el premio.' },
  { titulo: 'Vende con la voz.', texto: 'El cajero dicta el pedido por Telegram y la IA lo arma.' },
  { titulo: 'Datáfono conectado.', texto: 'El monto sale de VendiMax al Point Smart 2 y la venta se registra sola.' },
  { titulo: 'Recibo y comanda.', texto: 'Impresora térmica por USB o con la impresión del sistema.' },
  { titulo: 'Pantalla para tu cliente.', texto: 'En un segundo monitor ve su pedido, el total y sus vueltas mientras lo cobras.' },
  { titulo: 'Pedido al proveedor por WhatsApp.', texto: 'Lo que está bajo el mínimo sale en un mensaje listo para enviar.' },
  { titulo: 'Tus datos, solo tuyos.', texto: 'Cada negocio ve solo lo suyo y los precios no se tocan desde la caja: cada descuento queda registrado.', clase: 'oscuro' },
]

export default function Bienvenida({ conSesion = false, equipo = false }: { conSesion?: boolean; equipo?: boolean }) {
  const raiz = useRef<HTMLDivElement>(null)
  useScrollVivo(raiz)
  const alInicio = () => (conSesion ? scrollTo({ top: 0, behavior: 'smooth' }) : irA('inicio'))

  const acciones = (claro = false) =>
    conSesion ? (
      <button className="bv-boton primario" onClick={irAMiPanel}>
        Ir a mi panel
      </button>
    ) : (
      <>
        <button className="bv-boton primario" onClick={() => irA('registro')}>
          Crear cuenta
        </button>
        <button className={`bv-enlace ${claro ? 'claro' : ''}`} onClick={() => irA('entrar')}>
          Iniciar sesión ›
        </button>
      </>
    )

  return (
    <div className="bienvenida" ref={raiz}>
      <header className="bv-barra">
        <button className="logo-boton" onClick={alInicio} aria-label="Ir al inicio de VendiMax">
          <LogoVendiMax tamano={26} />
        </button>
        <span className="espacio" />
        <BotonTema espacio="panel" />
        {conSesion && equipo && (
          <button className="bv-enlace" onClick={() => navegar(RUTA_ADMIN)}>
            Panel VendiMax
          </button>
        )}
        {conSesion ? (
          <button className="bv-boton primario chico" onClick={irAMiPanel}>
            Ir a mi panel
          </button>
        ) : (
          <>
            <button className="bv-enlace" onClick={() => irA('entrar')}>
              Iniciar sesión
            </button>
            <button className="bv-boton primario chico" onClick={() => irA('registro')}>
              Crear cuenta
            </button>
          </>
        )}
      </header>

      {/* 1. Portada: el celular se acerca a medida que bajas */}
      <section className="bv-portada" data-scroll>
        <p className="bv-supra" data-revelar>
          VendiMax
        </p>
        <h1 data-revelar>
          Vende más.
          <br />
          <span>Preocúpate menos.</span>
        </h1>
        <p className="bv-sub" data-revelar>
          La caja, el inventario y tus clientes en un solo lugar. Para restaurantes y comidas rápidas.
        </p>
        <div className="bv-acciones" data-revelar>
          {acciones()}
        </div>
        <div className="bv-escena">
          <CelularCaja />
        </div>
      </section>

      {/* 2. Frases que se encienden una por una mientras la sección queda fija */}
      <section className="bv-fijo" data-scroll>
        <div className="bv-fijo-dentro">
          <p className="bv-frase f1">Vende en dos toques.</p>
          <p className="bv-frase f2">Cierra la caja sin calculadora.</p>
          <p className="bv-frase f3">Pide inventario antes de que se acabe.</p>
        </div>
      </section>

      {/* 3. Pronóstico (próximamente) */}
      <section className="bv-oscura">
        <p className="bv-supra naranja" data-revelar>
          Próximamente · Pronóstico con IA
        </p>
        <h2 data-revelar>
          Mira lo que viene
          <br />
          antes de que llegue.
        </h2>
        <p className="bv-sub" data-revelar>
          Cuánto vas a vender cada día y cuánto inventario vas a necesitar, aprendido de tus propias ventas.
        </p>
        <div data-revelar className="bv-grafica-marco">
          <GraficaPronostico />
          <p className="bv-nota">Datos de muestra. Pasa el dedo o el mouse por la gráfica.</p>
        </div>
      </section>

      {/* 4. Tiempo: lo que deja de hacerse a mano y la cuenta del propio negocio */}
      <section className="bv-seccion bv-tiempo">
        <h2 className="bv-titulo-seccion" data-revelar>
          Menos cuentas a mano.
          <br />
          <span>Más tiempo para tu negocio.</span>
        </h2>
        <div className="bv-cifras">
          <div data-revelar>
            <strong>0</strong>
            <span>sumas con calculadora para cerrar la caja: VendiMax ya sabe cuánto efectivo debe haber</span>
          </div>
          <div data-revelar>
            <strong>0</strong>
            <span>cuadernos de inventario: cada venta descuenta los insumos de su receta</span>
          </div>
          <div data-revelar>
            <strong>$0</strong>
            <span>para instalarla: se abre en el navegador y queda en el celular, sin tienda de apps</span>
          </div>
        </div>
        <CalculadoraTiempo />
      </section>

      {/* 5. Todo lo demás, en mosaicos */}
      <section className="bv-seccion">
        <h2 className="bv-titulo-seccion" data-revelar>
          Todo lo que tu negocio necesita.
          <br />
          <span>Nada que no.</span>
        </h2>
        <div className="bv-bento">
          {bento.map((b, i) => (
            <article key={b.titulo} className={`bv-pieza ${b.clase ?? ''}`} data-revelar style={{ transitionDelay: `${(i % 3) * 80}ms` }}>
              <h3>{b.titulo}</h3>
              <p>{b.texto}</p>
            </article>
          ))}
        </div>
      </section>

      {/* 6. Roles */}
      <section className="bv-seccion bv-roles">
        <h2 className="bv-titulo-seccion" data-revelar>
          Cada quien ve lo suyo.
        </h2>
        <div className="bv-roles-fila">
          {[
            ['Dueño', 'Todo el negocio, todos los puntos.'],
            ['Encargado', 'Solo su punto de venta.'],
            ['Cajero', 'Vende y cierra caja con su PIN.'],
          ].map(([r, t]) => (
            <div key={r} data-revelar>
              <strong>{r}</strong>
              <span>{t}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 7. Cierre */}
      <section className="bv-final">
        <h2 data-revelar>Empieza hoy.</h2>
        <p className="bv-sub" data-revelar>
          Crea tu cuenta, arma tu menú y vende desde el primer día.
        </p>
        <div className="bv-acciones" data-revelar>
          {acciones(true)}
        </div>
      </section>

      <footer className="bv-pie">
        <button className="logo-boton" onClick={alInicio} aria-label="Ir al inicio de VendiMax">
          <LogoVendiMax tamano={20} />
        </button>
        <span>Plataforma de ventas para negocios pequeños · Colombia y México</span>
      </footer>
    </div>
  )
}
