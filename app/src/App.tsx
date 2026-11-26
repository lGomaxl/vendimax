import { lazy, Suspense, useEffect, useState } from 'react'
import { leerRegistro } from './rutaPublica'

// La página del QR va en su propio archivo: quien la abre desde el panel la baja solo si la necesita
const Registro = lazy(() => import('./paginas/Registro'))
import {
  abrirNegocio,
  cerrarError,
  negocioPorSlug,
  recordarUbicacion,
  salir,
  ultimaUbicacion,
  useApertura,
  useDatos,
  useNegocio,
  useEncargado,
  useNegocios,
  useNube,
} from './data/store'
import Entrar, { NuevaClave } from './paginas/Entrar'
import PaginaLegal, { vistaLegal } from './paginas/Legal'
import Bienvenida, { vistaAfuera, RUTA_VISTA, RUTA_ADMIN, RUTA_EQUIPO, enInicioConSesion, irAlInicioGeneral } from './paginas/Bienvenida'
import CrearNegocio from './paginas/CrearNegocio'
import CajaMovil, { esModoCaja, VincularCaja } from './paginas/CajaMovil'
import Caja from './paginas/Caja'
import Clientes from './paginas/Clientes'
import Ingresos, { VentasPagina } from './paginas/Ingresos'
import PantallaCliente from './paginas/PantallaCliente'
import Inicio from './paginas/Inicio'
import Inventario from './paginas/Inventario'
import Egresos from './paginas/Egresos'
import Ayuda from './componentes/Ayuda'
import BotonInstalar from './componentes/BotonInstalar'
import BotonTema from './componentes/BotonTema'
import LogoVendiMax from './componentes/LogoVendiMax'
import Plataforma, { LogoNegocio } from './paginas/Plataforma'
import Productos from './paginas/Productos'
import Reportes from './paginas/Reportes'
import Inteligencia from './paginas/Inteligencia'
import Configuracion from './paginas/Configuracion'
import SelectorPunto from './componentes/SelectorPunto'
import VerComoCelular from './componentes/VerComoCelular'

// `ruta` es la parte del link de cada sección: /barona-pizza/clientes ('' = Inicio)
const modulos: { nombre: string; ruta: string; pagina?: () => React.JSX.Element }[] = [
  { nombre: 'Inicio', ruta: '', pagina: Inicio },
  { nombre: 'Inteligencia', ruta: 'inteligencia', pagina: Inteligencia },
  { nombre: 'Ventas', ruta: 'ventas', pagina: VentasPagina },
  { nombre: 'Ingresos', ruta: 'ingresos', pagina: Ingresos },
  { nombre: 'Egresos', ruta: 'egresos', pagina: Egresos },
  { nombre: 'Cuadrar caja', ruta: 'caja', pagina: Caja },
  { nombre: 'Productos', ruta: 'productos', pagina: Productos },
  { nombre: 'Inventario', ruta: 'inventario', pagina: Inventario },
  { nombre: 'Clientes', ruta: 'clientes', pagina: Clientes },
  { nombre: 'Reportes', ruta: 'reportes', pagina: Reportes },
  { nombre: 'Configuración', ruta: 'configuracion', pagina: Configuracion },
]

// El encargado de un punto no cambia el menú (es de todos los locales) ni la configuración del negocio
const SOLO_DUENO = new Set(['productos', 'configuracion'])
const modulosPara = (encargado: boolean) => (encargado ? modulos.filter((m) => !SOLO_DUENO.has(m.ruta)) : modulos)

// Sección según el link; si no existe (o no es para él), Inicio
const moduloDeUrl = (encargado = false) => {
  const sub = location.pathname.split('/').filter(Boolean)[1] ?? ''
  return modulosPara(encargado).find((m) => m.ruta === sub) ?? modulos[0]
}

// Links: /                       → panel de VendiMax
//        /<slug>                 → panel de ese negocio (Inicio)
//        /<slug>/<sección>       → una sección: /barona-pizza/clientes, /barona-pizza/caja…
//        /<slug>/registro        → formulario público del QR (sin menú)
//        /<slug>/privacidad      → política de tratamiento de datos de ese negocio (pública)
//        /<slug>/terminos        → términos de la tarjeta de fidelidad de ese negocio (pública)
//        /#/registro/<id>        → formato viejo del QR, se sigue aceptando
// La página del QR no depende de la sesión: se reconoce solo por el link.

// Al abrir la app instalada (start_url /?origen=app) se vuelve al último lugar visitado
if (new URLSearchParams(location.search).get('origen') === 'app') {
  const ultimo = ultimaUbicacion()
  history.replaceState(null, '', ultimo && !/\/(registro|privacidad|terminos)$/.test(ultimo) ? ultimo : '/')
}

// Negocio del link (/barona-pizza/…); solo sirve con los datos ya cargados
function negocioDeUrl() {
  const slug = location.pathname.split('/').filter(Boolean)[0]
  return slug ? negocioPorSlug(decodeURIComponent(slug).toLowerCase())?.id : undefined
}

function App() {
  const nube = useNube()
  const [registro, setRegistro] = useState(leerRegistro)
  const [afuera, setAfuera] = useState(vistaAfuera)
  const [enInicio, setEnInicio] = useState(enInicioConSesion)
  const [legal, setLegal] = useState(vistaLegal)

  // Con sesión, /entrar y /crear-cuenta no son negocios: se vuelve al panel
  useEffect(() => {
    if (nube.estado !== 'sin-sesion' && (location.pathname === RUTA_VISTA.entrar || location.pathname === RUTA_VISTA.registro))
      history.replaceState(null, '', '/')
    // Entrada del equipo: con sesión va al panel del equipo (si la cuenta no es del equipo, el panel la manda a lo suyo)
    if (nube.estado === 'listo' && location.pathname.replace(/\/+$/, '') === RUTA_EQUIPO)
      history.replaceState(null, '', nube.equipo ? RUTA_ADMIN : '/')
  }, [nube.estado])

  useEffect(() => {
    const cambio = () => (
      setRegistro(leerRegistro()), setAfuera(vistaAfuera()), setEnInicio(enInicioConSesion()), setLegal(vistaLegal())
    )
    window.addEventListener('popstate', cambio)
    window.addEventListener('hashchange', cambio)
    return () => {
      window.removeEventListener('popstate', cambio)
      window.removeEventListener('hashchange', cambio)
    }
  }, [])

  if (registro)
    return (
      <Suspense fallback={null}>
        <Registro
          key={`${registro.slug ?? registro.id}:${registro.vista ?? ''}`}
          slug={registro.slug}
          id={registro.id}
          vista={registro.vista}
        />
      </Suspense>
    )
  // Términos y privacidad de VendiMax (/terminos, /privacidad): se ven con o sin sesión
  if (legal) return <PaginaLegal vista={legal} />
  // Página de inicio general (logo de VendiMax): se ve con o sin sesión, sin cerrarla
  if (enInicio) return <Bienvenida conSesion={nube.estado !== 'sin-sesion'} equipo={nube.equipo} />
  if (nube.estado === 'sin-sesion')
    return afuera === 'inicio' ? <Bienvenida /> : <Entrar key={afuera} modoInicial={afuera} />
  if (nube.recuperando) return <NuevaClave />
  if (nube.estado === 'cargando')
    return (
      <div className="afuera">
        <header className="logo">
          <LogoVendiMax tamano={36} />
        </header>
        {nube.error ? (
          <div className="aviso alerta">
            {nube.error}{' '}
            <button className="enlace" onClick={() => location.reload()}>
              Reintentar
            </button>
          </div>
        ) : (
          <p className="muted">Cargando tus datos…</p>
        )}
      </div>
    )
  return <Adentro />
}

// En el teléfono (app instalada) se usa la caja sencilla; en la web, el sistema completo.
const MODO_CAJA = esModoCaja()

function Adentro() {
  const nube = useNube()
  const negocios = useNegocios()
  // Celular de caja (sesión anónima): siempre la caja sencilla; si no está vinculado, pide el código
  if (nube.anonima) return nube.caja ? <CajaMovil /> : <VincularCaja />
  // Cuenta nueva (no administradora) sin negocio todavía: primero crea el suyo
  if (!nube.equipo && negocios.length === 0) return <CrearNegocio />
  if (MODO_CAJA) return <CajaMovil />
  return <Panel />
}

function Panel() {
  const nube = useNube()
  const negocio = useNegocio()
  const negocios = useNegocios()

  // Al entrar y al usar atrás/adelante, la URL manda
  useEffect(() => {
    const aplicar = () => {
      // /inicio (logo de VendiMax) lo muestra App: no devolverlo al panel
      if (leerRegistro() || enInicioConSesion()) return
      // El dueño de un solo negocio entra directo al suyo; el panel de todos los clientes es de los administradores
      const unico = !nube.equipo && negocios.length === 1 ? negocios[0] : undefined
      const id = negocioDeUrl() ?? unico?.id
      if (unico && id === unico.id && !negocioDeUrl()) history.replaceState(null, '', `/${unico.slug}`)
      abrirNegocio(id ?? null, false)
      // Un link que no existe (o de un negocio que no es suyo) vuelve al inicio
      // El panel de todos los clientes (equipo de VendiMax) vive en /admin; los demás, en /
      const panel = nube.equipo ? RUTA_ADMIN : '/'
      if (id == null && location.pathname !== panel) history.replaceState(null, '', panel)
    }
    aplicar()
    window.addEventListener('popstate', aplicar)
    return () => window.removeEventListener('popstate', aplicar)
    // Solo al montar: el panel se monta cuando los datos ya cargaron
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      {nube.error && (
        <div className="aviso alerta fijo">
          {nube.error}{' '}
          <button className="enlace" onClick={cerrarError}>
            Cerrar
          </button>
        </div>
      )}
      {negocio && location.pathname.split('/').filter(Boolean)[1] === 'pantalla' ? (
        // Ventana que mira el cliente (/<slug>/pantalla): sin menú ni avisos
        <PantallaCliente key={negocio.id} />
      ) : negocio ? (
        // key: al cambiar de negocio, cada pantalla arranca de cero (filtros, carrito…)
        <PanelNegocio key={negocio.id} />
      ) : (
        <div className="afuera">
          <header className="logo">
            <button className="logo-boton" onClick={irAlInicioGeneral} aria-label="Ir a la página de inicio de VendiMax">
              <LogoVendiMax tamano={36} />
            </button>
            <span className="espacio" />
            <BotonInstalar />
            <BotonTema espacio="panel" />
            <button className="boton" onClick={() => void salir()} title={nube.correo}>
              Salir
            </button>
          </header>
          <h1>Clientes de VendiMax</h1>
          <Plataforma />
          <Ayuda pantalla="panel" />
        </div>
      )}
    </>
  )
}

function PanelNegocio() {
  const negocio = useNegocio()!
  const { equipo } = useNube()
  const encargado = useEncargado()
  const cuantos = useNegocios().length
  // Caja abierta en el punto de trabajo: banner rojo y no se puede cerrar sesión hasta cerrarla
  const apertura = useApertura()
  const { puntos } = useDatos()
  const [avisoSalir, setAvisoSalir] = useState(false)
  const [modulo, setModulo] = useState(() => moduloDeUrl(encargado))
  const Pagina = modulo.pagina

  useEffect(() => {
    // Sección inexistente en el link: se corrige a la de Inicio
    if (location.pathname.split('/').filter(Boolean)[1] !== (modulo.ruta || undefined))
      history.replaceState(null, '', `/${negocio.slug}${modulo.ruta ? `/${modulo.ruta}` : ''}`)
    const atras = () => setModulo(moduloDeUrl(encargado))
    window.addEventListener('popstate', atras)
    return () => window.removeEventListener('popstate', atras)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const ir = (m: (typeof modulos)[number]) => {
    const ruta = `/${negocio.slug}${m.ruta ? `/${m.ruta}` : ''}`
    if (location.pathname !== ruta) history.pushState(null, '', ruta)
    recordarUbicacion()
    setModulo(m)
  }

  return (
    // La app es de VendiMax (cobalto); el color del negocio solo marca su logo y lo que ve su cliente
    <div className="layout">
      <aside className="sidebar">
        <div className="logo marca-arriba">
          <button className="logo-boton" onClick={irAlInicioGeneral} aria-label="Ir a la página de inicio de VendiMax">
            <LogoVendiMax tamano={28} />
          </button>
          <span className="espacio" />
          <BotonTema key={negocio.id} espacio={`negocio-${negocio.id}`} oscuroSiempre />
        </div>
        {(equipo || cuantos > 1) && (
          <button className="enlace volver" onClick={() => abrirNegocio(null)}>
            ← Todos los clientes
          </button>
        )}
        <div className="negocio-actual" style={{ '--negocio': negocio.color ?? '#2346E8' } as React.CSSProperties}>
          <LogoNegocio negocio={negocio} />
          {!negocio.logo && <strong>{negocio.nombre}</strong>}
        </div>
        <SelectorPunto sobreOscuro />
        {modulosPara(encargado).map((m) => (
          <button
            key={m.nombre}
            className={`nav-item ${m === modulo ? 'active' : ''} ${m.ruta === 'inteligencia' ? 'nav-item-intelligence' : ''}`}
            onClick={() => ir(m)}
          >
            {m.ruta === 'inteligencia' ? <span className="nav-intelligence-label"><span aria-hidden="true">✦</span> Inteligencia</span> : m.nombre}
            {!m.pagina && <span className="badge">pronto</span>}
          </button>
        ))}
        <BotonInstalar sobreOscuro />
        <VerComoCelular negocioId={negocio.id} />
        <button
          className="enlace volver"
          title={apertura ? 'Primero cierra la caja' : undefined}
          onClick={() => (apertura ? setAvisoSalir(true) : void salir())}
        >
          Cerrar sesión
        </button>
      </aside>

      <main className="content">
        {apertura && (
          <div className="banner-caja" role="status">
            <span>
              Caja de {puntos.find((p) => p.id === apertura.puntoId)?.nombre ?? 'este punto'} abierta desde las{' '}
              {new Date(apertura.abiertaEn).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })}
              {avisoSalir && ' · Para cerrar sesión, primero cierra la caja.'}
            </span>
            {modulo.ruta !== 'ingresos' && (
              <button className="boton" onClick={() => ir(modulos.find((m) => m.ruta === 'ingresos')!)}>
                Ir a cerrar caja
              </button>
            )}
          </div>
        )}
        <h1>{modulo.nombre}</h1>
        {Pagina ? <Pagina /> : <p className="muted">Este módulo se construye en los próximos pasos.</p>}
      </main>
      <Ayuda
        pantalla={modulo.ruta}
        onIr={(ruta) => {
          const m = modulosPara(encargado).find((x) => x.ruta === ruta)
          if (m) ir(m)
        }}
      />
    </div>
  )
}

export default App
