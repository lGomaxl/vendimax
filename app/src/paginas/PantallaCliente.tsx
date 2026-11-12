// Pantalla que mira el cliente: en espera muestra el logo y el menú; durante la venta, lo que lleva y el total;
// al pagar, las gracias, las vueltas y el código de sellos con el QR de la tarjeta.
// Se abre desde Ventas ("Pantalla del cliente") en un segundo monitor o en la pantalla trasera de la Sunmi.
import QRCode from 'qrcode'
import { useEffect, useMemo, useState } from 'react'
import FotoProducto from '../componentes/FotoProducto'
import { enlaceRegistro, useDatos, useNegocio } from '../data/store'
import { dinero } from '../formato'
import { etiquetaPago } from '../pagos'
import { escucharPantalla, leerPantalla, type EstadoPantalla } from '../pantallaCliente'

// Cuánto se queda el "Gracias" antes de volver a la espera
const SEGUNDOS_GRACIAS = 20
const SEGUNDOS_CON_CODIGO = 60

export default function PantallaCliente() {
  const negocio = useNegocio()!
  const { productos } = useDatos()
  return <Pantalla negocio={negocio} productos={productos} />
}

export function Pantalla({ negocio, productos }: { negocio: NegocioPantalla; productos: ReturnType<typeof useDatos>['productos'] }) {
  const [estado, setEstado] = useState<EstadoPantalla>(() => leerPantalla(negocio.id))
  const [completa, setCompleta] = useState(() => document.fullscreenElement != null)
  const [qr, setQr] = useState('')

  useEffect(() => escucharPantalla(negocio.id, setEstado), [negocio.id])

  useEffect(() => {
    document.title = `${negocio.nombre} · Pantalla del cliente`
    const cambio = () => setCompleta(document.fullscreenElement != null)
    document.addEventListener('fullscreenchange', cambio)
    return () => document.removeEventListener('fullscreenchange', cambio)
  }, [negocio.nombre])

  // Después de pagar vuelve sola a la espera
  useEffect(() => {
    if (estado.tipo !== 'pagada') return
    const t = setTimeout(() => setEstado({ tipo: 'espera' }), (estado.codigo ? SEGUNDOS_CON_CODIGO : SEGUNDOS_GRACIAS) * 1000)
    return () => clearTimeout(t)
  }, [estado])

  const enlace = enlaceRegistro(negocio)
  useEffect(() => {
    QRCode.toDataURL(enlace, { width: 480, margin: 1, errorCorrectionLevel: 'M' })
      .then(setQr)
      .catch(() => setQr(''))
  }, [enlace])

  const color = negocio.color ?? '#2346E8'
  const fidelidad = negocio.datos.fidelidad

  return (
    <div className="pc" style={{ '--negocio': color } as React.CSSProperties}>
      {!completa && (
        <button className="pc-completa" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)}>
          Pantalla completa
        </button>
      )}
      {estado.tipo === 'venta' ? (
        <Venta estado={estado} negocio={negocio} />
      ) : estado.tipo === 'pagada' ? (
        <Pagada estado={estado} qr={qr} premio={fidelidad?.premio} />
      ) : (
        <Espera negocio={negocio} productos={productos} qr={qr} premio={fidelidad?.premio} />
      )}
    </div>
  )
}

type NegocioPantalla = NonNullable<ReturnType<typeof useNegocio>>

function Logo({ negocio, grande }: { negocio: NegocioPantalla; grande?: boolean }) {
  return negocio.logo ? (
    <img className={`pc-logo ${grande ? 'grande' : ''}`} src={negocio.logo} alt={negocio.nombre} />
  ) : (
    <strong className={`pc-nombre ${grande ? 'grande' : ''}`}>{negocio.nombre}</strong>
  )
}

// En espera: logo, bienvenida y los productos (con foto) pasando de a uno
function Espera({
  negocio,
  productos,
  qr,
  premio,
}: {
  negocio: NegocioPantalla
  productos: ReturnType<typeof useDatos>['productos']
  qr: string
  premio?: string
}) {
  const conFoto = useMemo(() => productos.filter((p) => p.activo && p.imagen), [productos])
  const [i, setI] = useState(0)
  useEffect(() => {
    if (conFoto.length < 2) return
    const t = setInterval(() => setI((x) => (x + 1) % conFoto.length), 6000)
    return () => clearInterval(t)
  }, [conFoto.length])
  const p = conFoto.length ? conFoto[i % conFoto.length] : undefined

  return (
    <main className="pc-espera">
      <section className="pc-bienvenida">
        <Logo negocio={negocio} grande />
        <h1>¡Bienvenido!</h1>
        {premio && qr && (
          <div className="pc-sellos">
            <img src={qr} alt="" />
            <div>
              <strong>Suma sellos con cada compra</strong>
              <span>Escanea y gana: {premio}</span>
            </div>
          </div>
        )}
      </section>
      {p && (
        <section className="pc-destacado" key={p.id}>
          <FotoProducto producto={p} />
          <div>
            <span className="pc-categoria">{p.categoria}</span>
            <strong>{p.nombre}</strong>
            <span className="pc-precio">{dinero(p.precio)}</span>
          </div>
        </section>
      )}
    </main>
  )
}

function Venta({ estado, negocio }: { estado: Extract<EstadoPantalla, { tipo: 'venta' }>; negocio: NegocioPantalla }) {
  const vueltas = estado.recibido != null ? estado.recibido - estado.total : undefined
  return (
    <main className="pc-venta">
      <header>
        <Logo negocio={negocio} />
        <span>{estado.cuenta ? `Cuenta: ${estado.cuenta}` : 'Tu pedido'}</span>
      </header>
      <section className="pc-lineas">
        {estado.items.map((it, k) => (
          <div key={`${it.nombre}-${k}`} className="pc-linea">
            <span className="pc-cant">{it.cantidad}</span>
            <span className="pc-prod">
              {it.nombre}
              {it.sabores && <small className="pc-sabores">{it.sabores}</small>}
              {it.nota && <small className="pc-sabores">Nota: {it.nota}</small>}
            </span>
            <span>{dinero(it.cantidad * it.precioUnit)}</span>
          </div>
        ))}
      </section>
      <footer>
        {estado.recibido != null && vueltas != null && vueltas >= 0 && (
          <div className="pc-recibido">
            <span>Recibido {dinero(estado.recibido)}</span>
            <span>Vueltas {dinero(vueltas)}</span>
          </div>
        )}
        {estado.descuento != null && estado.descuento > 0 && (
          <div className="pc-recibido">
            <span>Subtotal {dinero(estado.total + estado.descuento)}</span>
            <span>Descuento −{dinero(estado.descuento)}</span>
          </div>
        )}
        <div className="pc-total">
          <span>Total</span>
          <strong>{dinero(estado.total)}</strong>
        </div>
      </footer>
    </main>
  )
}

function Pagada({ estado, qr, premio }: { estado: Extract<EstadoPantalla, { tipo: 'pagada' }>; qr: string; premio?: string }) {
  const vueltas = estado.recibido != null && estado.recibido >= estado.total ? estado.recibido - estado.total : undefined
  return (
    <main className="pc-pagada">
      <section>
        <div className="pc-chulo" aria-hidden="true">
          ✓
        </div>
        <h1>¡Gracias por tu compra!</h1>
        <p className="pc-precio">{dinero(estado.total)}</p>
        {estado.descuento != null && estado.descuento > 0 && <p>Te ahorraste {dinero(estado.descuento)}</p>}
        <p>
          {etiquetaPago(estado.metodo, estado.cuenta)} · venta #{estado.numero}
        </p>
        {vueltas != null && vueltas > 0 && <p className="pc-vueltas">Tus vueltas: {dinero(vueltas)}</p>}
      </section>
      {estado.codigo && (
        <section className="pc-codigo">
          <span>Tu código de sellos</span>
          <strong>{estado.codigo}</strong>
          {qr && <img src={qr} alt="" />}
          <span>Escanea, entra a tu tarjeta y escribe el código{premio ? ` para ganar: ${premio}` : ''}.</span>
        </section>
      )}
    </main>
  )
}
