// Configuración del negocio: puntos de venta (sedes), cajeros y celulares vinculados como caja.
import { useEffect, useState, type FormEvent } from 'react'
import DatafonoPoint from '../componentes/DatafonoPoint'
import Suscripcion from '../componentes/Suscripcion'
import {
  BOT_TELEGRAM,
  type BotTelegramInfo,
  cajerosTelegram,
  chatsTelegram,
  configurarBotTelegram,
  desconectarTelegramCajero,
  type CajeroTelegram,
  codigoTelegram,
  desconectarTelegram,
  infoBotTelegram,
  type ChatTelegram,
  crearCodigoCaja,
  crearPunto,
  desvincularCaja,
  editarPunto,
  equipoNegocio,
  guardarCajero,
  invitarEncargado,
  quitarEncargado,
  type PersonaNegocio,
  guardarCuentas,
  guardarRecibo,
  guardarTelefono,
  renombrarCaja,
  useNegocio,
  usePuntos,
  intentosPin,
  seguridadCajeros,
  turnosCajeros,
  useNube,
  verPinCajero,
  type IntentoPin,
  type SeguridadCajero,
  type TurnoCajero,
} from '../data/store'
import type { Caja, Cajero, Pedido, Punto, Recibo } from '../data/tipos'
import { dinero } from '../formato'
import { linkWhatsApp, numeroWhatsApp } from '../pedidoInventario'
import { CUENTAS_SUGERIDAS } from '../pagos'
import { htmlRecibo, imprimirRecibo, ponerReciboAutomatico, RECIBO_INICIAL, reciboAutomatico, reciboDe, type DatosRecibo } from '../recibo'
import { ajusteCorte, escposRecibo, guardarAjusteCorte, type AjusteCorte } from '../escpos'
import {
  elegirImpresoraUsb,
  imprimirUsb,
  impresoraUsbGuardada,
  olvidarImpresoraUsb,
  usbDisponible,
  type ImpresoraGuardada,
} from '../impresoraUsb'

export default function Configuracion() {
  const puntos = usePuntos()
  const negocio = useNegocio()!
  const [nuevo, setNuevo] = useState(false)
  const [editando, setEditando] = useState<number | null>(null)

  // Ventas de cada punto (de siempre, sin anuladas) para ver de un vistazo
  const vendido = (id: number) =>
    negocio.datos.pedidos.filter((p) => p.puntoId === id && p.estado !== 'anulado').reduce((s, p) => s + p.total, 0)

  return (
    <>
      <Suscripcion />
      <div className="barra">
        <div>
          <h2 className="subtitulo">Puntos de venta</h2>
          <p className="muted pequeno">
            Cada punto tiene su propio inventario y sus ventas. Los productos y precios son los mismos en todos.
          </p>
        </div>
        <span className="espacio" />
        {!nuevo && (
          <button className="boton primario" onClick={() => setNuevo(true)}>
            + Agregar punto
          </button>
        )}
      </div>

      {nuevo && (
        <FormPunto
          onGuardar={(d) => crearPunto(d.nombre, d.direccion)}
          onListo={() => setNuevo(false)}
        />
      )}

      <div className="lista-puntos">
        {puntos.map((p) =>
          editando === p.id ? (
            <FormPunto
              key={p.id}
              inicial={p}
              onGuardar={(d) => editarPunto(p.id, d)}
              onListo={() => setEditando(null)}
            />
          ) : (
            <div key={p.id} className={`panel punto ${p.activo ? '' : 'inactivo'}`}>
              <div>
                <strong>{p.nombre}</strong>
                {!p.activo && <span className="etiqueta agotado">Inactivo</span>}
                <div className="muted pequeno">{p.direccion || 'Sin dirección'}</div>
              </div>
              <div className="muted pequeno">Vendido: {dinero(vendido(p.id))}</div>
              <div className="en-fila">
                <button className="boton" onClick={() => setEditando(p.id)}>
                  Editar
                </button>
                {/* El último punto activo no se puede apagar: siempre tiene que haber dónde vender */}
                {(!p.activo || puntos.filter((x) => x.activo).length > 1) && (
                  <button className="boton" onClick={() => void editarPunto(p.id, { activo: !p.activo })}>
                    {p.activo ? 'Desactivar' : 'Activar'}
                  </button>
                )}
              </div>
            </div>
          ),
        )}
      </div>
      <p className="muted pequeno">
        Un punto con ventas no se borra para no perder su historia: desactívalo y deja de salir para vender.
      </p>

      <EquipoNegocio />
      <Cajeros />
      <Cajas />
      <CuentasTransferencia />
      <Impresora />
      <DatafonoPoint />
      <Telegram />
      <WhatsAppPedidos />
    </>
  )
}

// ───────────── Equipo del negocio: dueños y encargados de un punto ─────────────

function EquipoNegocio() {
  const negocio = useNegocio()!
  const puntos = usePuntos()
  const [lista, setLista] = useState<PersonaNegocio[] | null>(null)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [correo, setCorreo] = useState('')
  const [punto, setPunto] = useState<number | ''>('')
  const [enviando, setEnviando] = useState(false)

  const cargar = async () => {
    const r = await equipoNegocio(negocio.id)
    if (typeof r === 'string') return setError(r)
    setLista(r)
  }
  useEffect(() => {
    void cargar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [negocio.id])

  const invitar = async (e: FormEvent) => {
    e.preventDefault()
    if (punto === '') return setError('Elige el punto de venta que va a manejar.')
    setEnviando(true)
    setError('')
    setAviso('')
    const r = await invitarEncargado(negocio.id, correo, punto)
    setEnviando(false)
    if ('error' in r) return setError(r.error)
    const nombre = puntos.find((p) => p.id === punto)?.nombre ?? 'su punto'
    setAviso(
      r.estado === 'agregado'
        ? `Listo: ${correo.trim()} ya puede entrar y solo verá ${nombre}.`
        : `Invitación guardada. Que ${correo.trim()} entre a VendiMax con ese correo (o cree su cuenta y confirme el correo) y toque "Aceptar": quedará solo en ${nombre}.`,
    )
    setCorreo('')
    void cargar()
  }

  const quitar = async (c: string) => {
    const err = await quitarEncargado(negocio.id, c)
    if (err) return setError(err)
    void cargar()
  }

  const nombrePunto = (id?: number) => puntos.find((p) => p.id === id)?.nombre ?? 'punto'

  return (
    <section className="seccion-config">
      <h2 className="subtitulo">Equipo del negocio</h2>
      <p className="muted pequeno">
        Un <strong>encargado</strong> entra con su propio correo y solo ve y maneja su punto: ventas, gastos, caja, inventario
        y reportes de ese local. No ve los otros puntos, no cambia productos ni precios y no entra a Configuración.
      </p>
      <div className="panel formulario">
        {lista == null && !error && <p className="muted">Cargando…</p>}
        {lista?.map((m) => (
          <div key={`${m.correo}:${m.pendiente}`} className="linea-detalle">
            <span>
              {m.correo}
              {m.soyYo && <span className="muted pequeno"> (tú)</span>}
              <br />
              <span className="muted pequeno">
                {m.rol === 'dueno' ? 'Dueño · todo el negocio' : `Encargado · solo ${nombrePunto(m.puntoId)}`}
                {m.pendiente && ' · falta que entre con ese correo y acepte'}
              </span>
            </span>
            {m.rol === 'encargado' && (
              <button className="boton" type="button" onClick={() => void quitar(m.correo)}>
                Quitar
              </button>
            )}
          </div>
        ))}
        <form className="formulario" onSubmit={(e) => void invitar(e)}>
          <label>
            Correo del encargado
            <input
              className="campo"
              type="email"
              required
              maxLength={120}
              placeholder="correo@gmail.com"
              value={correo}
              onChange={(e) => setCorreo(e.target.value)}
            />
          </label>
          <label>
            Punto que maneja
            <select className="campo" value={punto} onChange={(e) => setPunto(e.target.value ? Number(e.target.value) : '')}>
              <option value="">Elige…</option>
              {puntos
                .filter((p) => p.activo)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
            </select>
          </label>
          <div className="en-fila">
            <button className="boton primario" disabled={enviando || !correo.trim()}>
              {enviando ? 'Guardando…' : 'Agregar encargado'}
            </button>
          </div>
        </form>
        {error && <p className="aviso alerta">{error}</p>}
        {aviso && <p className="aviso">{aviso}</p>}
      </div>
    </section>
  )
}

// ───────────── Impresora y recibo ─────────────

// Venta de muestra para la vista previa y la prueba: la última del negocio o una inventada
function ventaDeMuestra(pedidos: Pedido[]): Pedido {
  const ultima = pedidos.find((p) => p.estado !== 'anulado')
  if (ultima) return ultima
  return {
    id: 0,
    numero: 'PRUEBA-1',
    fecha: new Date().toISOString(),
    estado: 'entregado',
    metodo: 'efectivo',
    items: [
      { productoId: null, nombre: 'Producto de ejemplo', cantidad: 2, precioUnit: 13000 },
      { productoId: null, nombre: 'Bebida', cantidad: 1, precioUnit: 3500 },
    ],
    total: 29500,
    codigo: 'ABC123',
  }
}

// Cuentas donde el negocio recibe transferencias. En la caja, "Transferencia" pregunta a cuál llegó la plata.
function CuentasTransferencia() {
  const negocio = useNegocio()!
  const [lista, setLista] = useState<string[]>(negocio.cuentas)
  const [otra, setOtra] = useState('')
  const [estado, setEstado] = useState<'' | 'guardando' | 'guardado'>('')
  const [error, setError] = useState('')
  const cambiar = (l: string[]) => (setLista(l), setEstado(''), setError(''))
  const tiene = (c: string) => lista.some((x) => x.toLowerCase() === c.trim().toLowerCase())
  const agregar = (c: string) => {
    const t = c.trim().slice(0, 40)
    if (!t || tiene(t)) return
    if (lista.length >= 12) return setError('Máximo 12 cuentas.')
    cambiar([...lista, t])
  }
  const mover = (i: number, d: -1 | 1) => {
    const l = [...lista]
    ;[l[i], l[i + d]] = [l[i + d], l[i]]
    cambiar(l)
  }
  const guardar = async () => {
    setEstado('guardando')
    const err = await guardarCuentas(lista)
    if (err) return setEstado(''), setError(err)
    setEstado('guardado')
  }
  const sinCambios = lista.join('|') === negocio.cuentas.join('|')
  const sugeridas = CUENTAS_SUGERIDAS[negocio.pais].filter((c) => !tiene(c))

  return (
    <section className="seccion-config">
      <h2 className="subtitulo">Cuentas para transferencias</h2>
      <p className="muted pequeno">
        Cuando en la caja tocan <strong>Transferencia</strong>, se escoge a cuál de estas cuentas llegó la plata. Así en el
        cierre y en Reportes ves cuánto entró a cada una. Las ventas viejas no cambian.
      </p>
      <div className="panel formulario">
        {lista.length === 0 && <p className="muted">Todavía no hay cuentas. Agrega al menos una.</p>}
        {lista.map((c, i) => (
          <div key={c} className="linea-detalle">
            <span>{c}</span>
            <span className="en-fila">
              <button className="boton" type="button" disabled={i === 0} onClick={() => mover(i, -1)} aria-label={`Subir ${c}`}>
                ↑
              </button>
              <button
                className="boton"
                type="button"
                disabled={i === lista.length - 1}
                onClick={() => mover(i, 1)}
                aria-label={`Bajar ${c}`}
              >
                ↓
              </button>
              <button className="boton" type="button" onClick={() => cambiar(lista.filter((x) => x !== c))}>
                Quitar
              </button>
            </span>
          </div>
        ))}
        {sugeridas.length > 0 && (
          <div className="elegir-pago">
            {sugeridas.map((c) => (
              <button key={c} className="boton" type="button" onClick={() => agregar(c)}>
                + {c}
              </button>
            ))}
          </div>
        )}
        <form
          className="en-fila"
          onSubmit={(e) => {
            e.preventDefault()
            agregar(otra)
            setOtra('')
          }}
        >
          <input
            className="campo"
            placeholder="Otra (ej. Bancolombia ahorros 1234)"
            maxLength={40}
            value={otra}
            onChange={(e) => setOtra(e.target.value)}
          />
          <button className="boton" disabled={!otra.trim() || tiene(otra)}>
            Agregar
          </button>
        </form>
        {error && <p className="aviso alerta">{error}</p>}
        <div className="en-fila">
          <button className="boton primario" type="button" disabled={sinCambios || estado === 'guardando'} onClick={() => void guardar()}>
            {estado === 'guardando' ? 'Guardando…' : 'Guardar cuentas'}
          </button>
          {estado === 'guardado' && sinCambios && <span className="ok-texto">Guardado ✓</span>}
        </div>
      </div>
    </section>
  )
}

function Impresora() {
  const negocio = useNegocio()!
  const [r, setR] = useState<Recibo>({ ...RECIBO_INICIAL, ...negocio.recibo })
  const [auto, setAuto] = useState(reciboAutomatico)
  const [estado, setEstado] = useState<'' | 'guardando' | 'guardado'>('')
  const [error, setError] = useState('')
  const poner = (c: Partial<Recibo>) => (setR((x) => ({ ...x, ...c })), setEstado(''), setError(''))
  const muestra = { ...reciboDe(negocio, ventaDeMuestra(negocio.datos.pedidos), 50000), recibo: r }

  const guardar = async (e: FormEvent) => {
    e.preventDefault()
    setEstado('guardando')
    const err = await guardarRecibo(r)
    if (err) return setEstado(''), setError(err)
    setEstado('guardado')
  }

  return (
    <section className="seccion-config">
      <h2 className="subtitulo">Impresora y recibo</h2>
      <p className="muted pequeno">
        El recibo sale por la ventana de imprimir del navegador, así funciona con cualquier impresora instalada en el
        computador. Con una impresora térmica, en esa ventana elige la impresora, márgenes “Ninguno” y quita “Encabezados y pies
        de página”. Es un comprobante de venta, no factura electrónica.
      </p>
      <div className="impresora">
        <form className="panel formulario" onSubmit={guardar}>
          <label>
            Ancho del papel
            <select className="campo" value={r.ancho} onChange={(e) => poner({ ancho: Number(e.target.value) as 58 | 80 })}>
              <option value={80}>80 mm (impresora de mostrador)</option>
              <option value={58}>58 mm (impresora pequeña)</option>
            </select>
          </label>
          <label>
            {negocio.pais === 'MX' ? 'RFC' : 'NIT o cédula'} <span className="muted pequeno">(opcional)</span>
            <input className="campo" value={r.nit} maxLength={30} onChange={(e) => poner({ nit: e.target.value })} />
          </label>
          <label>
            Dirección <span className="muted pequeno">(opcional; si el punto de venta tiene la suya, sale esa)</span>
            <input className="campo" value={r.direccion} maxLength={120} onChange={(e) => poner({ direccion: e.target.value })} />
          </label>
          <label>
            Teléfono <span className="muted pequeno">(opcional)</span>
            <input className="campo" value={r.telefono} maxLength={30} onChange={(e) => poner({ telefono: e.target.value })} />
          </label>
          <label>
            Mensaje al final
            <input className="campo" value={r.pie} maxLength={120} onChange={(e) => poner({ pie: e.target.value })} />
          </label>
          <label className="casilla-check">
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => (setAuto(e.target.checked), ponerReciboAutomatico(e.target.checked))}
            />
            Imprimir el recibo solo después de cada venta <span className="muted pequeno">(solo en este computador)</span>
          </label>
          <div className="en-fila">
            <button className="boton primario" disabled={estado === 'guardando'}>
              {estado === 'guardando' ? 'Guardando…' : 'Guardar'}
            </button>
            <button type="button" className="boton" onClick={() => imprimirRecibo({ ...muestra, prueba: true })}>
              Imprimir prueba
            </button>
            {estado === 'guardado' && <span className="ok-texto">✓ Guardado</span>}
          </div>
          {error && <p className="aviso alerta">{error}</p>}
        </form>
        <div className="vista-recibo">
          <span className="muted pequeno">Así se ve (con tu última venta)</span>
          <iframe title="Vista previa del recibo" srcDoc={htmlRecibo(muestra)} style={{ width: `${r.ancho === 58 ? 240 : 320}px` }} />
        </div>
      </div>
      <ImpresoraUsb muestra={muestra} />
    </section>
  )
}

// Impresora térmica conectada por USB a este equipo (Sunmi, computador): imprime directo, sin ventana
function ImpresoraUsb({ muestra }: { muestra: DatosRecibo }) {
  const [impresora, setImpresora] = useState<ImpresoraGuardada | null>(impresoraUsbGuardada)
  const [estado, setEstado] = useState<'' | 'trabajando' | 'ok'>('')
  const [corte, setCorte] = useState<AjusteCorte>(ajusteCorte)
  const cambiarCorte = (c: AjusteCorte) => { setCorte(c); guardarAjusteCorte(c) }
  const [error, setError] = useState('')

  const hacer = async (fn: () => Promise<unknown>) => {
    setEstado('trabajando')
    setError('')
    try {
      await fn()
      setEstado('ok')
    } catch (e) {
      setEstado('')
      setError((e as Error).message)
    }
  }
  const elegir = (todos: boolean) => hacer(async () => setImpresora(await elegirImpresoraUsb(todos)))
  const probar = () => hacer(() => imprimirUsb(escposRecibo({ ...muestra, prueba: true })))

  return (
    <div className="panel formulario">
      <h3>Impresora USB directa</h3>
      <p className="muted pequeno">
        Para una impresora térmica conectada por cable USB a este equipo (por ejemplo la Sunmi con la SAT Q23T). El ticket
        sale solo, sin la ventana de imprimir, y corta el papel al final. Funciona en Chrome y solo en este equipo.
      </p>
      {!usbDisponible() ? (
        <p className="aviso alerta">Este navegador no permite USB. Abre VendiMax en Chrome.</p>
      ) : impresora ? (
        <>
          <p>
            ✓ Usando <strong>{impresora.nombre}</strong>. Los recibos y comandas de este equipo salen por aquí.
          </p>
          <div className="en-fila">
            <button type="button" className="boton primario" disabled={estado === 'trabajando'} onClick={probar}>
              {estado === 'trabajando' ? 'Imprimiendo…' : 'Imprimir prueba por USB'}
            </button>
            <button type="button" className="boton" disabled={estado === 'trabajando'} onClick={() => elegir(false)}>
              Cambiar impresora
            </button>
            <button
              type="button"
              className="boton"
              onClick={() => (olvidarImpresoraUsb(), setImpresora(null), setEstado(''), setError(''))}
            >
              Dejar de usar USB
            </button>
            {estado === 'ok' && <span className="ok-texto">✓ Enviado</span>}
          </div>
          <div className="en-fila">
            <label>
              Corte del papel
              <select value={corte.tipo} onChange={(e) => cambiarCorte({ ...corte, tipo: e.target.value as AjusteCorte['tipo'] })}>
                <option value="parcial">Corte parcial (queda de una pestañita)</option>
                <option value="total">Corte completo</option>
                <option value="ninguno">No cortar (la impresora no tiene cuchilla)</option>
              </select>
            </label>
            {corte.tipo !== 'ninguno' && <label>
              Cuándo cortar
              <select value={corte.avance} onChange={(e) => cambiarCorte({ ...corte, avance: Number(e.target.value) })}>
                <option value={0}>Justo al terminar de imprimir</option>
                <option value={1}>Con 1 renglón de margen</option>
                <option value={3}>Con 3 renglones de margen</option>
                <option value={5}>Con 5 renglones de margen</option>
              </select>
            </label>}
          </div>
          <p className="muted pequeno">Se guarda en este equipo. Usa "Imprimir prueba por USB" para ver cómo queda.</p>
        </>
      ) : (
        <>
          <p className="muted pequeno">Conecta la impresora, préndela y elígela en la lista que abre Chrome.</p>
          <div className="en-fila">
            <button type="button" className="boton primario" disabled={estado === 'trabajando'} onClick={() => elegir(false)}>
              Conectar impresora USB
            </button>
            <button type="button" className="enlace" disabled={estado === 'trabajando'} onClick={() => elegir(true)}>
              No aparece: ver todos los dispositivos USB
            </button>
          </div>
        </>
      )}
      {error && <p className="aviso alerta">{error}</p>}
    </div>
  )
}

// ───────────── Pedidos por WhatsApp ─────────────

function WhatsAppPedidos() {
  const negocio = useNegocio()!
  const [tel, setTel] = useState(negocio.telefono ?? '')
  const [estado, setEstado] = useState<'' | 'guardando' | 'guardado'>('')
  const [error, setError] = useState('')
  const valido = tel.trim() === '' || numeroWhatsApp(tel) != null

  const guardar = async (e: FormEvent) => {
    e.preventDefault()
    if (!valido) return setError(`Escribe un celular de 10 dígitos (ej. ${negocio.pais === 'MX' ? '55 1234 5678' : '300 123 4567'}) o con indicativo de país.`)
    setEstado('guardando')
    const err = await guardarTelefono(tel)
    if (err) return setEstado(''), setError(err)
    setEstado('guardado')
  }

  return (
    <section className="seccion-config">
      <h2 className="subtitulo">Pedidos de inventario por WhatsApp</h2>
      <p className="muted pequeno">
        Cuando un insumo llega a su mínimo, en Inicio, en Inventario y en el celular de la caja sale el botón para mandar el
        pedido por WhatsApp a este número, ya escrito con lo que falta y cuánto pedir. Se abre WhatsApp y solo hay que darle
        enviar.
      </p>
      <form className="panel formulario en-fila" onSubmit={guardar}>
        <label>
          WhatsApp del dueño
          <input
            className="campo"
            type="tel"
            inputMode="tel"
            value={tel}
            maxLength={20}
            placeholder={negocio.pais === 'MX' ? '55 1234 5678' : '300 123 4567'}
            onChange={(e) => (setTel(e.target.value), setEstado(''), setError(''))}
          />
        </label>
        <button className="boton primario" disabled={estado === 'guardando'}>
          {estado === 'guardando' ? 'Guardando…' : 'Guardar'}
        </button>
        {numeroWhatsApp(tel) && (
          <a
            className="boton"
            href={linkWhatsApp('Prueba de VendiMax: así llegarán los pedidos de inventario.', tel)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Probar
          </a>
        )}
        {estado === 'guardado' && <span className="ok-texto">✓ Guardado</span>}
        {error && <p className="aviso alerta">{error}</p>}
      </form>
    </section>
  )
}

// ───────────── Avisos por Telegram ─────────────

function Telegram() {
  const { caja } = useNube()
  const [chats, setChats] = useState<ChatTelegram[] | null>(null)
  const [cajeros, setCajeros] = useState<CajeroTelegram[]>([])
  const [botInfo, setBotInfo] = useState<BotTelegramInfo>({ propio: false, username: null, nombre: null })
  const [tokenBot, setTokenBot] = useState('')
  const [guardandoBot, setGuardandoBot] = useState(false)
  const [mostrarConfigBot, setMostrarConfigBot] = useState(false)
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [avisoBot, setAvisoBot] = useState('')
  const cargar = () => {
    void chatsTelegram().then(setChats)
    void cajerosTelegram().then(setCajeros)
    void infoBotTelegram().then(setBotInfo)
  }
  useEffect(cargar, [])
  if (caja) return null

  const botActual = botInfo.username || BOT_TELEGRAM

  const conectar = async () => {
    setError('')
    const r = await codigoTelegram()
    if ('error' in r) return setError(r.error)
    setLink(r.link)
    window.open(r.link, '_blank', 'noopener')
  }
  const quitar = async (c: ChatTelegram) => {
    const e = await desconectarTelegram(c.chatId)
    if (e) setError(e)
    cargar()
  }

  const guardarBot = async (e: FormEvent) => {
    e.preventDefault()
    if (!tokenBot.trim()) return
    setError('')
    setAvisoBot('')
    setGuardandoBot(true)
    const r = await configurarBotTelegram(tokenBot.trim())
    setGuardandoBot(false)
    if ('error' in r) return setError(r.error)
    setBotInfo(r.bot)
    setTokenBot('')
    setMostrarConfigBot(false)
    setAvisoBot(`Listo: el bot @${r.bot.username} quedó exclusivo para este negocio.`)
  }

  const quitarBotPropio = async () => {
    setError('')
    setAvisoBot('')
    setGuardandoBot(true)
    const r = await configurarBotTelegram(null)
    setGuardandoBot(false)
    if ('error' in r) return setError(r.error)
    setBotInfo(r.bot)
    setAvisoBot('Se quitó el bot propio; ahora este negocio usa el bot compartido.')
  }

  return (
    <section className="seccion-config">
      <h2 className="subtitulo">Avisos y chatbot por Telegram</h2>
      <p className="muted pequeno">
        El bot <strong>@{botActual}</strong> te escribe cuando un cajero solicita inventario (con botones para aprobar, pedir al
        proveedor y confirmar que llegó), cuando se guarda un cierre de caja (con lo que sobró o faltó), cuando anulan una venta,
        cada mañana a las 7 con el resumen de ayer y a las 8 si algo está en su mínimo. Además te deja registrar ventas por audio
        o texto usando el menú real de este negocio.
      </p>
      <div className="panel formulario">
        <div className="linea-detalle">
          <span>
            Bot activo: <strong>@{botActual}</strong>{' '}
            <span className="muted pequeno">
              ({botInfo.propio ? `${botInfo.nombre ?? 'Bot propio del negocio'}` : 'bot compartido de VendiMax'})
            </span>
          </span>
          <div className="en-fila">
            <button className="enlace" type="button" onClick={() => setMostrarConfigBot((v) => !v)}>
              {botInfo.propio ? 'Cambiar token' : 'Usar bot propio'}
            </button>
            {botInfo.propio && (
              <button className="enlace" type="button" disabled={guardandoBot} onClick={() => void quitarBotPropio()}>
                Quitar bot propio
              </button>
            )}
          </div>
        </div>
        {mostrarConfigBot && (
          <form onSubmit={(e) => void guardarBot(e)} className="formulario">
            <p className="muted pequeno">
              Para que este negocio tenga su propio bot en Telegram: abre <strong>@BotFather</strong> en Telegram, escribe{' '}
              <code>/newbot</code>, ponle el nombre de tu negocio y pega aquí el token que te entrega. VendiMax lo conecta
              automáticamente.
            </p>
            <div className="en-fila">
              <input
                type="password"
                placeholder="Token de @BotFather (ej. 123456789:AAH...)"
                value={tokenBot}
                onChange={(e) => setTokenBot(e.target.value)}
                required
              />
              <button className="boton primario" type="submit" disabled={guardandoBot}>
                {guardandoBot ? 'Conectando…' : 'Activar bot propio'}
              </button>
            </div>
          </form>
        )}
        {avisoBot && <p className="muted pequeno">{avisoBot}</p>}
        {chats && chats.length > 0 && (
          <div className="lista-telegram">
            {chats.map((c) => (
              <div key={c.chatId} className="linea-detalle">
                <span>
                  {c.nombre}{' '}
                  <span className="muted pequeno">desde {new Date(c.creadoEn).toLocaleDateString('es-CO')}</span>
                </span>
                <button className="enlace" onClick={() => void quitar(c)}>
                  Desconectar
                </button>
              </div>
            ))}
          </div>
        )}
        {chats?.length === 0 && <p className="muted">Todavía no hay ningún Telegram conectado.</p>}
        <div className="en-fila">
          <button className="boton primario" onClick={() => void conectar()}>
            Conectar Telegram a @{botActual}
          </button>
          <button className="boton" onClick={cargar}>
            Ya lo conecté: actualizar
          </button>
        </div>
        {link && (
          <p className="muted pequeno">
            Se abrió Telegram: toca <strong>Iniciar</strong> en el chat del bot. ¿No se abrió?{' '}
            <a href={link} target="_blank" rel="noopener noreferrer">
              Ábrelo aquí
            </a>{' '}
            (sirve 15 minutos y una sola vez; también puedes abrirlo desde el celular del jefe).
          </p>
        )}
        {error && <p className="aviso alerta">{error}</p>}
      </div>
      <h3 className="subtitulo">Cajeros con Telegram (ventas por audio)</h3>
      <p className="muted pequeno">
        Si a un cajero se le olvida registrar una venta en la app, puede mandarle un audio o texto a <strong>@{botActual}</strong>{' '}
        diciendo los productos del menú de este negocio y el medio de pago; el bot le muestra lo que entendió y la venta queda a
        su nombre cuando confirma. Cada cajero se conecta desde la caja del celular: menú ≡ → “Conectar mi Telegram”.
      </p>
      <div className="panel">
        {cajeros.length === 0 && <p className="muted">Ningún cajero ha conectado su Telegram.</p>}
        {cajeros.map((c) => (
          <div key={c.chatId} className="linea-detalle">
            <span>
              {c.cajero} <span className="muted pequeno">· {c.punto}</span>
            </span>
            <button
              className="enlace"
              onClick={() => void desconectarTelegramCajero(c.chatId).then((e) => (e ? setError(e) : cargar()))}
            >
              Desconectar
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

// ───────────── Cajeros ─────────────

function Cajeros() {
  const negocio = useNegocio()!
  const { cajeros, pedidos, cajas, puntos } = negocio.datos
  const { admin } = useNube()
  const [nuevo, setNuevo] = useState(false)
  const [editando, setEditando] = useState<number | null>(null)
  const [historial, setHistorial] = useState<number | null>(null)
  // Solo el equipo de VendiMax: si el PIN se puede ver y los fallos (se vuelve a pedir si cambian los cajeros)
  const [seguridad, setSeguridad] = useState<SeguridadCajero[]>([])
  const firma = cajeros.map((c) => `${c.id}:${c.bloqueado ? 1 : 0}`).join(',')
  useEffect(() => {
    if (admin) void seguridadCajeros(negocio.id).then(setSeguridad)
  }, [admin, negocio.id, firma, editando])
  const nombrePunto = (id?: number) => puntos.find((p) => p.id === id)?.nombre
  const hoy = new Date().toDateString()
  const vendidoHoy = (id: number) =>
    pedidos
      .filter((p) => p.cajeroId === id && p.estado !== 'anulado' && new Date(p.fecha).toDateString() === hoy)
      .reduce((s, p) => s + p.total, 0)

  return (
    <section className="seccion-config">
      <div className="barra">
        <div>
          <h2 className="subtitulo">Cajeros (responsables de caja)</h2>
          <p className="muted pequeno">
            Cada empleado tiene un PIN de 4 números. Al abrir la caja en el computador se pide el PIN de quien queda
            responsable del turno, y en el celular de caja entra con ese mismo PIN. Las ventas, anulaciones y el cierre
            de su turno quedan a su nombre: si la caja no cuadra, se sabe con quién hablar. Puede ser de un punto o de
            todos.
          </p>
        </div>
        <span className="espacio" />
        {!nuevo && (
          <button className="boton primario" onClick={() => setNuevo(true)}>
            + Agregar cajero
          </button>
        )}
      </div>
      {nuevo && <FormCajero onListo={() => setNuevo(false)} />}
      <div className="lista-puntos">
        {cajeros.map((c) =>
          editando === c.id ? (
            <FormCajero key={c.id} inicial={c} onListo={() => setEditando(null)} />
          ) : (
            <div key={c.id} className={`panel punto ${c.activo ? '' : 'inactivo'}`}>
              <div>
                <strong>{c.nombre}</strong>
                {puntos.length > 1 && <span className="muted pequeno"> · {nombrePunto(c.puntoId) ?? 'Todos los puntos'}</span>}
                {!c.activo && <span className="etiqueta agotado">Inactivo</span>}
                {c.bloqueado && <span className="etiqueta agotado">Bloqueado</span>}
                {c.bloqueado ? (
                  <div className="pequeno texto-falta">Muchos PIN mal puestos: dale Editar y ponle un PIN nuevo</div>
                ) : admin ? (
                  <VerPin cajeroId={c.id} visible={seguridad.find((s) => s.cajeroId === c.id)?.pinVisible} />
                ) : (
                  <div className="muted pequeno">PIN: ••••</div>
                )}
                <EnTurno cajeroId={c.id} cajas={cajas} nombrePunto={nombrePunto} />
                {admin && (seguridad.find((s) => s.cajeroId === c.id)?.fallos7Dias ?? 0) > 0 && (
                  <div className="pequeno texto-falta">
                    {seguridad.find((s) => s.cajeroId === c.id)!.fallos7Dias} PIN mal puestos en los últimos 7 días
                  </div>
                )}
              </div>
              <div className="muted pequeno">Hoy: {dinero(vendidoHoy(c.id))}</div>
              <div className="en-fila">
                {admin && (
                  <button className="boton" onClick={() => setHistorial(historial === c.id ? null : c.id)}>
                    {historial === c.id ? 'Ocultar historial' : 'Historial'}
                  </button>
                )}
                <button className="boton" onClick={() => setEditando(c.id)}>
                  Editar
                </button>
                <button
                  className="boton"
                  onClick={() => void guardarCajero({ id: c.id, nombre: c.nombre, pin: null, activo: !c.activo, puntoId: c.puntoId })}
                >
                  {c.activo ? 'Desactivar' : 'Activar'}
                </button>
              </div>
              {admin && historial === c.id && <HistorialCajero cajero={c} />}
            </div>
          ),
        )}
        {cajeros.length === 0 && !nuevo && <p className="muted">Todavía no hay cajeros.</p>}
      </div>
    </section>
  )
}

// Celular donde el cajero tiene el turno abierto ahora (lo ve el dueño y el equipo)
function EnTurno({
  cajeroId,
  cajas,
  nombrePunto,
}: {
  cajeroId: number
  cajas: Caja[]
  nombrePunto: (id?: number) => string | undefined
}) {
  const enUso = cajas.filter((k) => k.cajeroId === cajeroId)
  if (enUso.length === 0) return <div className="muted pequeno">Sin turno abierto</div>
  return (
    <>
      {enUso.map((k) => (
        <div key={k.id} className="pequeno ok-texto">
          ● En turno en {k.nombre}
          {nombrePunto(k.puntoId) ? ` (${nombrePunto(k.puntoId)})` : ''}
          {k.turnoDesde && ` desde ${new Date(k.turnoDesde).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })}`}
        </div>
      ))}
    </>
  )
}

// Equipo de VendiMax: muestra el PIN 15 segundos (cada vista queda registrada en la base de datos)
function VerPin({ cajeroId, visible }: { cajeroId: number; visible?: boolean }) {
  const [pin, setPin] = useState<string | null>(null)
  const [aviso, setAviso] = useState('')
  useEffect(() => {
    if (!pin) return
    const t = setTimeout(() => setPin(null), 15000)
    return () => clearTimeout(t)
  }, [pin])
  if (visible === false)
    return <div className="muted pequeno">PIN: •••• · guardado antes de poder verse: ponlo otra vez con Editar</div>
  const ver = async () => {
    const r = await verPinCajero(cajeroId)
    if ('error' in r) return setAviso(r.error)
    if (r.pin == null) return setAviso('Este PIN se guardó antes de poder verse: ponlo otra vez con Editar.')
    setPin(r.pin)
  }
  return (
    <div className="muted pequeno en-fila ver-pin">
      PIN: {pin ? <strong className="pin-visible">{pin}</strong> : '••••'}
      <button className="enlace pequeno" onClick={() => (pin ? setPin(null) : void ver())}>
        {pin ? 'Ocultar' : 'Ver PIN'}
      </button>
      {aviso && <span className="texto-falta">{aviso}</span>}
    </div>
  )
}

// Equipo de VendiMax: turnos de los últimos 30 días (con lo que vendió en cada uno) e intentos de PIN fallidos
function HistorialCajero({ cajero }: { cajero: Cajero }) {
  const negocio = useNegocio()!
  const { pedidos, puntos } = negocio.datos
  const [datos, setDatos] = useState<{ turnos: TurnoCajero[]; intentos: IntentoPin[] } | null>(null)
  useEffect(() => {
    const desde = new Date(Date.now() - 30 * 86_400_000)
    void Promise.all([turnosCajeros(negocio.id, desde), intentosPin(negocio.id, desde)]).then(([t, i]) =>
      setDatos({ turnos: t.filter((x) => x.cajeroId === cajero.id), intentos: i.filter((x) => x.cajeroId === cajero.id) }),
    )
  }, [negocio.id, cajero.id])
  if (!datos) return <p className="muted pequeno historial-cajero">Cargando historial…</p>
  const cuando = (iso: string) => new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })
  const vendido = (t: TurnoCajero) => {
    const ini = new Date(t.inicio).getTime()
    const fin = t.fin ? new Date(t.fin).getTime() : Date.now()
    return pedidos
      .filter((p) => p.cajeroId === cajero.id && p.puntoId === t.puntoId && p.estado !== 'anulado')
      .filter((p) => {
        const f = new Date(p.fecha).getTime()
        return f >= ini && f <= fin
      })
      .reduce((s, p) => s + p.total, 0)
  }
  return (
    <div className="historial-cajero">
      <h3 className="pequeno">Turnos de los últimos 30 días</h3>
      {datos.turnos.length === 0 && <p className="muted pequeno">Sin turnos registrados todavía (se guardan desde hoy).</p>}
      {datos.turnos.map((t) => (
        <div key={t.id} className="linea-detalle pequeno">
          <span>
            {cuando(t.inicio)} → {t.fin ? cuando(t.fin) : <strong className="ok-texto">abierto</strong>}
            <div className="muted">
              {t.caja}
              {puntos.find((p) => p.id === t.puntoId) ? ` · ${puntos.find((p) => p.id === t.puntoId)!.nombre}` : ''}
            </div>
          </span>
          <strong>{dinero(vendido(t))}</strong>
        </div>
      ))}
      <h3 className="pequeno">PIN mal puestos (30 días)</h3>
      {datos.intentos.length === 0 && <p className="muted pequeno">Ninguno.</p>}
      {datos.intentos.map((i, k) => (
        <div key={k} className="linea-detalle pequeno">
          <span>{cuando(i.en)}</span>
          <span className="muted">{i.caja}</span>
        </div>
      ))}
    </div>
  )
}

function FormCajero({ inicial, onListo }: { inicial?: Cajero; onListo: () => void }) {
  const puntos = useNegocio()!.datos.puntos.filter((p) => p.activo || p.id === inicial?.puntoId)
  const [puntoId, setPuntoId] = useState<number | undefined>(inicial?.puntoId)
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const pinOk = /^\d{4}$/.test(pin) || (!!inicial && pin === '')

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setGuardando(true)
    const r = await guardarCajero({ id: inicial?.id, nombre, pin: pin || null, activo: inicial?.activo ?? true, puntoId })
    setGuardando(false)
    if (r) return setError(r)
    onListo()
  }

  return (
    <form className="panel formulario en-fila" onSubmit={enviar}>
      <label>
        Nombre
        <input
          className="campo"
          value={nombre}
          onChange={(e) => (setNombre(e.target.value), setError(''))}
          placeholder="Ej. Juan"
          required
          maxLength={40}
          autoFocus
        />
      </label>
      <label>
        {inicial ? 'PIN nuevo' : 'PIN'} <span className="muted pequeno">{inicial ? '(vacío = no cambiarlo)' : '(4 números)'}</span>
        <input
          className="campo"
          value={pin}
          onChange={(e) => (setPin(e.target.value.replace(/\D/g, '').slice(0, 4)), setError(''))}
          inputMode="numeric"
          autoComplete="off"
          placeholder="••••"
          required={!inicial}
        />
      </label>
      {puntos.length > 1 && (
        <label>
          Punto
          <select
            className="campo"
            value={puntoId ?? ''}
            onChange={(e) => setPuntoId(e.target.value === '' ? undefined : Number(e.target.value))}
          >
            <option value="">Todos los puntos</option>
            {puntos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
        </label>
      )}
      <button className="boton primario" disabled={guardando || !nombre.trim() || !pinOk}>
        {guardando ? 'Guardando…' : 'Guardar'}
      </button>
      <button type="button" className="boton" onClick={onListo}>
        Cancelar
      </button>
      <p className="muted pequeno ancho">Entrégale el PIN en persona. No lo uses en otro lado (ni el de la tarjeta del banco).</p>
      {error && <p className="aviso alerta">{error}</p>}
    </form>
  )
}

// ───────────── Celulares vinculados como caja ─────────────

function Cajas() {
  const negocio = useNegocio()!
  const { cajas, cajeros, puntos } = negocio.datos
  const activos = puntos.filter((p) => p.activo)
  const [punto, setPunto] = useState<number>(activos[0]?.id ?? 0)
  const [nombre, setNombre] = useState('')
  const [codigo, setCodigo] = useState<{ codigo: string; vence: number; punto: string; antes: number } | null>(null)
  const [error, setError] = useState('')
  const [pidiendo, setPidiendo] = useState(false)
  const [quitando, setQuitando] = useState<number | null>(null)
  const [, setTic] = useState(0)

  // Cuenta regresiva del código
  useEffect(() => {
    if (!codigo) return
    const t = setInterval(() => setTic((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [codigo])
  const quedan = codigo ? Math.max(0, Math.round((codigo.vence - Date.now()) / 1000)) : 0
  // Si el celular ya se vinculó, el tiempo real trae la caja nueva y el código deja de mostrarse
  const vinculado = codigo != null && cajas.length > codigo.antes

  const pedir = async () => {
    setPidiendo(true)
    setError('')
    const p = puntos.find((x) => x.id === punto)
    const r = await crearCodigoCaja(punto, nombre.trim() || `Caja ${p?.nombre ?? ''}`.trim())
    setPidiendo(false)
    if ('error' in r) return setError(r.error)
    setCodigo({ codigo: r.codigo, vence: Date.now() + 15 * 60 * 1000, punto: p?.nombre ?? '', antes: cajas.length })
    setNombre('')
  }

  return (
    <section className="seccion-config">
      <h2 className="subtitulo">Celulares de caja</h2>
      <p className="muted pequeno">
        Deja un celular o tablet del local como caja de un punto. Ese aparato solo ve y vende en ese punto, y cada cajero
        entra con su PIN. No necesita tu correo ni tu contraseña.
      </p>

      {vinculado && <p className="aviso ok">✓ Celular vinculado. Ya puede entrar un cajero con su PIN.</p>}
      {codigo && quedan > 0 && !vinculado ? (
        <div className="panel codigo-vincular">
          <p>
            En el celular de <strong>{codigo.punto}</strong>: abre VendiMax, toca <strong>“Usar este celular como caja”</strong> y
            escribe este código:
          </p>
          <strong className="codigo-grande">
            {codigo.codigo.slice(0, 4)}-{codigo.codigo.slice(4)}
          </strong>
          <p className="muted pequeno">
            Sirve una sola vez y vence en {Math.floor(quedan / 60)}:{String(quedan % 60).padStart(2, '0')}.
          </p>
          <button className="boton" onClick={() => setCodigo(null)}>
            Listo
          </button>
        </div>
      ) : (
        <div className="panel formulario en-fila">
          {activos.length > 1 && (
            <label>
              Punto
              <select className="campo" value={punto} onChange={(e) => setPunto(Number(e.target.value))}>
                {activos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Nombre del aparato <span className="muted pequeno">(opcional)</span>
            <input
              className="campo"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Ej. Celular del mostrador"
              maxLength={40}
            />
          </label>
          <button className="boton primario" disabled={pidiendo || !punto} onClick={() => void pedir()}>
            {pidiendo ? 'Generando…' : 'Vincular un celular'}
          </button>
          {error && <p className="aviso alerta">{error}</p>}
        </div>
      )}

      <div className="lista-puntos">
        {cajas.map((c) => {
          const enTurno = cajeros.find((x) => x.id === c.cajeroId)
          return (
            <div key={c.id} className="panel punto">
              <div>
                <input
                  className="campo nombre-caja"
                  defaultValue={c.nombre}
                  aria-label="Nombre del aparato"
                  maxLength={40}
                  onBlur={(e) => {
                    const v = e.target.value.trim()
                    if (v && v !== c.nombre) renombrarCaja(c.id, v)
                  }}
                />
                <div className="muted pequeno">
                  {puntos.find((p) => p.id === c.puntoId)?.nombre} ·{' '}
                  {enTurno ? `En turno: ${enTurno.nombre}` : 'Sin cajero (pantalla de PIN)'}
                </div>
              </div>
              {quitando === c.id ? (
                <span className="en-fila">
                  <span className="pequeno">¿Desvincular? Ese aparato deja de vender.</span>
                  <button className="boton" onClick={() => setQuitando(null)}>
                    No
                  </button>
                  <button className="boton peligro" onClick={() => (desvincularCaja(c.id), setQuitando(null))}>
                    Sí, desvincular
                  </button>
                </span>
              ) : (
                <button className="boton" onClick={() => setQuitando(c.id)}>
                  Desvincular
                </button>
              )}
            </div>
          )
        })}
        {cajas.length === 0 && <p className="muted">No hay celulares vinculados.</p>}
      </div>
    </section>
  )
}

function FormPunto({
  inicial,
  onGuardar,
  onListo,
}: {
  inicial?: Punto
  onGuardar: (d: { nombre: string; direccion: string }) => Promise<string | null>
  onListo: () => void
}) {
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [direccion, setDireccion] = useState(inicial?.direccion ?? '')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setGuardando(true)
    const r = await onGuardar({ nombre, direccion })
    setGuardando(false)
    if (r) return setError(r)
    onListo()
  }

  return (
    <form className="panel formulario en-fila" onSubmit={enviar}>
      <label>
        Nombre
        <input
          className="campo"
          value={nombre}
          onChange={(e) => (setNombre(e.target.value), setError(''))}
          placeholder="Ej. Restrepo"
          required
          maxLength={60}
          autoFocus
        />
      </label>
      <label>
        Dirección <span className="muted pequeno">(opcional)</span>
        <input className="campo" value={direccion} onChange={(e) => setDireccion(e.target.value)} />
      </label>
      <button className="boton primario" disabled={guardando || !nombre.trim()}>
        {guardando ? 'Guardando…' : 'Guardar'}
      </button>
      <button type="button" className="boton" onClick={onListo}>
        Cancelar
      </button>
      {error && <p className="aviso alerta">{error}</p>}
    </form>
  )
}
