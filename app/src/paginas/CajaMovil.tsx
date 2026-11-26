// App del celular (VendiMax instalado en un teléfono): una caja registradora sencilla.
// Inicio con dos botones grandes (Venta y Cierre de caja), como la pantalla de un datáfono.
// El sistema completo (inventario, reportes, clientes, configuración) se queda en la página web.
import { Suspense, lazy, type ReactNode, useEffect, useMemo, useState } from 'react'
import ElegirDeGrupo from '../componentes/ElegirDeGrupo'
import { agrupar, rangoPrecio, type Mosaico } from '../grupos'
import Ayuda from '../componentes/Ayuda'

// Inteligencia pesa (gráficas): se carga solo cuando el dueño la abre
const InteligenciaMovil = lazy(() => import('../componentes/InteligenciaMovil'))
const Productos = lazy(() => import('./Productos'))
import FotoProducto from '../componentes/FotoProducto'
import SolicitudesInventario, { ESTADO_SOLICITUD, haceCuanto, useSolicitudesAbiertas } from '../componentes/SolicitudesInventario'
import LogoVendiMax from '../componentes/LogoVendiMax'
import {
  abrirCaja,
  abrirNegocio,
  empleadosDePunto,
  useEncargado,
  anularPedido,
  cancelarCuenta,
  cerrarCaja,
  cobrarCuenta,
  guardarCuenta,
  claveLinea,
  lineasDeCuenta,
  useApertura,
  cerrarError,
  codigoTelegramCajero,
  DIAS_CODIGO,
  desdeCierre,
  elegirPunto,
  entrarCajero,
  registrarVenta,
  textoSabores,
  salir,
  salirCajero,
  solicitarInventario,
  useDatos,
  useNegocio,
  useNegocios,
  useNube,
  usePunto,
  usePuntos,
  vincularCaja,
} from '../data/store'
import { NOMBRE_METODO, type Cierre as CierreGuardado, type MetodoPago, type Pais, type Pedido, type PedidoItem } from '../data/tipos'
import { diaLocal, dinero, paisActual, unidadCorta } from '../formato'
import ElegirPago, { pagoIncompleto, type Pago } from '../componentes/ElegirPago'
import { useCobroPoint } from '../componentes/CobroPoint'
import ElegirDescuento, { errorDescuento, montoDescuento } from '../componentes/ElegirDescuento'
import type { Descuento, Producto, SaborLinea } from '../data/tipos'
import ElegirSabores from '../componentes/ElegirSabores'
import { etiquetaPago, formaDe } from '../pagos'
import { estadoDeCaja, publicarPantalla } from '../pantallaCliente'
import ResponsableCaja, { paseDe, RESPONSABLE_VACIO, responsableListo, type Responsable } from '../componentes/ResponsableCaja'

// Atajos de "Recibido" en efectivo: billetes comunes de cada país
const BILLETES: Record<Pais, number[]> = { CO: [20000, 50000, 100000], MX: [100, 200, 500] }
import { cantidadLegible, porPedir } from '../pedidoInventario'
import { imprimirComanda, imprimirRecibo, reciboDe } from '../recibo'
import { LogoNegocio } from './Plataforma'

// ───────────── Cuándo se usa ─────────────

// Instalada y abierta desde el ícono en un teléfono. Con ?caja en el link se fuerza (para probar en el computador).
export function esModoCaja() {
  // "Ver como celular" (admins en el computador): la caja va en un marco; no se guarda en sessionStorage,
  // que el marco comparte con la pestaña de la web y la volvería caja al recargar
  if (negocioVistaCelular() !== undefined) return true
  try {
    if (new URLSearchParams(location.search).has('caja')) sessionStorage.setItem('vendimax:caja', '1')
    if (sessionStorage.getItem('vendimax:caja')) return true
  } catch {
    // sin almacenamiento: se decide solo por el equipo
  }
  const instalada =
    window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  return instalada && window.matchMedia('(max-width: 820px)').matches
}

// ?vercelular=<id del negocio>: lo pone el botón "Ver como celular" (VerComoCelular.tsx)
export function negocioVistaCelular() {
  const v = new URLSearchParams(location.search).get('vercelular')
  return v == null ? undefined : Number(v) || null
}

const CLAVE_NEGOCIO = 'vendimax:caja:negocio'
const leer = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const guardar = (k: string, v: string | null) => {
  try {
    if (v) localStorage.setItem(k, v)
    else localStorage.removeItem(k)
  } catch {
    // sin almacenamiento: se vuelve a preguntar la próxima vez
  }
}

const DESTINO: Record<MetodoPago, 'efectivo' | 'banco'> = {
  efectivo: 'efectivo',
  transferencia: 'banco',
  nequi: 'banco',
  daviplata: 'banco',
  tarjeta_credito: 'banco',
  tarjeta_debito: 'banco',
}
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })
const hoy = () => diaLocal(new Date().toISOString())
const suma = (ps: Pedido[]) => ps.reduce((s, p) => s + p.total, 0)

// ───────────── Pantalla principal ─────────────

type Vista = 'inicio' | 'venta' | 'cierre' | 'inventario' | 'inteligencia' | 'productos'

export default function CajaMovil() {
  const { caja, error } = useNube()
  return (
    <>
      {error && (
        <div className="aviso alerta cm-error" role="alert">
          {error}{' '}
          <button className="enlace" onClick={cerrarError}>
            Cerrar
          </button>
        </div>
      )}
      {/* Celular vinculado como caja: negocio y punto fijos; sin cajero en turno, pantalla de PIN */}
      {caja ? caja.cajeroId ? <Pantallas /> : <PantallaPin /> : <CajaDueno />}
    </>
  )
}

// El dueño (o un administrador) usando la caja con su cuenta: elige negocio y punto
function CajaDueno() {
  const negocios = useNegocios()
  const negocio = useNegocio()
  const [elegido, setElegido] = useState(() => negocioVistaCelular() || Number(leer(CLAVE_NEGOCIO)) || null)
  const punto = usePunto()
  const puntos = usePuntos()
  const activos = puntos.filter((p) => p.activo)
  const puntoListo = activos.length <= 1 || activos.some((p) => p.id === punto)

  // Un solo negocio: se abre directo. Varios (administrador): el último usado o se pregunta.
  const id = negocios.length === 1 ? negocios[0].id : negocios.some((n) => n.id === elegido) ? elegido : null
  useEffect(() => {
    if (id !== (negocio?.id ?? null)) abrirNegocio(id, false)
  }, [id, negocio?.id])

  if (!id || !negocio)
    return (
      <ElegirNegocio
        onElegir={(n) => {
          guardar(CLAVE_NEGOCIO, String(n))
          setElegido(n)
        }}
      />
    )

  const cambiar = negocios.length > 1 ? () => (guardar(CLAVE_NEGOCIO, null), setElegido(null), abrirNegocio(null, false)) : undefined

  // Con varios puntos (Barona: Quintas y Restrepo) la caja trabaja en uno solo, que se elige al entrar
  if (!puntoListo) return <ElegirPunto onCambiar={cambiar} />
  return <Pantallas onCambiar={cambiar} />
}

function Pantallas({ onCambiar }: { onCambiar?: () => void }) {
  const [vista, setVista] = useState<Vista>('inicio')

  // El botón "atrás" del teléfono vuelve al inicio en vez de cerrar la app
  useEffect(() => {
    if (vista === 'inicio') return
    history.pushState({ caja: vista }, '')
    const atras = () => setVista('inicio')
    window.addEventListener('popstate', atras)
    return () => window.removeEventListener('popstate', atras)
  }, [vista])
  const volver = () => (history.state?.caja ? history.back() : setVista('inicio'))

  if (vista === 'venta') return <Venta onVolver={volver} />
  if (vista === 'cierre') return <Cierre onVolver={volver} />
  if (vista === 'inventario') return <Inventario onVolver={volver} />
  if (vista === 'inteligencia')
    return (
      <VistaPagina titulo="Inteligencia" onVolver={volver}>
        <InteligenciaMovil />
      </VistaPagina>
    )
  if (vista === 'productos')
    return (
      <VistaPagina titulo="Productos" onVolver={volver}>
        <Productos />
      </VistaPagina>
    )
  return <Inicio onVista={setVista} onCambiar={onCambiar} />
}

// Nombre del cajero en turno (solo en un celular vinculado)
function useCajero() {
  const { caja } = useNube()
  const negocio = useNegocio()
  return caja?.cajeroId ? negocio?.datos.cajeros.find((c) => c.id === caja.cajeroId) : undefined
}

function Encabezado({ onCambiar }: { onCambiar?: () => void }) {
  const negocio = useNegocio()
  const { correo, caja } = useNube()
  const cajero = useCajero()
  const punto = usePunto()
  const puntos = usePuntos()
  const varios = puntos.filter((p) => p.activo).length > 1
  // En un celular vinculado siempre se muestra el punto (es fijo)
  const nombrePunto = varios || caja ? puntos.find((p) => p.id === punto)?.nombre : undefined
  const [menu, setMenu] = useState(false)
  const apertura = useApertura()
  return (
    <header className="cm-encabezado">
      <button className="cm-icono" aria-label="Menú" aria-expanded={menu} onClick={() => setMenu(!menu)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>
      <div className="cm-negocio">
        {negocio ? <LogoNegocio negocio={negocio} /> : <LogoVendiMax tamano={26} />}
        {nombrePunto && <span className="cm-punto">{nombrePunto}</span>}
      </div>
      <span className="cm-icono" aria-hidden="true" />
      {menu && (
        <>
          <button className="cm-fondo-menu" aria-label="Cerrar menú" onClick={() => setMenu(false)} />
          {caja ? (
            <nav className="cm-menu">
              <div className="muted pequeno">
                {caja.nombre} · {nombrePunto}
                {cajero && <> · En turno: {cajero.nombre}</>}
              </div>
              <button onClick={() => (setMenu(false), void salirCajero())}>Cambiar de cajero</button>
              <ConectarTelegram />
              <p className="muted pequeno">
                Al terminar tu turno toca “Cambiar de cajero” para que nadie venda a tu nombre.
              </p>
            </nav>
          ) : (
            <nav className="cm-menu">
              <div className="muted pequeno">{correo}</div>
              {varios && <button onClick={() => (setMenu(false), elegirPunto(null))}>Cambiar de punto de venta</button>}
              {onCambiar && <button onClick={() => (setMenu(false), onCambiar())}>Cambiar de negocio</button>}
              <button disabled={!!apertura} onClick={() => void salir()}>
                Cerrar sesión
              </button>
              {apertura && <p className="muted pequeno">Cierra la caja antes de cerrar sesión.</p>}
              <p className="muted pequeno">
                Inventario, reportes y configuración están en la página web de VendiMax, desde el computador.
              </p>
            </nav>
          )}
        </>
      )}
    </header>
  )
}

// El cajero conecta su Telegram para registrar por audio las ventas que olvidó cobrar en la app
function ConectarTelegram() {
  const [abierto, setAbierto] = useState(false)
  const [pin, setPin] = useState('')
  const [estado, setEstado] = useState<{ link?: string; error?: string } | null>(null)
  const conectar = async () => {
    const r = await codigoTelegramCajero(pin)
    setPin('')
    setEstado(r)
    if ('link' in r) window.open(r.link, '_blank', 'noopener')
  }
  if (!abierto) return <button onClick={() => setAbierto(true)}>Conectar mi Telegram</button>
  return (
    <div className="cm-telegram">
      {!estado?.link && (
        <>
          <label className="muted pequeno">
            Escribe tu PIN para conectar tu Telegram
            <input
              className="campo"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <button disabled={pin.length !== 4} onClick={() => void conectar()}>
            Conectar
          </button>
        </>
      )}
      {estado?.link && (
        <p className="muted pequeno">
          En Telegram toca <strong>Iniciar</strong>. ¿No se abrió?{' '}
          <a href={estado.link} target="_blank" rel="noopener noreferrer">
            Ábrelo aquí
          </a>
          . Después, si se te olvida registrar una venta, mándale un audio al bot.
        </p>
      )}
      {estado?.error && <p className="cm-error">{estado.error}</p>}
    </div>
  )
}

function Inicio({ onVista, onCambiar }: { onVista: (v: Vista) => void; onCambiar?: () => void }) {
  const { pedidos } = useDatos()
  const { registro, caja } = useNube()
  const cajero = useCajero()
  const encargado = useEncargado()
  // Dueño = entró con su cuenta (no es un celular de caja) y no es encargado de un solo punto
  const esDueno = !caja && !encargado
  const deHoy = pedidos.filter((p) => p.estado !== 'anulado' && diaLocal(p.fecha) === hoy())
  const nombre = (cajero?.nombre ?? registro?.nombre)?.split(' ')[0]

  return (
    <div className="cm">
      <Encabezado onCambiar={onCambiar} />
      <main className="cm-inicio">
        <h1>Hola{nombre ? `, ${nombre}` : ''} :)</h1>
        <p className="muted">
          Hoy llevas <strong>{dinero(suma(deHoy))}</strong> en {deHoy.length} {deHoy.length === 1 ? 'venta' : 'ventas'}
        </p>
        <EstadoCaja />
        <h2>¿Qué quieres hacer hoy?</h2>
        <div className="cm-mosaicos">
          <button className="cm-mosaico venta" onClick={() => onVista('venta')}>
            <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="12" y="5" width="24" height="38" rx="4" />
              <path d="M18 12h12M24 19v18M29 22.5c0-2-2.2-3.5-5-3.5s-5 1.5-5 3.5 2.2 3 5 3.5 5 1.5 5 3.5-2.2 3.5-5 3.5-5-1.5-5-3.5" />
            </svg>
            <span>Venta</span>
          </button>
          <button className="cm-mosaico cierre" onClick={() => onVista('cierre')}>
            <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="6" y="16" width="36" height="24" rx="4" />
              <path d="M6 24h36M14 16V10a4 4 0 0 1 4-4h12a4 4 0 0 1 4 4v6M20 32h8" />
            </svg>
            <span>Cierre de caja</span>
          </button>
        </div>
        {esDueno && <BotonInteligencia onVista={onVista} />}
        {esDueno && <BotonProductos onVista={onVista} />}
        <BotonInventario onVista={onVista} />
        <CerrarSesion />
      </main>
      {/* Cajeros y encargados tienen la ayuda de siempre (botón azul con el signo de pregunta) */}
      {(caja || encargado) && <Ayuda pantalla="caja-movil" />}
    </div>
  )
}

// Cerrar sesión: el cajero termina su turno; el dueño o el encargado salen de su cuenta.
// Con la caja abierta no se deja: primero hay que hacer el cierre de caja.
function CerrarSesion() {
  const { caja } = useNube()
  const apertura = useApertura()
  return (
    <div className="cm-cerrar-sesion">
      <button className="boton" disabled={!!apertura} onClick={() => void (caja ? salirCajero() : salir())}>
        Cerrar sesión
      </button>
      {apertura && <p className="muted pequeno">La caja está abierta. Haz el cierre de caja para poder cerrar sesión.</p>}
    </div>
  )
}

// Solo el dueño: versión sencilla de Inteligencia (pedidos por día, combo y asistente)
function BotonInteligencia({ onVista }: { onVista: (v: Vista) => void }) {
  return (
    <button className="cm-mosaico inteligencia" onClick={() => onVista('inteligencia')}>
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 40V26M18 40V16M28 40V22M38 40V10" />
        <path d="M36 4l1.6 3.4L41 9l-3.4 1.6L36 14l-1.6-3.4L31 9l3.4-1.6z" />
      </svg>
      <span className="cm-mosaico-texto">
        Inteligencia
        <small>Tus días fuertes, combos y asistente</small>
      </span>
    </button>
  )
}

// Solo el dueño: crear y editar productos desde el celular (la misma página de la web)
function BotonProductos({ onVista }: { onVista: (v: Vista) => void }) {
  return (
    <button className="cm-mosaico productos" onClick={() => onVista('productos')}>
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="7" y="7" width="15" height="15" rx="3" />
        <rect x="26" y="7" width="15" height="15" rx="3" />
        <rect x="7" y="26" width="15" height="15" rx="3" />
        <path d="M33.5 27v13M27 33.5h13" />
      </svg>
      <span className="cm-mosaico-texto">
        Productos
        <small>Crea y edita tu menú</small>
      </span>
    </button>
  )
}

// Páginas de la web dentro del celular, con la barra de volver
function VistaPagina({ titulo, onVolver, children }: { titulo: string; onVolver: () => void; children: ReactNode }) {
  return (
    <div className="cm">
      <Barra titulo={titulo} onVolver={onVolver} />
      <main className="cm-pagina">
        <Suspense fallback={<p className="muted">Cargando…</p>}>{children}</Suspense>
      </main>
    </div>
  )
}

// Caja abierta o cerrada (la del punto: la comparten el computador y los celulares del local)
function EstadoCaja() {
  const apertura = useApertura()
  const { cuentas } = useDatos()
  return apertura ? (
    <p className="cm-estado-caja abierta">
      Caja abierta desde las {hora(apertura.abiertaEn)} · base {dinero(apertura.base)}
      {cuentas.length > 0 && ` · ${cuentas.length} ${cuentas.length === 1 ? 'cuenta abierta' : 'cuentas abiertas'}`}
    </p>
  ) : (
    <p className="cm-estado-caja">Caja cerrada: ábrela en Venta para empezar a vender.</p>
  )
}

// Abrir la caja contando la base de efectivo (billetes y monedas para dar vueltas)
function AbrirCaja({ onVolver }: { onVolver: () => void }) {
  const { caja } = useNube()
  const { cajeros, puntos } = useDatos()
  const punto = usePunto() ?? puntos.find((p) => p.activo)?.id
  // Celular vinculado: el responsable es el cajero en turno. Celular del dueño/encargado: se pide el PIN del empleado.
  const empleados = caja ? [] : empleadosDePunto(cajeros, punto)
  const [responsable, setResponsable] = useState<Responsable>(RESPONSABLE_VACIO)
  const [base, setBase] = useState('')
  const [error, setError] = useState('')
  const [abriendo, setAbriendo] = useState(false)
  const baseN = Number(base) || 0
  const abrir = async () => {
    if (abriendo) return
    if (empleados.length > 0 && !responsableListo(responsable)) return setError('Elige el responsable de caja y que ponga su PIN.')
    setAbriendo(true)
    setError('')
    const p = await paseDe(responsable)
    setResponsable(RESPONSABLE_VACIO)
    const err = 'error' in p ? p.error : await abrirCaja(baseN, p.pase)
    setAbriendo(false)
    if (err) return setError(err)
    navigator.vibrate?.(40)
  }
  return (
    <div className="cm">
      <Barra titulo="Abrir caja" onVolver={onVolver} />
      <main className="cm-contar">
        <h2>La caja está cerrada</h2>
        <p className="muted">Para vender, primero abre la caja. Cuenta el efectivo con el que arrancas (el sencillo para dar vueltas).</p>
        <label>
          Base de efectivo
          <input
            className="campo"
            inputMode="numeric"
            placeholder="$ 0"
            value={base === '' ? '' : dinero(baseN)}
            onChange={(e) => setBase(e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, ''))}
          />
        </label>
        {empleados.length > 0 && (
          <ResponsableCaja empleados={empleados} valor={responsable} onCambio={(r) => (setResponsable(r), setError(''))} />
        )}
        {error && <p className="aviso alerta">{error}</p>}
      </main>
      <footer className="cm-pie">
        <button
          className="boton primario grande"
          disabled={abriendo || (empleados.length > 0 && !responsableListo(responsable))}
          onClick={() => void abrir()}
        >
          {abriendo ? 'Abriendo…' : `Abrir caja${baseN > 0 ? ` con ${dinero(baseN)}` : ''}`}
        </button>
      </footer>
    </div>
  )
}

// Mosaico ancho de inventario: el cajero solicita; el dueño en su celular ve las solicitudes por responder
function BotonInventario({ onVista }: { onVista: (v: Vista) => void }) {
  const { caja } = useNube()
  const negocio = useNegocio()
  const punto = usePunto()
  const abiertas = useSolicitudesAbiertas()
  const faltan = negocio && punto != null ? porPedir(negocio, punto).length : 0
  const pendientes = abiertas.filter((s) => s.estado === 'pendiente').length
  const aviso = caja
    ? faltan > 0
      ? `Faltan ${faltan}`
      : undefined
    : abiertas.length > 0
      ? `${abiertas.length} por revisar`
      : undefined
  return (
    <button className="cm-mosaico inventario" onClick={() => onVista('inventario')}>
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M24 5 41 14v20L24 43 7 34V14z" />
        <path d="M7 14l17 9 17-9M24 23v20M15.5 9.5l17 9" />
      </svg>
      <span>{caja ? 'Solicitar inventario' : 'Solicitudes de inventario'}</span>
      {aviso && <span className={`cm-insignia${pendientes > 0 || caja ? ' urgente' : ''}`}>{aviso}</span>}
    </button>
  )
}

function ElegirNegocio({ onElegir }: { onElegir: (id: number) => void }) {
  const negocios = useNegocios()
  return (
    <div className="cm">
      <Encabezado />
      <main className="cm-inicio">
        <h1>¿En qué negocio vas a vender?</h1>
        <div className="cm-lista">
          {negocios.map((n) => (
            <button key={n.id} className="cm-fila" onClick={() => onElegir(n.id)}>
              <LogoNegocio negocio={n} />
              <strong>{n.nombre}</strong>
            </button>
          ))}
        </div>
      </main>
    </div>
  )
}

function ElegirPunto({ onCambiar }: { onCambiar?: () => void }) {
  const negocio = useNegocio()
  const puntos = usePuntos().filter((p) => p.activo)
  return (
    <div className="cm">
      <Encabezado onCambiar={onCambiar} />
      <main className="cm-inicio">
        <h1>¿En qué punto estás?</h1>
        <p className="muted">Las ventas y el inventario de esta caja van a quedar en ese punto de {negocio?.nombre}.</p>
        <div className="cm-lista">
          {puntos.map((p) => (
            <button key={p.id} className="cm-fila" onClick={() => elegirPunto(p.id)}>
              <span>
                <strong>{p.nombre}</strong>
                {p.direccion && <span className="muted pequeno"> · {p.direccion}</span>}
              </span>
            </button>
          ))}
        </div>
      </main>
    </div>
  )
}

function Barra({ titulo, onVolver }: { titulo: string; onVolver: () => void }) {
  return (
    <header className="cm-barra">
      <button className="cm-icono" aria-label="Volver" onClick={onVolver}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </button>
      <h1>{titulo}</h1>
      <span className="cm-icono" aria-hidden="true" />
    </header>
  )
}

// ───────────── Venta ─────────────

const METODOS = Object.keys(NOMBRE_METODO) as MetodoPago[]

function Venta({ onVolver }: { onVolver: () => void }) {
  const apertura = useApertura()
  if (!apertura) return <AbrirCaja onVolver={onVolver} />
  return <Vender onVolver={onVolver} />
}

function Vender({ onVolver }: { onVolver: () => void }) {
  const { productos, cuentas: abiertas } = useDatos()
  const negocio = useNegocio()
  const [carrito, setCarrito] = useState<PedidoItem[]>([])
  const [categoria, setCategoria] = useState('Todas')
  const [paso, setPaso] = useState<'productos' | 'cobrar'>('productos')
  const [pagoSel, setPagoSel] = useState<Pago>({ metodo: 'efectivo' })
  const metodo = pagoSel.metodo
  const cuentas = negocio?.cuentas ?? []
  const [recibido, setRecibido] = useState('')
  const [cobrando, setCobrando] = useState(false)
  const [error, setError] = useState('')
  const [lista, setLista] = useState<Pedido | null>(null)
  // Cuenta abierta (venta en pausa mientras comen): la elegida y el nombre para dejar una nueva
  const [cuentaId, setCuentaId] = useState<number | null>(null)
  const [nombreCuenta, setNombreCuenta] = useState<string | null>(null)
  const [cancelando, setCancelando] = useState(false)
  const cuentaSel = abiertas.find((k) => k.id === cuentaId)
  const [descuento, setDescuento] = useState<Descuento | null>(null)

  // Pantalla del cliente (si este equipo tiene una abierta)
  const idNegocio = negocio?.id
  useEffect(() => {
    if (idNegocio == null) return
    const recibidoN = Number(recibido.replace(/\D/g, '')) || undefined
    publicarPantalla(
      idNegocio,
      estadoDeCaja({
        carrito: lista ? [] : carrito,
        descuento: montoDescuento(carrito.reduce((s, it) => s + it.cantidad * it.precioUnit, 0), descuento),
        cuenta: cuentaSel?.nombre,
        recibido: metodo === 'efectivo' && paso === 'cobrar' ? recibidoN : undefined,
        pagada: lista,
        pagadaRecibido: lista && metodo === 'efectivo' ? recibidoN : undefined,
      }),
    )
  }, [idNegocio, carrito, descuento, cuentaSel?.nombre, metodo, recibido, paso, lista])
  useEffect(() => () => void (idNegocio != null && publicarPantalla(idNegocio, { tipo: 'espera' })), [idNegocio])

  const activos = productos.filter((p) => p.activo)
  const categorias = ['Todas', ...new Set(activos.map((p) => p.categoria))]
  const visibles = categoria === 'Todas' ? activos : activos.filter((p) => p.categoria === categoria)
  const subtotal = carrito.reduce((s, it) => s + it.cantidad * it.precioUnit, 0)
  const rebaja = montoDescuento(subtotal, descuento)
  const malDescuento = errorDescuento(subtotal, descuento)
  const total = subtotal - rebaja
  const unidades = carrito.reduce((s, it) => s + it.cantidad, 0)
  const pago = Number(recibido.replace(/\D/g, '')) || 0
  const vueltas = pago - total

  // Producto con sabores (pizza familiar) esperando que se elijan
  const [armando, setArmando] = useState<Producto | null>(null)
  // Grupo de sabores abierto ("Baguette clásica" → Cubana, Hawaiana…)
  const [grupo, setGrupo] = useState<Extract<Mosaico, { tipo: 'grupo' }> | null>(null)

  // Toca un producto: suma uno; si lleva sabores, primero se eligen (y cada combinación es su propia línea)
  const agregar = (productoId: number, sabores?: SaborLinea[]) => {
    const p = productos.find((x) => x.id === productoId)
    if (!p) return
    if (p.sabores && !sabores) return setArmando(p)
    const linea: PedidoItem = { productoId, nombre: p.nombre, cantidad: 1, precioUnit: p.precio, ...(sabores ? { sabores } : {}) }
    const clave = claveLinea(linea)
    setCarrito((c) =>
      c.some((it) => claveLinea(it) === clave)
        ? c.map((it) => (claveLinea(it) === clave ? { ...it, cantidad: it.cantidad + 1 } : it))
        : [...c, linea],
    )
  }
  const [notaAbierta, setNotaAbierta] = useState<string | null>(null)
  const cambiar = (clave: string, delta: number) =>
    setCarrito((c) =>
      c.map((it) => (claveLinea(it) === clave ? { ...it, cantidad: it.cantidad + delta } : it)).filter((it) => it.cantidad > 0),
    )
  const cambiarNota = (clave: string, nota: string) =>
    setCarrito((c) => c.map((it) => (claveLinea(it) === clave ? { ...it, nota: nota || undefined } : it)))
  const cuantos = (id: number) => carrito.filter((it) => it.productoId === id).reduce((s, it) => s + it.cantidad, 0)

  const point = useCobroPoint()
  const cobrar = async () => {
    if (cobrando) return
    setCobrando(true)
    setError('')
    // Con datáfono Point: primero se cobra en la terminal y, ya aprobado, se registra la venta (débito o crédito)
    let elMetodo = metodo
    let cobroPoint: number | undefined
    if (formaDe(metodo) === 'tarjeta' && (await point.usar())) {
      const p = await point.cobrar(total)
      if (!p.ok) return setCobrando(false)
      elMetodo = p.metodo
      cobroPoint = p.cobroId
    }
    let r: Awaited<ReturnType<typeof registrarVenta>>
    if (cuentaId != null) {
      // Cuenta abierta: se guardan los cambios y se cobra (ahí se descuenta el inventario)
      const g = await guardarCuenta(cuentaId, cuentaSel?.nombre ?? 'Cuenta', carrito)
      r = 'error' in g ? g : await cobrarCuenta(cuentaId, elMetodo, undefined, pagoSel.cuenta, descuento ?? undefined)
    } else r = await registrarVenta(carrito, elMetodo, undefined, pagoSel.cuenta, descuento ?? undefined)
    setCobrando(false)
    if ('error' in r)
      return setError(cobroPoint != null ? `El pago en el datáfono quedó aprobado, pero ${r.error} Toca Cobrar otra vez: no se volverá a cobrar.` : r.error)
    if (cobroPoint != null) point.vincular(cobroPoint, r.pedido.numero)
    navigator.vibrate?.(40)
    setCuentaId(null)
    setLista(r.pedido)
  }

  const nueva = () => {
    setCarrito([])
    setDescuento(null)
    setRecibido('')
    setPagoSel({ metodo: 'efectivo' })
    setPaso('productos')
    setLista(null)
    setCuentaId(null)
    setNombreCuenta(null)
    setCancelando(false)
    setError('')
  }

  const elegirCuenta = (id: number) => {
    const k = abiertas.find((x) => x.id === id)
    if (!k) return
    setCuentaId(id)
    setCarrito(lineasDeCuenta(k, productos))
    setNombreCuenta(null)
    setCancelando(false)
    setError('')
  }

  const dejarAbierta = async (paraCocina = false) => {
    let nombre = (cuentaSel?.nombre ?? nombreCuenta ?? '').trim()
    if (!nombre && paraCocina) {
      nombre = `Cocina ${new Date().toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })}`
    }
    if (!nombre) return setError('Escribe la mesa o el nombre de la cuenta.')
    setCobrando(true)
    setError('')
    const r = await guardarCuenta(cuentaId, nombre, carrito)
    setCobrando(false)
    if ('error' in r) return setError(r.error)
    if (paraCocina && negocio) imprimirComanda({ negocio, nombre, items: carrito })
    navigator.vibrate?.(40)
    nueva()
  }

  const cancelar = async () => {
    if (cuentaId == null) return
    setCobrando(true)
    const err = await cancelarCuenta(cuentaId)
    setCobrando(false)
    if (err) return setError(err)
    nueva()
  }

  if (lista)
    return (
      <div className="cm">
        <Barra titulo="Venta registrada" onVolver={onVolver} />
        <main className="cm-listo">
          <div className="cm-chulo" aria-hidden="true">
            ✓
          </div>
          <h2>Venta #{lista.numero}</h2>
          <p className="cm-gran-total">{dinero(lista.total)}</p>
          <p className="muted">
            {etiquetaPago(lista.metodo, lista.cuenta)}
            {lista.metodo === 'efectivo' && pago >= lista.total && pago > 0 && ` · vueltas ${dinero(pago - lista.total)}`}
          </p>
          {lista.codigo && (
            <div className="codigo-caja">
              <span className="muted pequeno">Código de sellos para el cliente</span>
              <strong className="codigo-grande">{lista.codigo}</strong>
              <span className="muted pequeno">Lo escribe en su tarjeta (QR). Sirve una vez y dura {DIAS_CODIGO} días.</span>
            </div>
          )}
          {negocio && (
            <button
              className="enlace"
              onClick={() => imprimirRecibo(reciboDe(negocio, lista, lista.metodo === 'efectivo' && pago >= lista.total ? pago : undefined))}
            >
              Imprimir recibo
            </button>
          )}
        </main>
        <footer className="cm-pie">
          <button className="boton grande" onClick={onVolver}>
            Inicio
          </button>
          <button className="boton primario grande" onClick={nueva}>
            Nueva venta
          </button>
        </footer>
      </div>
    )

  if (paso === 'cobrar')
    return (
      <div className="cm">
        <Barra titulo={cuentaSel ? `Cuenta: ${cuentaSel.nombre}` : 'Cobrar'} onVolver={() => setPaso('productos')} />
        <main className="cm-cobrar">
          <section className="cm-cuenta">
            {carrito.map((it) => {
              const k = claveLinea(it)
              const editandoNota = notaAbierta === k || Boolean(it.nota)
              return (
                <div key={k} className="cm-linea">
                  <div>
                    <div>{it.nombre}</div>
                    {it.sabores?.length ? <div className="sabores-linea">{textoSabores(it)}</div> : null}
                    <div className="muted pequeno">
                      {dinero(it.precioUnit)} c/u ·{' '}
                      <button
                        type="button"
                        className="enlace"
                        onClick={() => setNotaAbierta(notaAbierta === k && !it.nota ? null : k)}
                      >
                        {it.nota ? 'Editar nota' : '+ Nota'}
                      </button>
                    </div>
                    {editandoNota && (
                      <input
                        className="campo campo-nota"
                        type="text"
                        maxLength={160}
                        placeholder="Ej: sin cebolla, borde de queso…"
                        value={it.nota ?? ''}
                        onChange={(e) => cambiarNota(k, e.target.value)}
                        onBlur={() => {
                          if (!it.nota?.trim()) setNotaAbierta(null)
                        }}
                      />
                    )}
                  </div>
                  <div className="cm-contador">
                    <button aria-label={`Quitar un ${it.nombre}`} onClick={() => cambiar(k, -1)}>
                      −
                    </button>
                    <span>{it.cantidad}</span>
                    <button aria-label={`Agregar un ${it.nombre}`} onClick={() => cambiar(k, 1)}>
                      +
                    </button>
                  </div>
                </div>
              )
            })}
            {carrito.length === 0 && <p className="muted">La cuenta está vacía.</p>}
          </section>

          <ElegirDescuento subtotal={subtotal} valor={descuento} onCambio={setDescuento} />
          <p className="cm-total">
            <span>{rebaja > 0 ? 'Total con descuento' : 'Total'}</span>
            <strong>{dinero(total)}</strong>
          </p>

          <h3>¿Cómo paga?</h3>
          <ElegirPago pago={pagoSel} cuentas={cuentas} onCambio={setPagoSel} movil />

          {metodo === 'efectivo' ? (
            <div className="cm-efectivo">
              <label>
                Recibido
                <input
                  className="campo"
                  inputMode="numeric"
                  placeholder="$ 0"
                  value={pago ? dinero(pago) : ''}
                  onChange={(e) => setRecibido(e.target.value)}
                />
              </label>
              <div className="cm-rapidos">
                {[total, ...BILLETES[paisActual()]]
                  .filter((v, i, a) => v >= total && a.indexOf(v) === i)
                  .map((v) => (
                    <button key={v} onClick={() => setRecibido(String(v))}>
                      {v === total ? 'Exacto' : dinero(v)}
                    </button>
                  ))}
              </div>
              {pago > 0 && (
                <p className={`cm-vueltas ${vueltas < 0 ? 'falta' : ''}`}>
                  {vueltas < 0 ? `Faltan ${dinero(-vueltas)}` : `Vueltas: ${dinero(vueltas)}`}
                </p>
              )}
            </div>
          ) : (
            DESTINO[metodo] === 'banco' &&
            metodo.startsWith('tarjeta') && (
              <p className="muted pequeno">Cobra {dinero(total)} en el datáfono y, cuando salga aprobado, toca Cobrar aquí.</p>
            )
          )}

          {/* Pagan después: se guarda como cuenta abierta con la mesa o el nombre */}
          <section className="cm-dejar-abierta">
            {cuentaSel ? (
              <div className="en-fila">
                <button className="boton primario" disabled={cobrando || carrito.length === 0} onClick={() => void dejarAbierta(true)}>
                  Enviar a cocina
                </button>
                <button className="boton" disabled={cobrando || carrito.length === 0} onClick={() => void dejarAbierta()}>
                  Guardar y dejar abierta
                </button>
                {cancelando ? (
                  <button className="boton peligro" disabled={cobrando} onClick={() => void cancelar()}>
                    Sí, cancelar cuenta
                  </button>
                ) : (
                  <button className="boton peligro" disabled={cobrando} onClick={() => setCancelando(true)}>
                    Cancelar cuenta
                  </button>
                )}
              </div>
            ) : nombreCuenta == null ? (
              <div className="en-fila">
                <button className="boton" disabled={cobrando || carrito.length === 0} onClick={() => setNombreCuenta('')}>
                  Enviar a cocina
                </button>
                <button className="boton" disabled={cobrando || carrito.length === 0} onClick={() => setNombreCuenta('')}>
                  Dejar abierta (pagan después)
                </button>
              </div>
            ) : (
              <form
                className="en-fila"
                onSubmit={(e) => {
                  e.preventDefault()
                  void dejarAbierta(true)
                }}
              >
                <input
                  className="campo"
                  autoFocus
                  maxLength={40}
                  placeholder="Mesa 3, Laura, Domicilio…"
                  value={nombreCuenta}
                  onChange={(e) => setNombreCuenta(e.target.value)}
                />
                <button type="submit" className="boton primario" disabled={cobrando}>
                  Enviar a cocina
                </button>
                <button type="button" className="boton" disabled={cobrando || !nombreCuenta.trim()} onClick={() => void dejarAbierta(false)}>
                  Dejar abierta
                </button>
              </form>
            )}
          </section>
          {error && <p className="aviso alerta">{error}</p>}
        </main>
        <footer className="cm-pie">
          <button
            className="boton primario grande"
            disabled={
              cobrando || carrito.length === 0 || malDescuento != null || (metodo === 'efectivo' && pago > 0 && vueltas < 0) || pagoIncompleto(pagoSel, cuentas)
            }
            onClick={() => void cobrar()}
          >
            {cobrando ? (point.disponible && formaDe(metodo) === 'tarjeta' ? 'Cobrando en el datáfono…' : 'Registrando…') : `Cobrar ${dinero(total)}`}
          </button>
          {point.dialogo}
        </footer>
      </div>
    )

  return (
    <div className="cm">
      <Barra titulo={cuentaSel ? `Cuenta: ${cuentaSel.nombre}` : 'Venta'} onVolver={onVolver} />
      {abiertas.length > 0 && (
        <div className="cm-cuentas">
          <span className="muted pequeno">Cuentas abiertas</span>
          <div className="chips">
            {abiertas.map((k) => (
              <button
                key={k.id}
                className={`chip ${k.id === cuentaId ? 'activa' : ''}`}
                onClick={() => (k.id === cuentaId ? nueva() : elegirCuenta(k.id))}
              >
                {k.nombre} · {dinero(lineasDeCuenta(k, productos).reduce((t, it) => t + it.cantidad * it.precioUnit, 0))}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="cm-categorias" role="tablist">
        {categorias.map((c) => (
          <button key={c} role="tab" aria-selected={c === categoria} className={c === categoria ? 'activa' : ''} onClick={() => setCategoria(c)}>
            {c}
          </button>
        ))}
      </div>
      {grupo && (
        <ElegirDeGrupo
          nombre={grupo.nombre}
          productos={grupo.productos}
          cuantos={cuantos}
          onCancelar={() => setGrupo(null)}
          onElegir={(p) => {
            setGrupo(null)
            agregar(p.id)
          }}
        />
      )}
      {armando && (
        <ElegirSabores
          producto={armando}
          productos={productos}
          onCancelar={() => setArmando(null)}
          onListo={(s) => {
            setArmando(null)
            agregar(armando.id, s)
          }}
        />
      )}
      <main className="cm-productos">
        {agrupar(visibles).map((m) => {
          if (m.tipo === 'grupo') {
            const n = m.productos.reduce((s, x) => s + cuantos(x.id), 0)
            const r = rangoPrecio(m.productos)
            return (
              <button key={`g:${m.nombre}`} className={`cm-producto ${n ? 'con' : ''}`} onClick={() => setGrupo(m)}>
                <FotoProducto producto={m.productos.find((x) => x.imagen) ?? m.productos[0]} />
                <span className="cm-nombre">{m.nombre}</span>
                <strong>{r.igual ? dinero(r.min) : `desde ${dinero(r.min)}`}</strong>
                <span className="cm-sabores">{m.productos.length} opciones</span>
                {n > 0 && <span className="cm-cantidad">{n}</span>}
              </button>
            )
          }
          const p = m.producto
          const n = cuantos(p.id)
          return (
            <button key={p.id} className={`cm-producto ${n ? 'con' : ''}`} onClick={() => agregar(p.id)}>
              <FotoProducto producto={p} />
              <span className="cm-nombre">{p.nombre}</span>
              <strong>{dinero(p.precio)}</strong>
              {n > 0 && <span className="cm-cantidad">{n}</span>}
            </button>
          )
        })}
        {visibles.length === 0 && <p className="muted">Este negocio todavía no tiene productos. Agrégalos desde la página web.</p>}
      </main>
      {carrito.length > 0 && (
        <footer className="cm-pie">
          <button className="boton grande" onClick={() => (cuentaSel ? nueva() : (setCarrito([]), setDescuento(null)))}>
            {cuentaSel ? 'Soltar' : 'Borrar'}
          </button>
          <button className="boton primario grande" onClick={() => setPaso('cobrar')}>
            Cobrar {unidades} · {dinero(total)}
          </button>
        </footer>
      )}
    </div>
  )
}

// ───────────── Inventario: el cajero solicita, el dueño revisa ─────────────

function Inventario({ onVolver }: { onVolver: () => void }) {
  const { caja } = useNube()
  const abiertas = useSolicitudesAbiertas()
  if (caja) return <Solicitar onVolver={onVolver} />
  return (
    <div className="cm">
      <Barra titulo="Solicitudes de inventario" onVolver={onVolver} />
      <main className="cm-cierre">
        <SolicitudesInventario titulo={false} />
        {abiertas.length === 0 && (
          <p className="muted">No hay solicitudes por revisar. Cuando un cajero pida inventario, aparece aquí.</p>
        )}
      </main>
    </div>
  )
}

const sinTildes = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

function Solicitar({ onVolver }: { onVolver: () => void }) {
  const negocio = useNegocio()
  const punto = usePunto()
  const { insumos, solicitudes } = useDatos()
  // Arranca con lo que está bajo el mínimo y la cantidad sugerida; el cajero quita, agrega o corrige
  const [pedido, setPedido] = useState<Record<number, string>>(() =>
    negocio && punto != null
      ? Object.fromEntries(porPedir(negocio, punto).map((p) => [p.insumo.id, p.pedir > 0 ? String(p.pedir) : '']))
      : {},
  )
  const [buscar, setBuscar] = useState('')
  const [nota, setNota] = useState('')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [enviada, setEnviada] = useState(false)
  const numero = (t: string) => Number(t.replace(',', '.')) || 0
  const elegidos = insumos.filter((i) => i.id in pedido).sort((a, b) => a.nombre.localeCompare(b.nombre))
  const q = sinTildes(buscar)
  const resultados = q
    ? insumos.filter((i) => !(i.id in pedido) && sinTildes(i.nombre).includes(q)).sort((a, b) => a.nombre.localeCompare(b.nombre))
    : []
  const listos = elegidos.filter((i) => numero(pedido[i.id]) > 0)
  const mias = solicitudes.slice(0, 5)

  const enviar = async () => {
    if (listos.length === 0) return setError('Escribe cuánto necesitas de al menos un insumo.')
    setEnviando(true)
    setError('')
    const e = await solicitarInventario(
      listos.map((i) => ({ insumoId: i.id, cantidad: numero(pedido[i.id]) })),
      nota.trim(),
    )
    setEnviando(false)
    if (e) return setError(e)
    navigator.vibrate?.(30)
    setPedido({})
    setNota('')
    setEnviada(true)
  }

  return (
    <div className="cm">
      <Barra titulo="Solicitar inventario" onVolver={onVolver} />
      <main className="cm-cierre">
        {enviada && <div className="aviso ok">✓ Solicitud enviada. Te avisamos aquí cuando el jefe responda.</div>}
        <p className="muted pequeno">
          {elegidos.length > 0
            ? 'Ya pusimos lo que está por acabarse con la cantidad sugerida. Corrige, quita o busca otros insumos.'
            : 'Busca lo que necesitas y escribe cuánto.'}
        </p>

        {elegidos.length > 0 && (
          <section className="cm-ventas">
            {elegidos.map((i) => (
              <div key={i.id} className="cm-venta cm-pedir">
                <div>
                  <strong>{i.nombre}</strong>
                  <div className={`pequeno ${i.stock <= 0 ? 'texto-falta' : 'muted'}`}>
                    {i.stock <= 0 ? 'Se acabó' : `Hay ${cantidadLegible(i.stock, i.unidad)}`}
                  </div>
                </div>
                <label className="cm-pedir-cantidad">
                  <input
                    className="campo"
                    inputMode="decimal"
                    placeholder="0"
                    aria-label={`Cuánto pedir de ${i.nombre}`}
                    value={pedido[i.id]}
                    onChange={(e) => setPedido((p) => ({ ...p, [i.id]: e.target.value.replace(/[^\d.,]/g, '') }))}
                  />
                  <span className="muted pequeno">{unidadCorta(i.unidad)}</span>
                </label>
                <button
                  className="cm-icono"
                  aria-label={`Quitar ${i.nombre}`}
                  onClick={() => setPedido((p) => Object.fromEntries(Object.entries(p).filter(([k]) => Number(k) !== i.id)))}
                >
                  ✕
                </button>
              </div>
            ))}
          </section>
        )}

        <input className="campo" placeholder="Buscar otro insumo…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        {resultados.length > 0 && (
          <section className="cm-ventas">
            {resultados.slice(0, 12).map((i) => (
              <button
                key={i.id}
                className="cm-venta cm-insumo"
                onClick={() => (setPedido((p) => ({ ...p, [i.id]: '' })), setBuscar(''))}
              >
                <span>+ {i.nombre}</span>
                <span className="muted pequeno">hay {cantidadLegible(i.stock, i.unidad)}</span>
              </button>
            ))}
          </section>
        )}
        {q && resultados.length === 0 && <p className="muted pequeno">No hay más insumos con ese nombre.</p>}

        <input
          className="campo"
          placeholder="Nota para el jefe (opcional)"
          maxLength={300}
          value={nota}
          onChange={(e) => setNota(e.target.value)}
        />
        {error && <p className="cm-error">{error}</p>}

        {mias.length > 0 && (
          <>
            <h3>Tus solicitudes</h3>
            <section className="cm-ventas">
              {mias.map((s) => (
                <div key={s.id} className="cm-venta">
                  <div>
                    <strong>
                      {s.items.length} {s.items.length === 1 ? 'insumo' : 'insumos'}
                    </strong>
                    <div className="muted pequeno">{haceCuanto(s.creadoEn)}</div>
                  </div>
                  <span className={`etiqueta ${ESTADO_SOLICITUD[s.estado].clase}`}>{ESTADO_SOLICITUD[s.estado].texto}</span>
                </div>
              ))}
            </section>
          </>
        )}
      </main>
      <footer className="cm-pie">
        <button className="boton primario grande" disabled={enviando || listos.length === 0} onClick={() => void enviar()}>
          {enviando ? 'Enviando…' : `Enviar al jefe${listos.length > 0 ? ` (${listos.length})` : ''}`}
        </button>
      </footer>
    </div>
  )
}

// ───────────── Celular de caja: PIN y vinculación ─────────────

function PantallaPin() {
  const negocio = useNegocio()
  const { caja } = useNube()
  // Solo los empleados de este punto (o de todos los puntos)
  const cajeros = empleadosDePunto(negocio?.datos.cajeros ?? [], caja?.puntoId)
  const [quien, setQuien] = useState<number | null>(null)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [probando, setProbando] = useState(false)
  const elegido = cajeros.find((c) => c.id === quien)

  const tecla = async (d: string) => {
    if (probando || !elegido) return
    setError('')
    const nuevo = (pin + d).slice(0, 4)
    setPin(nuevo)
    if (nuevo.length < 4) return
    setProbando(true)
    const r = await entrarCajero(elegido.id, nuevo)
    setProbando(false)
    setPin('')
    if (r) {
      setError(r)
      navigator.vibrate?.([60, 40, 60])
    }
  }

  return (
    <div className="cm">
      <Encabezado />
      <main className="cm-inicio">
        {!elegido ? (
          <>
            <h1>¿Quién eres?</h1>
            <div className="cm-lista">
              {cajeros.map((c) => (
                <button key={c.id} className="cm-fila" onClick={() => setQuien(c.id)}>
                  <span className="cm-avatar" aria-hidden="true">
                    {c.nombre.slice(0, 1).toUpperCase()}
                  </span>
                  <strong>{c.nombre}</strong>
                </button>
              ))}
            </div>
            {cajeros.length === 0 && (
              <p className="muted">
                Todavía no hay cajeros. El dueño los crea en la página web: Configuración → Cajeros.
              </p>
            )}
          </>
        ) : (
          <>
            <h1>Hola, {elegido.nombre.split(' ')[0]}</h1>
            <p className="muted">Escribe tu PIN</p>
            <div className={`cm-puntos-pin ${error ? 'error' : ''}`} aria-label={`${pin.length} de 4 números`}>
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className={i < pin.length ? 'lleno' : ''} />
              ))}
            </div>
            {error && <p className="cm-vueltas falta">{error}</p>}
            <div className="cm-teclado">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button key={d} onClick={() => void tecla(d)}>
                  {d}
                </button>
              ))}
              <button className="suave" onClick={() => (setQuien(null), setPin(''), setError(''))}>
                Volver
              </button>
              <button onClick={() => void tecla('0')}>0</button>
              <button className="suave" aria-label="Borrar" onClick={() => setPin((p) => p.slice(0, -1))}>
                ⌫
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  )
}

// Sesión de caja abierta pero sin vincular (o la desvincularon): pide el código que da el dueño en la web.
export function VincularCaja() {
  const [codigo, setCodigo] = useState('')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const limpio = codigo.toUpperCase().replace(/[^A-Z0-9]/g, '')

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault()
    setEnviando(true)
    const r = await vincularCaja(limpio)
    setEnviando(false)
    if (r) setError(r)
  }

  return (
    <div className="cm">
      <header className="cm-encabezado">
        <span className="cm-icono" aria-hidden="true" />
        <div className="cm-negocio">
          <LogoVendiMax tamano={26} />
        </div>
        <span className="cm-icono" aria-hidden="true" />
      </header>
      <main className="cm-inicio">
        <h1>Vincular este celular como caja</h1>
        <p className="muted">
          En la página web de VendiMax, el dueño entra a <strong>Configuración → Celulares de caja</strong>, toca “Vincular
          un celular” y te da un código de 8 letras.
        </p>
        <form className="cm-contar" onSubmit={(e) => void enviar(e)}>
          <label>
            Código
            <input
              className="campo codigo-entrada"
              value={codigo}
              onChange={(e) => (setCodigo(e.target.value), setError(''))}
              placeholder="XXXX-XXXX"
              autoCapitalize="characters"
              autoComplete="off"
              maxLength={12}
              autoFocus
            />
          </label>
          {error && <p className="aviso alerta">{error}</p>}
          <button className="boton primario grande" disabled={enviando || limpio.length !== 8}>
            {enviando ? 'Vinculando…' : 'Vincular'}
          </button>
        </form>
        <button className="enlace" onClick={() => void salir()}>
          Volver a entrar con correo y contraseña
        </button>
      </main>
    </div>
  )
}

// ───────────── Cierre de caja ─────────────

// Hoy: lo que va desde el último cierre de este punto (o la medianoche) y se guarda al cerrar.
// Días anteriores (solo el dueño): el resumen del día, sin guardar.
const textoDiferencia = (d: number) => (d === 0 ? 'cuadra' : d > 0 ? `sobran ${dinero(d)}` : `faltan ${dinero(-d)}`)

function Cierre({ onVolver }: { onVolver: () => void }) {
  const { pedidos, cierres, puntos, egresos, cuentas: abiertas, cajeros } = useDatos()
  const apertura = useApertura()
  const encargado = useEncargado()
  const [responsable, setResponsable] = useState<Responsable>(RESPONSABLE_VACIO)
  const negocio = useNegocio()
  const { caja } = useNube()
  const cajero = useCajero()
  const punto = usePunto() ?? puntos.find((p) => p.activo)?.id ?? null
  const [dia, setDia] = useState(hoy)
  const [contado, setContado] = useState('')
  const [nota, setNota] = useState('')
  const [anulando, setAnulando] = useState<number | null>(null)
  const [aviso, setAviso] = useState('')
  const [error, setError] = useState('')
  const [cerrando, setCerrando] = useState(false)
  const [guardado, setGuardado] = useState<CierreGuardado | null>(null)

  const esHoy = dia === hoy()
  // Hoy con la caja abierta: desde que se abrió; si no, desde el último cierre
  const desdeMs = esHoy ? (apertura ? new Date(apertura.abiertaEn).getTime() : desdeCierre(cierres, punto).getTime()) : null
  const desde = desdeMs == null ? null : new Date(desdeMs)
  const delPunto = useMemo(() => pedidos.filter((p) => punto == null || p.puntoId === punto), [pedidos, punto])
  const enRango = useMemo(
    () => delPunto.filter((p) => (desdeMs != null ? new Date(p.fecha).getTime() >= desdeMs : diaLocal(p.fecha) === dia)),
    [delPunto, desdeMs, dia],
  )
  const validas = enRango.filter((p) => p.estado !== 'anulado')
  const anuladas = delPunto.filter((p) =>
    p.estado === 'anulado' && (desde ? p.anuladoEn != null && new Date(p.anuladoEn) >= desde : diaLocal(p.fecha) === dia),
  )
  const cierresDelDia = cierres.filter((c) => (punto == null || c.puntoId === punto) && diaLocal(c.hasta) === dia)
  const efectivo = suma(validas.filter((p) => DESTINO[p.metodo] === 'efectivo'))
  const banco = suma(validas.filter((p) => DESTINO[p.metodo] === 'banco'))
  // Por forma de pago y, en transferencias, por cuenta (Transferencia · Nequi, Transferencia · BBVA…)
  const etiquetas = [...new Set(validas.map((p) => etiquetaPago(p.metodo, p.cuenta)))]
  const porMetodo = etiquetas
    .map((m) => {
      const de = validas.filter((p) => etiquetaPago(p.metodo, p.cuenta) === m)
      return { m, total: suma(de), n: de.length }
    })
    .sort((a, b) => b.total - a.total)
  const contadoN = Number(contado) || 0
  const base = apertura?.base ?? 0
  // Gastos pagados en efectivo desde que se abrió (la caja del celular no ve egresos: los descuenta la base al guardar)
  const gastos =
    apertura && desdeMs != null
      ? egresos
          .filter((e) => e.puntoId === apertura.puntoId && e.metodo === 'efectivo' && e.creadoEn && new Date(e.creadoEn).getTime() >= desdeMs)
          .reduce((t, e) => t + e.valor, 0)
      : 0
  const esperado = base + efectivo - gastos
  const diferencia = contadoN - esperado
  const nombreCajero = (id?: number) => (id ? (negocio?.datos.cajeros.find((c) => c.id === id)?.nombre ?? 'Cajero') : 'Dueño')
  const nombrePunto = puntos.find((p) => p.id === punto)?.nombre
  const empleadosCierre = caja ? [] : empleadosDePunto(cajeros, punto)
  const pideCierre = !caja && apertura?.cajeroId != null && empleadosCierre.length > 0

  const cerrar = async () => {
    if (cerrando) return
    // Celular del dueño/encargado: quién cierra con su PIN (el dueño puede cerrar sin él)
    if (pideCierre && encargado && !responsableListo(responsable)) return setError('Pide el PIN del responsable para cerrar.')
    setCerrando(true)
    setError('')
    const p = await paseDe(responsable)
    setResponsable(RESPONSABLE_VACIO)
    const r = 'error' in p ? p : await cerrarCaja(contadoN, nota, p.pase)
    setCerrando(false)
    if ('error' in r) return setError(r.error)
    navigator.vibrate?.(40)
    setGuardado(r.cierre)
  }

  const compartir = async (t: string) => {
    try {
      if (navigator.share) return await navigator.share({ text: t })
      await navigator.clipboard.writeText(t)
      setAviso('Cierre copiado: pégalo en WhatsApp.')
    } catch {
      // la persona canceló el compartir
    }
  }

  if (guardado) {
    const texto = [
      `Cierre de caja · ${negocio?.nombre ?? ''}${nombrePunto ? ` · ${nombrePunto}` : ''}`,
      `${new Date(guardado.hasta).toLocaleDateString('es-CO', { dateStyle: 'long' })}, de ${hora(guardado.desde)} a ${hora(guardado.hasta)}`,
      `Cerró: ${guardado.hechoPor}`,
      `Ventas: ${guardado.ventas} · Total: ${dinero(guardado.total)}`,
      ...METODOS.filter((m) => guardado.porMetodo[m]).map((m) => `  ${etiquetaPago(m)}: ${dinero(guardado.porMetodo[m] ?? 0)}`),
      ...(guardado.base ? [`Base: ${dinero(guardado.base)}`] : []),
      ...(guardado.egresosEfectivo ? [`Gastos en efectivo: ${dinero(guardado.egresosEfectivo)}`] : []),
      `Efectivo esperado: ${dinero(guardado.efectivoEsperado)} · contado: ${dinero(guardado.efectivoContado)} → ${textoDiferencia(guardado.diferencia)}`,
      ...(guardado.anuladas ? [`Anuladas: ${guardado.anuladas} (${dinero(guardado.anuladoTotal)})`] : []),
      ...(guardado.nota ? [`Nota: ${guardado.nota}`] : []),
    ].join('\n')
    return (
      <div className="cm">
        <Barra titulo="Cierre guardado" onVolver={onVolver} />
        <main className="cm-listo">
          <div className="cm-chulo" aria-hidden="true">
            ✓
          </div>
          <h2>Caja cerrada</h2>
          <p className="cm-gran-total">{dinero(guardado.total)}</p>
          <p className="muted">
            {guardado.ventas} {guardado.ventas === 1 ? 'venta' : 'ventas'} · de {hora(guardado.desde)} a {hora(guardado.hasta)}
          </p>
          <p className={`cm-vueltas ${guardado.diferencia === 0 ? 'cuadra' : 'falta'}`}>
            {guardado.diferencia === 0 ? '✓ La caja cuadra' : `Efectivo: ${textoDiferencia(guardado.diferencia)}`}
          </p>
          <p className="muted pequeno">El dueño ya lo puede ver en la página web.</p>
          {aviso && <p className="aviso ok">{aviso}</p>}
        </main>
        <footer className="cm-pie">
          <button className="boton grande" onClick={() => void compartir(texto)}>
            Compartir
          </button>
          <button className="boton primario grande" onClick={onVolver}>
            Inicio
          </button>
        </footer>
      </div>
    )
  }

  return (
    <div className="cm">
      <Barra titulo="Cierre de caja" onVolver={onVolver} />
      <main className="cm-cierre">
        {/* El cajero solo cierra lo de hoy; el dueño puede mirar días anteriores */}
        {!caja && (
          <label className="cm-dia">
            Día
            <input className="campo" type="date" value={dia} max={hoy()} onChange={(e) => e.target.value && setDia(e.target.value)} />
          </label>
        )}
        {esHoy && !apertura && <p className="aviso">La caja está cerrada. Para vender, ábrela en Venta.</p>}
        {esHoy && apertura && (
          <p className="muted pequeno">
            Caja abierta desde las {hora(apertura.abiertaEn)} por {apertura.abiertaPor} · base {dinero(base)}
            {cajero && ` · cierra ${cajero.nombre}`}
          </p>
        )}
        {esHoy && apertura && abiertas.length > 0 && (
          <p className="aviso alerta">
            Hay {abiertas.length} {abiertas.length === 1 ? 'cuenta abierta' : 'cuentas abiertas'} ({abiertas.map((k) => k.nombre).join(', ')}).
            Cóbralas o cancélalas en Venta antes de cerrar.
          </p>
        )}

        {cierresDelDia.length > 0 && (
          <section className="cm-tabla">
            {cierresDelDia.map((c) => (
              <div key={c.id}>
                <span>
                  Cierre {hora(c.hasta)} · {c.hechoPor}
                  <span className="muted pequeno"> · {textoDiferencia(c.diferencia)}</span>
                </span>
                <strong>{dinero(c.total)}</strong>
              </div>
            ))}
          </section>
        )}

        <section className="cm-resumen">
          <div className="cm-cifra grande">
            <span>Total vendido</span>
            <strong>{dinero(suma(validas))}</strong>
            <span className="muted pequeno">
              {validas.length} {validas.length === 1 ? 'venta' : 'ventas'}
            </span>
          </div>
          <div className="cm-cifra">
            <span>Efectivo</span>
            <strong>{dinero(efectivo)}</strong>
          </div>
          <div className="cm-cifra">
            <span>Banco</span>
            <strong>{dinero(banco)}</strong>
          </div>
        </section>

        {porMetodo.length > 0 && (
          <section className="cm-tabla">
            {porMetodo.map((x) => (
              <div key={x.m}>
                <span>
                  {x.m} <span className="muted pequeno">({x.n})</span>
                </span>
                <strong>{dinero(x.total)}</strong>
              </div>
            ))}
          </section>
        )}

        {anuladas.length > 0 && (
          <section className="cm-tabla cm-anuladas">
            <div>
              <span>
                Anuladas <span className="muted pequeno">({anuladas.length})</span>
              </span>
              <strong>{dinero(suma(anuladas))}</strong>
            </div>
          </section>
        )}

        {esHoy && apertura && (
          <section className="cm-contar">
            <p className="muted pequeno">
              Debe haber <strong>{dinero(esperado)}</strong> = base {dinero(base)} + ventas en efectivo {dinero(efectivo)}
              {gastos > 0 && ` − gastos ${dinero(gastos)}`}
            </p>
            <label>
              ¿Cuánto efectivo hay en la caja?
              <input
                className="campo"
                inputMode="numeric"
                placeholder="$ 0"
                value={contado === '' ? '' : dinero(contadoN)}
                onChange={(e) => setContado(e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, ''))}
              />
            </label>
            {contado !== '' && (
              <p className={`cm-vueltas ${diferencia === 0 ? 'cuadra' : 'falta'}`}>
                {diferencia === 0 ? '✓ La caja cuadra' : diferencia > 0 ? `Sobran ${dinero(diferencia)}` : `Faltan ${dinero(-diferencia)}`}
              </p>
            )}
            <p className="muted pequeno">Cuenta todo el efectivo, base incluida.</p>
            {pideCierre && (
              <ResponsableCaja
                empleados={empleadosCierre}
                titulo="Quién cierra"
                valor={responsable}
                onCambio={(r) => (setResponsable(r), setError(''))}
                opcional={encargado ? undefined : 'Como dueño puedes cerrar sin PIN. El turno sigue a nombre del responsable.'}
              />
            )}
            <label>
              Nota <span className="muted pequeno">(opcional)</span>
              <input
                className="campo"
                value={nota}
                maxLength={500}
                onChange={(e) => setNota(e.target.value)}
                placeholder="Ej. se pagó el domicilio con la caja"
              />
            </label>
          </section>
        )}

        <h3>{esHoy ? 'Ventas de este cierre' : 'Ventas del día'}</h3>
        <section className="cm-ventas">
          {[...new Map([...enRango, ...anuladas].map((p) => [p.id, p])).values()]
            .sort((a, b) => b.fecha.localeCompare(a.fecha))
            .map((p) => (
              <div key={p.id} className={`cm-venta ${p.estado === 'anulado' ? 'anulada' : ''}`}>
                <div>
                  <strong>#{p.numero}</strong> <span className="muted pequeno">{hora(p.fecha)}</span>
                  <div className="muted pequeno">
                    {etiquetaPago(p.metodo, p.cuenta)} · {p.items.map((it) => `${it.cantidad} ${it.nombre}`).join(', ')}
                  </div>
                  {!caja && <div className="muted pequeno">Vendió: {nombreCajero(p.cajeroId)}</div>}
                </div>
                <div className="cm-venta-der">
                  <strong>{dinero(p.total)}</strong>
                  {p.estado === 'anulado' ? (
                    <span className="muted pequeno">Anulada{p.anuladoEn ? ` · ${nombreCajero(p.anuladoPor)}` : ''}</span>
                  ) : anulando === p.id ? (
                    <span className="cm-confirmar">
                      <button className="enlace" onClick={() => setAnulando(null)}>
                        No
                      </button>
                      <button className="enlace peligro-texto" onClick={() => (anularPedido(p.id), setAnulando(null))}>
                        Sí, anular
                      </button>
                    </span>
                  ) : (
                    (!caja || esHoy) && (
                      <button className="enlace muted pequeno" onClick={() => setAnulando(p.id)}>
                        Anular
                      </button>
                    )
                  )}
                </div>
              </div>
            ))}
          {enRango.length === 0 && anuladas.length === 0 && <p className="muted">No hay ventas {esHoy ? 'desde el último cierre' : 'este día'}.</p>}
        </section>
        {error && <p className="aviso alerta">{error}</p>}
        {aviso && <p className="aviso ok">{aviso}</p>}
      </main>
      <footer className="cm-pie">
        {esHoy ? (
          apertura ? (
            <button
              className="boton primario grande"
              onClick={() => void cerrar()}
              disabled={cerrando || contado === '' || punto == null || abiertas.length > 0}
            >
              {cerrando ? 'Guardando…' : abiertas.length > 0 ? 'Hay cuentas abiertas' : contado === '' ? 'Escribe el efectivo contado' : 'Cerrar caja'}
            </button>
          ) : (
            <button className="boton grande" onClick={onVolver}>
              Inicio
            </button>
          )
        ) : (
          <button
            className="boton primario grande"
            disabled={validas.length === 0}
            onClick={() =>
              void compartir(
                [
                  `Ventas · ${negocio?.nombre ?? ''}${nombrePunto ? ` · ${nombrePunto}` : ''} · ${new Date(`${dia}T12:00`).toLocaleDateString('es-CO', { dateStyle: 'long' })}`,
                  `Ventas: ${validas.length} · Total: ${dinero(suma(validas))}`,
                  `Efectivo: ${dinero(efectivo)} · Banco: ${dinero(banco)}`,
                  ...porMetodo.map((x) => `  ${x.m}: ${dinero(x.total)} (${x.n})`),
                ].join('\n'),
              )
            }
          >
            Compartir
          </button>
        )}
      </footer>
    </div>
  )
}
