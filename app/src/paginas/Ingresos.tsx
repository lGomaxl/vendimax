import { useEffect, useMemo, useState } from 'react'
import ElegirDeGrupo from '../componentes/ElegirDeGrupo'
import { agrupar, rangoPrecio, type Mosaico } from '../grupos'
import { abrirPantallaCliente, estadoDeCaja, publicarPantalla } from '../pantallaCliente'
import FotoProducto from '../componentes/FotoProducto'
import TurnoCaja from '../componentes/TurnoCaja'
import {
  anularPedido,
  cancelarCuenta,
  claveLinea,
  cobrarCuenta,
  consumoDe,
  cuentaParaSello,
  DIAS_CODIGO,
  guardarCuenta,
  lineasDeCuenta,
  registrarVenta,
  tarjetaDe,
  textoSabores,
  useApertura,
  useDatos,
  useNegocio,
  usePunto,
  usePuntos,
} from '../data/store'
import { imprimirComanda, imprimirRecibo, reciboAutomatico, reciboDe } from '../recibo'
import { ElegirPuntoAviso } from '../componentes/SelectorPunto'
import { NOMBRE_ESTADO, type Pedido, type PedidoItem } from '../data/tipos'
import ElegirPago, { pagoIncompleto, type Pago } from '../componentes/ElegirPago'
import { useCobroPoint } from '../componentes/CobroPoint'
import ElegirSabores from '../componentes/ElegirSabores'
import ElegirDescuento, { errorDescuento, montoDescuento } from '../componentes/ElegirDescuento'
import type { Descuento, Producto, SaborLinea } from '../data/tipos'
import { etiquetaPago, formaDe } from '../pagos'
import { cantidad, diaLocal, dinero, fecha, unidadCorta } from '../formato'
import { finDeMes, mesActual, useRecordado } from '../periodo'

// Ingresos: la caja del punto (abrir, turno y cierre del día) y el historial de ventas
export default function Ingresos() {
  const [vista, setVista] = useState<'caja' | 'historial'>('caja')
  return (
    <>
      <div className="pestanas">
        <button className={vista === 'caja' ? 'activa' : ''} onClick={() => setVista('caja')}>
          Caja
        </button>
        <button className={vista === 'historial' ? 'activa' : ''} onClick={() => setVista('historial')}>
          Historial de ventas
        </button>
      </div>
      {vista === 'caja' ? <TurnoCaja /> : <Ventas />}
    </>
  )
}

// Ventas: vender (solo con la caja del punto abierta) y las cuentas abiertas.
// Para vender hace falta saber en qué punto: viendo "Todos", primero se elige.
export function VentasPagina() {
  const punto = usePunto()
  const activos = usePuntos().filter((p) => p.activo)
  const apertura = useApertura()
  if (punto == null && activos.length > 1) return <ElegirPuntoAviso para="vender" />
  if (!apertura) return <TurnoCaja />
  return (
    <>
      <BotonPantallaCliente />
      <Vender />
    </>
  )
}

// Abre en otra ventana lo que ve el cliente (segundo monitor o pantalla trasera de la Sunmi)
function BotonPantallaCliente() {
  const negocio = useNegocio()
  const [bloqueada, setBloqueada] = useState(false)
  if (!negocio) return null
  return (
    <div className="barra">
      <span className="muted pequeno">
        {bloqueada
          ? 'El navegador bloqueó la ventana: permite las ventanas emergentes de esta página y vuelve a tocar el botón.'
          : 'El cliente puede ver su pedido en otra pantalla.'}
      </span>
      <button className="boton" onClick={() => void abrirPantallaCliente(negocio.slug).then((ok) => setBloqueada(!ok))}>
        Pantalla del cliente
      </button>
    </div>
  )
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
  // Cuenta abierta elegida (venta en pausa) y nombre para dejar la actual abierta
  const { cuentas } = useDatos()
  const [cuentaId, setCuentaId] = useState<number | null>(null)
  const [nombreCuenta, setNombreCuenta] = useState<string | null>(null)
  const [cancelando, setCancelando] = useState(false)
  const cuentaSel = cuentas.find((k) => k.id === cuentaId)
  // Descuento al cobrar (la base hace la cuenta final); `vuelta` reinicia el selector al limpiar
  const [descuento, setDescuento] = useState<Descuento | null>(null)
  const [vuelta, setVuelta] = useState(0)

  // Lo que ve el cliente en su pantalla: el pedido mientras se arma y las gracias al pagar
  const idNegocio = negocio?.id
  useEffect(() => {
    if (idNegocio == null) return
    publicarPantalla(
      idNegocio,
      estadoDeCaja({
        carrito,
        descuento: montoDescuento(carrito.reduce((s, it) => s + it.cantidad * it.precioUnit, 0), descuento),
        cuenta: cuentaSel?.nombre,
        recibido: metodo === 'efectivo' ? Number(recibido) || undefined : undefined,
        pagada: ultima,
        pagadaRecibido: pagoUltima,
      }),
    )
  }, [idNegocio, carrito, descuento, cuentaSel?.nombre, metodo, recibido, ultima, pagoUltima])
  useEffect(() => () => void (idNegocio != null && publicarPantalla(idNegocio, { tipo: 'espera' })), [idNegocio])

  const activos = productos.filter((p) => p.activo)
  const categorias = ['Todas', ...new Set(activos.map((p) => p.categoria))]
  const visibles = categoria === 'Todas' ? activos : activos.filter((p) => p.categoria === categoria)

  const faltantes = useMemo(() => {
    const consumo = consumoDe(carrito, productos)
    return insumos
      .filter((i) => consumo.has(i.id) && consumo.get(i.id)! > i.stock)
      .map((i) => `${i.nombre} (hay ${cantidad(i.stock)} ${unidadCorta(i.unidad)}, se necesitan ${cantidad(consumo.get(i.id)!)})`)
  }, [carrito, productos, insumos])

  // Producto con sabores (pizza familiar) esperando que se elijan
  const [armando, setArmando] = useState<Producto | null>(null)
  // Grupo de sabores abierto ("Baguette clásica" → Cubana, Hawaiana…)
  const [grupo, setGrupo] = useState<Extract<Mosaico, { tipo: 'grupo' }> | null>(null)

  const agregar = (productoId: number, sabores?: SaborLinea[]) => {
    const p = productos.find((x) => x.id === productoId)!
    if (p.sabores && !sabores) return setArmando(p)
    setUltima(null)
    const nueva: PedidoItem = { productoId, nombre: p.nombre, cantidad: 1, precioUnit: p.precio, ...(sabores ? { sabores } : {}) }
    const clave = claveLinea(nueva)
    setCarrito((c) =>
      c.some((it) => claveLinea(it) === clave)
        ? c.map((it) => (claveLinea(it) === clave ? { ...it, cantidad: it.cantidad + 1 } : it))
        : [...c, nueva],
    )
  }

  const [notaAbierta, setNotaAbierta] = useState<string | null>(null)

  const cambiarCantidad = (clave: string, delta: number) =>
    setCarrito((c) =>
      c.map((it) => (claveLinea(it) === clave ? { ...it, cantidad: it.cantidad + delta } : it)).filter((it) => it.cantidad > 0),
    )

  const cambiarNota = (clave: string, nota: string) =>
    setCarrito((c) => c.map((it) => (claveLinea(it) === clave ? { ...it, nota: nota || undefined } : it)))

  const cliente = clientes.find((c) => c.id === clienteId)
  const tarjeta = cliente && tarjetaDe(cliente, pedidos, fidelidad)
  const qc = buscaCliente.trim().toLowerCase()
  const sugeridos = qc
    ? clientes
        .filter((c) => c.nombre.toLowerCase().includes(qc) || (/\d/.test(qc) && c.telefono.replace(/\D/g, '').includes(qc.replace(/\D/g, ''))))
        .slice(0, 5)
    : []
  const subtotal = carrito.reduce((s, it) => s + it.cantidad * it.precioUnit, 0)
  const rebaja = montoDescuento(subtotal, descuento)
  const malDescuento = errorDescuento(subtotal, descuento)
  const total = subtotal - rebaja
  const cambio = Number(recibido) - total
  // Sellos que suma esta venta: desde el mínimo; la primera que cuenta vale doble
  const alcanza = cuentaParaSello(total, fidelidad)
  const sellosGanados = tarjeta && alcanza ? (tarjeta.comprasConSello === 0 ? fidelidad.bonoPrimera : 1) : 0

  const limpiar = () => {
    setCarrito([])
    setRecibido('')
    setClienteId(null)
    setBuscaCliente('')
    setCuentaId(null)
    setNombreCuenta(null)
    setCancelando(false)
    setDescuento(null)
    setVuelta((v) => v + 1)
  }

  const elegirCuenta = (id: number) => {
    const k = cuentas.find((x) => x.id === id)
    if (!k) return
    setUltima(null)
    setErrorVenta('')
    setCuentaId(id)
    setNombreCuenta(null)
    setCancelando(false)
    setCarrito(lineasDeCuenta(k, productos))
  }

  // Guarda el carrito como cuenta abierta (nueva o la elegida) y deja libre la caja para el siguiente
  const dejarAbierta = async (paraCocina = false) => {
    let nombre = (cuentaSel?.nombre ?? nombreCuenta ?? '').trim()
    if (!nombre && paraCocina) {
      nombre = `Cocina ${new Date().toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })}`
    }
    if (!nombre) return setErrorVenta('Escribe la mesa o el nombre de la cuenta.')
    setCobrando(true)
    setErrorVenta('')
    const r = await guardarCuenta(cuentaId, nombre, carrito)
    setCobrando(false)
    if ('error' in r) return setErrorVenta(r.error)
    if (paraCocina && negocio) imprimirComanda({ negocio, nombre, items: carrito })
    setUltima(null)
    limpiar()
  }

  const cancelar = async () => {
    if (cuentaId == null) return
    setCobrando(true)
    const err = await cancelarCuenta(cuentaId)
    setCobrando(false)
    if (err) return setErrorVenta(err)
    limpiar()
  }

  const point = useCobroPoint()
  const cobrar = async () => {
    if (cobrando) return
    setCobrando(true)
    setErrorVenta('')
    // Con datáfono Point: primero se cobra en la terminal y, ya aprobado, se registra la venta (débito o crédito)
    let elMetodo = metodo
    let cobroPoint: number | undefined
    if (formaDe(metodo) === 'tarjeta' && (await point.usar())) {
      const p = await point.cobrar(total)
      if (!p.ok) return setCobrando(false)
      elMetodo = p.metodo
      cobroPoint = p.cobroId
    }
    // Cuenta abierta: primero se guardan los cambios del carrito y luego se cobra
    let r: Awaited<ReturnType<typeof registrarVenta>>
    if (cuentaId != null) {
      const g = await guardarCuenta(cuentaId, cuentaSel?.nombre ?? 'Cuenta', carrito)
      r = 'error' in g ? g : await cobrarCuenta(cuentaId, elMetodo, clienteId ?? undefined, pagoSel.cuenta, descuento ?? undefined)
    } else r = await registrarVenta(carrito, elMetodo, clienteId ?? undefined, pagoSel.cuenta, descuento ?? undefined)
    setCobrando(false)
    // Si falla (p. ej. sin internet) el carrito se queda para volver a intentar (y el pago aprobado no se vuelve a cobrar)
    if ('error' in r)
      return setErrorVenta(cobroPoint != null ? `El pago en el datáfono quedó aprobado, pero ${r.error} Toca Cobrar otra vez: no se volverá a cobrar.` : r.error)
    if (cobroPoint != null) point.vincular(cobroPoint, r.pedido.numero)
    setUltima(r.pedido)
    const pago = metodo === 'efectivo' ? Number(recibido) || undefined : undefined
    setPagoUltima(pago)
    // En el computador de la caja se puede dejar que imprima solo (Configuración → Impresora y recibo)
    if (negocio && reciboAutomatico()) imprimirRecibo(reciboDe(negocio, r.pedido, pago))
    limpiar()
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
          {agrupar(visibles).map((m) => {
            if (m.tipo === 'producto') {
              const p = m.producto
              return (
                <button key={p.id} className="tarjeta-producto" onClick={() => agregar(p.id)}>
                  <FotoProducto producto={p} />
                  <strong>{p.nombre}</strong>
                  <span className="precio">{dinero(p.precio)}</span>
                </button>
              )
            }
            const r = rangoPrecio(m.productos)
            return (
              <button key={`g:${m.nombre}`} className="tarjeta-producto" onClick={() => setGrupo(m)}>
                <FotoProducto producto={m.productos.find((x) => x.imagen) ?? m.productos[0]} />
                <strong>{m.nombre}</strong>
                <span className="precio">{r.igual ? dinero(r.min) : `desde ${dinero(r.min)}`}</span>
                <span className="muted pequeno">{m.productos.length} opciones</span>
              </button>
            )
          })}
        </div>
      </div>

      <aside className="panel carrito">
        {cuentas.length > 0 && (
          <div className="cuentas-abiertas">
            <span className="muted pequeno">Cuentas abiertas</span>
            <div className="chips">
              {cuentas.map((k) => {
                const total = lineasDeCuenta(k, productos).reduce((s, it) => s + it.cantidad * it.precioUnit, 0)
                const min = Math.max(0, Math.round((Date.now() - new Date(k.creadaEn).getTime()) / 60000))
                return (
                  <button
                    key={k.id}
                    className={`chip ${k.id === cuentaId ? 'activa' : ''}`}
                    onClick={() => (k.id === cuentaId ? limpiar() : elegirCuenta(k.id))}
                    title={`Abierta por ${k.creadaPor}`}
                  >
                    {k.nombre} · {dinero(total)} · {min < 60 ? `${min} min` : `${Math.floor(min / 60)} h`}
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <h2 className="subtitulo">{cuentaSel ? `Cuenta: ${cuentaSel.nombre}` : 'Venta actual'}</h2>
        {ultima && (
          <p className="aviso ok">
            Venta #{ultima.numero} registrada por {dinero(ultima.total)}. El inventario ya se descontó.
            {ultima.clienteId &&
              (cuentaParaSello(ultima.total, fidelidad) ? ' Se sumaron los sellos al cliente.' : ' No sumó sello (no llegó al mínimo).')}{' '}
            {negocio && (
              <button className="enlace" onClick={() => imprimirRecibo(reciboDe(negocio, ultima, pagoUltima))}>
                Imprimir recibo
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
        {grupo && (
          <ElegirDeGrupo
            nombre={grupo.nombre}
            productos={grupo.productos}
            cuantos={(id) => carrito.filter((it) => it.productoId === id).reduce((s, it) => s + it.cantidad, 0)}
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
        {carrito.map((it) => {
          const k = claveLinea(it)
          const editandoNota = notaAbierta === k || Boolean(it.nota)
          return (
            <div key={k} className="linea-carrito">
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
              <div className="contador">
                <button className="boton" onClick={() => cambiarCantidad(k, -1)}>
                  −
                </button>
                <span>{it.cantidad}</span>
                <button className="boton" onClick={() => cambiarCantidad(k, 1)}>
                  +
                </button>
              </div>
              <strong>{dinero(it.cantidad * it.precioUnit)}</strong>
            </div>
          )
        })}

        {carrito.length > 0 && (
          <>
            <ElegirDescuento key={vuelta} subtotal={subtotal} valor={descuento} onCambio={setDescuento} />
            <div className="total">
              <span>{rebaja > 0 ? 'Total con descuento' : 'Total'}</span>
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
            <button className="boton primario grande" onClick={() => void cobrar()} disabled={cobrando || malDescuento != null || pagoIncompleto(pagoSel, negocio?.cuentas ?? [])}>
              {cobrando ? (point.disponible && formaDe(metodo) === 'tarjeta' ? 'Cobrando en el datáfono…' : 'Registrando…') : `Cobrar ${dinero(total)}`}
            </button>
            {point.dialogo}
            {/* Venta en pausa: se guarda con un nombre y se cobra cuando paguen */}
            {cuentaSel ? (
              <div className="en-fila">
                <button className="boton primario" disabled={cobrando} onClick={() => void dejarAbierta(true)}>
                  Enviar a cocina
                </button>
                <button className="boton" disabled={cobrando} onClick={() => void dejarAbierta()}>
                  Guardar y dejar abierta
                </button>
                <button className="boton" disabled={cobrando} onClick={limpiar}>
                  Soltar
                </button>
                {cancelando ? (
                  <button className="boton peligro" disabled={cobrando} onClick={() => void cancelar()}>
                    Sí, cancelar la cuenta
                  </button>
                ) : (
                  <button className="boton peligro" disabled={cobrando} onClick={() => setCancelando(true)}>
                    Cancelar cuenta
                  </button>
                )}
              </div>
            ) : nombreCuenta == null ? (
              <div className="en-fila">
                <button className="boton" disabled={cobrando} onClick={() => setNombreCuenta('')}>
                  Enviar a cocina
                </button>
                <button className="boton" disabled={cobrando} onClick={() => setNombreCuenta('')}>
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
          </>
        )}
        {carrito.length === 0 && cuentaSel && (
          <p className="muted pequeno">La cuenta quedó sin productos: agrega alguno o cancélala.</p>
        )}
      </aside>
    </div>
  )
}

function Ventas() {
  const { pedidos } = useDatos()
  const [desde, setDesde] = useRecordado('desde', () => `${mesActual()}-01`)
  const [hasta, setHasta] = useRecordado('hasta', () => finDeMes(mesActual()))
  const [abierto, setAbierto] = useState<number | null>(null)

  const filtrados = pedidos.filter((p) => {
    const dia = diaLocal(p.fecha)
    return dia >= desde && dia <= hasta
  })
  const validos = filtrados.filter((p) => p.estado !== 'anulado')
  const total = validos.reduce((s, p) => s + p.total, 0)
  // Atajo: elegir un mes llena Desde y Hasta (meses con ventas, el más reciente primero)
  const meses = [...new Set([mesActual(), ...pedidos.map((p) => diaLocal(p.fecha).slice(0, 7))])].sort().reverse()
  const mesElegido = desde.slice(0, 7) === hasta.slice(0, 7) && desde.endsWith('-01') && hasta === finDeMes(desde.slice(0, 7)) ? desde.slice(0, 7) : ''
  const nombreMes = (m: string) => {
    const n = new Date(m + '-15T12:00:00Z').toLocaleDateString('es', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    return n[0].toUpperCase() + n.slice(1)
  }

  return (
    <>
      <div className="barra">
        <label className="en-linea">
          Mes{' '}
          <select
            className="campo"
            value={mesElegido}
            onChange={(e) => {
              if (!e.target.value) return
              setDesde(`${e.target.value}-01`)
              setHasta(finDeMes(e.target.value))
            }}
          >
            {!mesElegido && <option value="">Otras fechas</option>}
            {meses.map((m) => (
              <option key={m} value={m}>
                {nombreMes(m)}
              </option>
            ))}
          </select>
        </label>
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
        <td className="derecha">
          {dinero(p.total)}
          {p.descuento ? <div className="muted pequeno">con descuento</div> : null}
        </td>
      </tr>
      {abierto && (
        <tr>
          <td colSpan={6} className="detalle">
            {p.items.map((it, i) => (
              <div key={i} className="linea-detalle">
                <span>
                  {cantidad(it.cantidad)} × {it.nombre}
                  {it.sabores?.length ? <span className="muted"> ({textoSabores(it)})</span> : null}
                  {it.nota ? <span className="muted"> · Nota: {it.nota}</span> : null}
                </span>
                <span>{dinero(it.cantidad * it.precioUnit)}</span>
              </div>
            ))}
            {p.descuento ? (
              <div className="linea-detalle negativo">
                <span>Descuento{p.descuentoTipo === 'porcentaje' ? ` ${p.descuentoValor} %` : ''}</span>
                <span>−{dinero(p.descuento)}</span>
              </div>
            ) : null}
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
                  Imprimir recibo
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
