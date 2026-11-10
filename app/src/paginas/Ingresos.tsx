import { useMemo, useState } from 'react'
import FotoProducto from '../componentes/FotoProducto'
import { anularPedido, consumoDe, cuentaParaSello, DIAS_CODIGO, registrarVenta, tarjetaDe, useDatos, useNegocio, usePunto, usePuntos } from '../data/store'
import { imprimirRecibo, reciboAutomatico, reciboDe } from '../recibo'
import { ElegirPuntoAviso } from '../componentes/SelectorPunto'
import { NOMBRE_ESTADO, type Pedido, type PedidoItem } from '../data/tipos'
import ElegirPago, { pagoIncompleto, type Pago } from '../componentes/ElegirPago'
import { etiquetaPago } from '../pagos'
import { cantidad, diaLocal, dinero, fecha, unidadCorta } from '../formato'

export default function Ingresos() {
  const [vista, setVista] = useState<'vender' | 'ventas'>('vender')
  return (
    <>
      <div className="pestanas">
        <button className={vista === 'vender' ? 'activa' : ''} onClick={() => setVista('vender')}>
          Nueva venta
        </button>
        <button className={vista === 'ventas' ? 'activa' : ''} onClick={() => setVista('ventas')}>
          Ventas
        </button>
      </div>
      {vista === 'vender' ? <VenderEnPunto /> : <Ventas />}
    </>
  )
}

// Para vender hace falta saber en qué punto: viendo "Todos", primero se elige.
function VenderEnPunto() {
  const punto = usePunto()
  const activos = usePuntos().filter((p) => p.activo)
  if (punto == null && activos.length > 1) return <ElegirPuntoAviso para="vender" />
  return <Vender />
}

function Vender() {
  const { productos, insumos, clientes, pedidos, fidelidad } = useDatos()
  const [clienteId, setClienteId] = useState<number | null>(null)
  const [buscaCliente, setBuscaCliente] = useState('')
  const [carrito, setCarrito] = useState<PedidoItem[]>([])
  const [categoria, setCategoria] = useState('Todas')
  const [pagoSel, setPagoSel] = useState<Pago>({ metodo: 'efectivo' })
  const metodo = pagoSel.metodo
  const [recibido, setRecibido] = useState('')
  const [ultima, setUltima] = useState<Pedido | null>(null)
  const [pagoUltima, setPagoUltima] = useState<number | undefined>()
  const negocio = useNegocio()
  const [cobrando, setCobrando] = useState(false)
  const [errorVenta, setErrorVenta] = useState('')

  const activos = productos.filter((p) => p.activo)
  const categorias = ['Todas', ...new Set(activos.map((p) => p.categoria))]
  const visibles = categoria === 'Todas' ? activos : activos.filter((p) => p.categoria === categoria)

  const faltantes = useMemo(() => {
    const consumo = consumoDe(carrito, productos)
    return insumos
      .filter((i) => consumo.has(i.id) && consumo.get(i.id)! > i.stock)
      .map((i) => `${i.nombre} (hay ${cantidad(i.stock)} ${unidadCorta(i.unidad)}, se necesitan ${cantidad(consumo.get(i.id)!)})`)
  }, [carrito, productos, insumos])

  const agregar = (productoId: number) => {
    const p = productos.find((x) => x.id === productoId)!
    setUltima(null)
    setCarrito((c) =>
      c.some((it) => it.productoId === productoId)
        ? c.map((it) => (it.productoId === productoId ? { ...it, cantidad: it.cantidad + 1 } : it))
        : [...c, { productoId, nombre: p.nombre, cantidad: 1, precioUnit: p.precio }],
    )
  }

  const cambiarCantidad = (productoId: number | null, delta: number) =>
    setCarrito((c) =>
      c
        .map((it) => (it.productoId === productoId ? { ...it, cantidad: it.cantidad + delta } : it))
        .filter((it) => it.cantidad > 0),
    )

  const cliente = clientes.find((c) => c.id === clienteId)
  const tarjeta = cliente && tarjetaDe(cliente, pedidos, fidelidad)
  const qc = buscaCliente.trim().toLowerCase()
  const sugeridos = qc
    ? clientes
        .filter((c) => c.nombre.toLowerCase().includes(qc) || (/\d/.test(qc) && c.telefono.replace(/\D/g, '').includes(qc.replace(/\D/g, ''))))
        .slice(0, 5)
    : []
  const total = carrito.reduce((s, it) => s + it.cantidad * it.precioUnit, 0)
  const cambio = Number(recibido) - total
  // Sellos que suma esta venta: desde el mínimo; la primera que cuenta vale doble
  const alcanza = cuentaParaSello(total, fidelidad)
  const sellosGanados = tarjeta && alcanza ? (tarjeta.comprasConSello === 0 ? fidelidad.bonoPrimera : 1) : 0

  const cobrar = async () => {
    if (cobrando) return
    setCobrando(true)
    setErrorVenta('')
    const r = await registrarVenta(carrito, metodo, clienteId ?? undefined, pagoSel.cuenta)
    setCobrando(false)
    // Si falla (p. ej. sin internet) el carrito se queda para volver a intentar
    if ('error' in r) return setErrorVenta(r.error)
    setUltima(r.pedido)
    const pago = metodo === 'efectivo' ? Number(recibido) || undefined : undefined
    setPagoUltima(pago)
    // En el computador de la caja se puede dejar que imprima solo (Configuración → Impresora y recibo)
    if (negocio && reciboAutomatico()) imprimirRecibo(reciboDe(negocio, r.pedido, pago))
    setCarrito([])
    setRecibido('')
    setClienteId(null)
    setBuscaCliente('')
  }

  return (
    <div className="pos">
      <div>
        <div className="chips">
          {categorias.map((c) => (
            <button key={c} className={`chip ${c === categoria ? 'activa' : ''}`} onClick={() => setCategoria(c)}>
              {c}
            </button>
          ))}
        </div>
        <div className="rejilla">
          {visibles.map((p) => (
            <button key={p.id} className="tarjeta-producto" onClick={() => agregar(p.id)}>
              <FotoProducto producto={p} />
              <strong>{p.nombre}</strong>
              <span className="precio">{dinero(p.precio)}</span>
            </button>
          ))}
        </div>
      </div>

      <aside className="panel carrito">
        <h2 className="subtitulo">Venta actual</h2>
        {ultima && (
          <p className="aviso ok">
            Venta #{ultima.numero} registrada por {dinero(ultima.total)}. El inventario ya se descontó.
            {ultima.clienteId &&
              (cuentaParaSello(ultima.total, fidelidad) ? ' Se sumaron los sellos al cliente.' : ' No sumó sello (no llegó al mínimo).')}{' '}
            {negocio && (
              <button className="enlace" onClick={() => imprimirRecibo(reciboDe(negocio, ultima, pagoUltima))}>
                🧾 Imprimir recibo
              </button>
            )}
          </p>
        )}
        {ultima?.codigo && (
          <div className="codigo-caja">
            <span className="muted pequeno">Código de sellos para el cliente</span>
            <strong className="codigo-grande">{ultima.codigo}</strong>
            <span className="muted pequeno">
              Lo escribe en su tarjeta (QR). Sirve una vez y dura {DIAS_CODIGO} días.
            </span>
          </div>
        )}
        {carrito.length === 0 && !ultima && <p className="muted">Toca un producto para agregarlo.</p>}
        {carrito.map((it) => (
          <div key={it.productoId} className="linea-carrito">
            <div>
              <div>{it.nombre}</div>
              <div className="muted pequeno">{dinero(it.precioUnit)} c/u</div>
            </div>
            <div className="contador">
              <button className="boton" onClick={() => cambiarCantidad(it.productoId, -1)}>
                −
              </button>
              <span>{it.cantidad}</span>
              <button className="boton" onClick={() => cambiarCantidad(it.productoId, 1)}>
                +
              </button>
            </div>
            <strong>{dinero(it.cantidad * it.precioUnit)}</strong>
          </div>
        ))}

        {carrito.length > 0 && (
          <>
            <div className="total">
              <span>Total</span>
              <strong>{dinero(total)}</strong>
            </div>
            <div className="selector-cliente">
              <span>Cliente (sellos)</span>
              {cliente ? (
                <div className="cliente-elegido">
                  <div>
                    <strong>{cliente.nombre}</strong>
                    <div className="muted pequeno">
                      {tarjeta!.sellos}/{fidelidad.meta} sellos ·{' '}
                      {alcanza
                        ? `esta compra suma ${sellosGanados}${tarjeta!.comprasConSello === 0 ? ' (primera compra)' : ''}`
                        : `no suma: el mínimo es ${dinero(fidelidad.minimo)}`}
                    </div>
                  </div>
                  <button className="enlace" onClick={() => setClienteId(null)}>
                    Quitar
                  </button>
                </div>
              ) : (
                <>
                  <input
                    className="campo"
                    placeholder="Nombre o celular (opcional)"
                    value={buscaCliente}
                    onChange={(e) => setBuscaCliente(e.target.value)}
                  />
                  {sugeridos.map((c) => (
                    <button key={c.id} className="sugerencia" onClick={() => setClienteId(c.id)}>
                      {c.nombre} <span className="muted pequeno">{c.telefono}</span>
                    </button>
                  ))}
                  {qc && sugeridos.length === 0 && <span className="muted pequeno">No está registrado.</span>}
                </>
              )}
            </div>
            <div className="campo-grupo">
              <span>Forma de pago</span>
              <ElegirPago pago={pagoSel} cuentas={negocio?.cuentas ?? []} onCambio={setPagoSel} />
            </div>
            {metodo === 'efectivo' && (
              <label>
                Recibido
                <input className="campo" type="number" min={0} value={recibido} onChange={(e) => setRecibido(e.target.value)} />
                {Number(recibido) > 0 && (
                  <span className={cambio < 0 ? 'negativo pequeno' : 'muted pequeno'}>
                    {cambio < 0 ? `Faltan ${dinero(-cambio)}` : `Cambio: ${dinero(cambio)}`}
                  </span>
                )}
              </label>
            )}
            {faltantes.length > 0 && (
              <div className="aviso alerta">
                No alcanza el inventario de: {faltantes.join('; ')}. Puedes vender igual y quedará en negativo.
              </div>
            )}
            {errorVenta && <div className="aviso alerta">{errorVenta}</div>}
            <button className="boton primario grande" onClick={() => void cobrar()} disabled={cobrando || pagoIncompleto(pagoSel, negocio?.cuentas ?? [])}>
              {cobrando ? 'Registrando…' : `Cobrar ${dinero(total)}`}
            </button>
          </>
        )}
      </aside>
    </div>
  )
}

function Ventas() {
  const { pedidos } = useDatos()
  const [desde, setDesde] = useState('2026-10-01')
  const [hasta, setHasta] = useState('2026-11-30')
  const [abierto, setAbierto] = useState<number | null>(null)

  const filtrados = pedidos.filter((p) => {
    const dia = diaLocal(p.fecha)
    return dia >= desde && dia <= hasta
  })
  const validos = filtrados.filter((p) => p.estado !== 'anulado')
  const total = validos.reduce((s, p) => s + p.total, 0)

  return (
    <>
      <div className="barra">
        <label className="en-linea">
          Desde <input className="campo" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        </label>
        <label className="en-linea">
          Hasta <input className="campo" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </label>
        <span className="espacio" />
        <span>
          <strong>{validos.length}</strong> ventas · <strong>{dinero(total)}</strong>
        </span>
      </div>

      <div className="panel tabla-envoltura">
        <table className="tabla">
          <thead>
            <tr>
              <th>Número</th>
              <th>Fecha</th>
              <th>Productos</th>
              <th>Pago</th>
              <th>Estado</th>
              <th className="derecha">Total</th>
            </tr>
          </thead>
          <tbody>
            {filtrados.map((p) => (
              <FilaVenta key={p.id} p={p} abierto={abierto === p.id} onClick={() => setAbierto(abierto === p.id ? null : p.id)} />
            ))}
          </tbody>
        </table>
        {filtrados.length === 0 && <p className="muted vacio">No hay ventas en ese periodo.</p>}
      </div>
    </>
  )
}

function FilaVenta({ p, abierto, onClick }: { p: Pedido; abierto: boolean; onClick: () => void }) {
  const negocio = useNegocio()
  const unidades = p.items.reduce((s, it) => s + it.cantidad, 0)
  return (
    <>
      <tr className="clicable" onClick={onClick}>
        <td>#{p.numero}</td>
        <td>{fecha(p.fecha)}</td>
        <td className="muted">{unidades} producto(s)</td>
        <td>{etiquetaPago(p.metodo, p.cuenta)}</td>
        <td>
          <span className={`etiqueta ${p.estado === 'anulado' ? 'agotado' : p.estado === 'entregado' ? 'ok' : 'alerta'}`}>
            {NOMBRE_ESTADO[p.estado]}
          </span>
        </td>
        <td className="derecha">{dinero(p.total)}</td>
      </tr>
      {abierto && (
        <tr>
          <td colSpan={6} className="detalle">
            {p.items.map((it, i) => (
              <div key={i} className="linea-detalle">
                <span>
                  {cantidad(it.cantidad)} × {it.nombre}
                </span>
                <span>{dinero(it.cantidad * it.precioUnit)}</span>
              </div>
            ))}
            <div className="acciones">
              {p.origen === 'tiendana' && <span className="muted pequeno">Importada de Tiendana</span>}
              {p.origen === 'estimado' && <span className="muted pequeno">Venta estimada</span>}
              {p.codigo && (
                <span className="muted pequeno">
                  Código de sellos: <strong>{p.codigo}</strong> · {p.clienteId ? 'ya usado' : 'sin usar'}
                </span>
              )}
              <span className="espacio" />
              {negocio && (
                <button className="boton" onClick={() => imprimirRecibo(reciboDe(negocio, p))}>
                  🧾 Imprimir recibo
                </button>
              )}
              {p.estado !== 'anulado' && (
                <button className="boton peligro" onClick={() => anularPedido(p.id)}>
                  Anular venta
                </button>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}
