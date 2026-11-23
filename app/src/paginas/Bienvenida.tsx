// Página de inicio pública (sin sesión): qué es VendiMax y sus beneficios. Arriba, "Iniciar sesión" y "Crear cuenta"
// llevan a Entrar.tsx (/entrar y /crear-cuenta). El texto sale de compartir/VendiMax_resumen.md: si cambia, actualizarlo aquí.
import LogoVendiMax from '../componentes/LogoVendiMax'
import BotonTema from '../componentes/BotonTema'

export type VistaAfuera = 'inicio' | 'entrar' | 'registro'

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

const grupos: { icono: string; titulo: string; items: string[] }[] = [
  {
    icono: '🧾',
    titulo: 'Ventas y caja',
    items: [
      'Caja en el computador y caja sencilla en el celular, con dos botones grandes como un datáfono.',
      'Apertura y cierre de caja por punto, con base de efectivo y responsable identificado con PIN.',
      'Cuentas abiertas para mesas o domicilios, descuentos y pizza familiar con hasta 4 sabores.',
      'Efectivo con cálculo de vueltas, tarjeta y transferencia.',
      'Cuadre de caja: cuánto debería haber en efectivo y en banco contra lo contado.',
    ],
  },
  {
    icono: '📦',
    titulo: 'Inventario con recetas',
    items: [
      'Cada producto tiene su receta: al vender se descuentan los insumos solos, también los de cada sabor.',
      'Inventario separado por punto de venta, con mínimos que avisan cuándo comprar.',
      'Los cajeros piden inventario desde el celular y el dueño aprueba y confirma la compra.',
    ],
  },
  {
    icono: '⭐',
    titulo: 'Clientes que vuelven',
    items: [
      'Tarjeta de sellos digital por QR: el cliente se registra desde su celular y suma sellos con un código de la caja.',
      'Autorización de datos y política publicada, según la Ley 1581 de 2012.',
    ],
  },
  {
    icono: '🤖',
    titulo: 'Avisos y asistencia',
    items: [
      'Bot de Telegram para el dueño: solicitudes de inventario, cierres, ventas anuladas, insumos bajos y resumen diario.',
      'Venta por nota de voz: el cajero dicta el pedido y la IA lo convierte en una venta para confirmar.',
      'Botón de Ayuda con IA que responde con el manual de la app.',
    ],
  },
  {
    icono: '🖨️',
    titulo: 'Se conecta con tu equipo',
    items: [
      'Datáfono Mercado Pago Point Smart 2: el monto sale desde VendiMax y la venta se registra sola al aprobarse.',
      'Impresora térmica: recibo y comanda de cocina, por USB directo o con la impresión del sistema.',
      'Pantalla para el cliente en un segundo monitor, con el pedido y el total.',
    ],
  },
  {
    icono: '🔒',
    titulo: 'Seguro desde la base',
    items: [
      'Cada negocio ve solo sus datos (seguridad por filas en la base de datos).',
      'Los precios los pone siempre la base de datos, no la app, para evitar ventas manipuladas.',
      'Límites de intentos en PIN, códigos de sellos y claves de clientes; las claves externas viven solo en el servidor.',
    ],
  },
]

const roles: [string, string][] = [
  ['Dueño', 'Todo su negocio y todos sus puntos.'],
  ['Encargado', 'Solo su punto de venta.'],
  ['Cajero', 'Vende, abre y cierra caja y pide inventario en su punto, con PIN.'],
]

export default function Bienvenida({ conSesion = false }: { conSesion?: boolean }) {
  const alInicio = () => (conSesion ? scrollTo({ top: 0 }) : irA('inicio'))
  return (
    <div className="bienvenida">
      <header className="bv-barra">
        <button className="logo-boton" onClick={alInicio} aria-label="Ir al inicio de VendiMax">
          <LogoVendiMax tamano={34} />
        </button>
        <span className="espacio" />
        <BotonTema espacio="panel" />
        {conSesion ? (
          <button className="boton primario" onClick={irAMiPanel}>
            Ir a mi panel
          </button>
        ) : (
          <>
            <button className="boton" onClick={() => irA('entrar')}>
              Iniciar sesión
            </button>
            <button className="boton primario" onClick={() => irA('registro')}>
              Crear cuenta
            </button>
          </>
        )}
      </header>

      <section className="bv-hero">
        <p className="bv-etiqueta">Para restaurantes y comidas rápidas</p>
        <h1>
          Tu caja, tu inventario y tus clientes, <span>en un solo lugar.</span>
        </h1>
        <p className="bv-bajada">
          VendiMax reúne la caja, el inventario con recetas, los gastos, el cuadre de caja, la tarjeta de sellos y los
          reportes. Funciona en el computador y se instala en el celular como app, sin pasar por tiendas de apps.
        </p>
        <div className="bv-acciones">
          {conSesion ? (
            <button className="boton primario bv-cta" onClick={irAMiPanel}>
              Ir a mi panel
            </button>
          ) : (
            <>
              <button className="boton primario bv-cta" onClick={() => irA('registro')}>
                Crear cuenta gratis
              </button>
              <button className="boton bv-cta" onClick={() => irA('entrar')}>
                Ya tengo cuenta
              </button>
            </>
          )}
        </div>
        <ul className="bv-cifras">
          <li>
            <strong>Computador + celular</strong> la misma cuenta
          </li>
          <li>
            <strong>Varios puntos</strong> con inventario aparte
          </li>
          <li>
            <strong>Colombia y México</strong> COP y MXN
          </li>
        </ul>
      </section>

      <section className="bv-seccion">
        <h2>Todo lo que hace por tu negocio</h2>
        <div className="bv-rejilla">
          {grupos.map((g) => (
            <article key={g.titulo} className="bv-tarjeta">
              <span className="bv-icono" aria-hidden="true">
                {g.icono}
              </span>
              <h3>{g.titulo}</h3>
              <ul>
                {g.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section className="bv-seccion">
        <h2>Cada quien ve lo que le toca</h2>
        <div className="bv-roles">
          {roles.map(([r, d]) => (
            <div key={r} className="bv-rol">
              <strong>{r}</strong>
              <span>{d}</span>
            </div>
          ))}
        </div>
      </section>

      {!conSesion && (
      <section className="bv-final">
        <h2>Empieza hoy con tu negocio</h2>
        <p>Crea tu cuenta, arma tu menú y vende desde el primer día.</p>
        <div className="bv-acciones">
          <button className="boton primario bv-cta" onClick={() => irA('registro')}>
            Crear cuenta
          </button>
          <button className="boton bv-cta" onClick={() => irA('entrar')}>
            Iniciar sesión
          </button>
        </div>
      </section>
      )}

      <footer className="bv-pie">
        <button className="logo-boton" onClick={alInicio} aria-label="Ir al inicio de VendiMax">
          <LogoVendiMax tamano={22} />
        </button>
        <span className="muted pequeno">Plataforma de ventas para negocios pequeños.</span>
      </footer>
    </div>
  )
}
