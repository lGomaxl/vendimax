// Clientes del negocio: QR de registro arriba, lista con su tarjeta de sellos abajo.
import QRCode from 'qrcode'
import { useEffect, useState, type FormEvent } from 'react'
import TarjetaSellos from '../componentes/TarjetaSellos'
import {
  canjearPremio,
  clavesClientes,
  eliminarCliente,
  enlaceRegistro,
  guardarFidelidad,
  marcarAutorizacion,
  ponerClaveCliente,
  registrarCliente,
  tarjetaDe,
  useDatos,
  useNegocio,
  useNube,
} from '../data/store'
import { dinero, fecha } from '../formato'

export default function Clientes() {
  const negocio = useNegocio()!
  const { clientes, pedidos, fidelidad } = useDatos()
  const { rol } = useNube()
  const enlace = enlaceRegistro(negocio)
  const [qr, setQr] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [agregando, setAgregando] = useState(false)
  const [editandoPremio, setEditandoPremio] = useState(false)
  const [copiado, setCopiado] = useState(false)
  const [claves, setClaves] = useState<Map<number, boolean>>(new Map())
  const [vez, setVez] = useState(0)

  useEffect(() => {
    let vivo = true
    void clavesClientes(negocio.id).then((m) => vivo && setClaves(m))
    return () => {
      vivo = false
    }
  }, [negocio.id, clientes.length, vez])

  useEffect(() => {
    QRCode.toDataURL(enlace, { width: 600, margin: 2, errorCorrectionLevel: 'M' }).then(setQr)
  }, [enlace])

  const q = busqueda.trim().toLowerCase()
  const filas = clientes
    .map((c) => ({ c, t: tarjetaDe(c, pedidos, fidelidad) }))
    .filter(({ c }) => !q || c.nombre.toLowerCase().includes(q) || c.telefono.replace(/\D/g, '').includes(q.replace(/\D/g, '') || '§'))
    .sort((a, b) => Number(b.t.completa) - Number(a.t.completa) || b.c.creadoEn.localeCompare(a.c.creadoEn))
  const listos = filas.filter((f) => f.t.completa).length

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(enlace)
      setCopiado(true)
      setTimeout(() => setCopiado(false), 1500)
    } catch {
      // sin permiso de portapapeles: el enlace igual se ve en pantalla
    }
  }

  return (
    <>
      {rol === 'soporte' && clientes.length === 0 && (
        <p className="aviso">Con el rol de Soporte no se ven los datos de los clientes (nombre y celular) de este negocio.</p>
      )}
      <div className="panel qr-principal">
        {qr ? <img src={qr} alt="Código QR para registrarse" className="qr" /> : <div className="qr" />}
        <div className="qr-texto">
          <h2 className="subtitulo">Código QR de registro</h2>
          <p className="muted">
            Imprímelo y ponlo en la caja o en las mesas. Quien lo escanee se registra con su nombre y celular y
            recibe su tarjeta de {fidelidad.meta} sellos. La primera compra marca {fidelidad.bonoPrimera}
            {fidelidad.minimo > 0 && <> y solo cuentan compras desde {dinero(fidelidad.minimo)}</>}.
          </p>
          <p className="enlace-negocio pequeno">{enlace}</p>
          {editandoPremio ? (
            <EditarPremio onListo={() => setEditandoPremio(false)} />
          ) : (
            <p>
              Premio: <strong>{fidelidad.premio}</strong>{' '}
              <button className="enlace" onClick={() => setEditandoPremio(true)}>
                Cambiar
              </button>
            </p>
          )}
          <div className="acciones">
            <a className="boton primario" href={qr} download={`QR-${negocio.nombre}.png`}>
              Descargar QR
            </a>
            <a className="boton" href={enlace} target="_blank" rel="noreferrer">
              Abrir el formulario
            </a>
            <button className="boton" onClick={copiar}>
              {copiado ? '¡Copiado!' : 'Copiar enlace'}
            </button>
          </div>
        </div>
      </div>

      <div className="barra">
        <input
          className="campo"
          placeholder="Buscar por nombre o celular"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
        />
        <span className="espacio" />
        <span>
          <strong>{clientes.length}</strong> clientes
          {listos > 0 && (
            <>
              {' '}
              · <strong>{listos}</strong> con premio listo
            </>
          )}
        </span>
        <button className="boton primario" onClick={() => setAgregando(!agregando)}>
          + Agregar a mano
        </button>
      </div>

      {agregando && <AgregarCliente onListo={() => setAgregando(false)} />}

      <div className="panel tabla-envoltura">
        <table className="tabla">
          <thead>
            <tr>
              <th>Cliente</th>
              <th>Tarjeta</th>
              <th>Compras</th>
              <th>Última compra</th>
              <th className="derecha">Total gastado</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filas.map(({ c, t }) => (
              <tr key={c.id}>
                <td>
                  <strong>{c.nombre}</strong>
                  <div className="muted pequeno">
                    {c.telefono} · {c.origen === 'qr' ? 'por QR' : 'a mano'}
                    {c.canjes > 0 && ` · ${c.canjes} premio(s) canjeado(s)`}
                  </div>
                  {!c.autorizaEn && <Autorizacion id={c.id} nombre={c.nombre} />}
                  <ClaveCliente
                    id={c.id}
                    estado={!claves.has(c.id) ? 'sin' : claves.get(c.id) ? 'bloqueada' : 'ok'}
                    onListo={() => setVez((v) => v + 1)}
                  />
                </td>
                <td>
                  <TarjetaSellos sellos={t.sellos} meta={fidelidad.meta} pequena />
                  <div className="pequeno muted">
                    {t.sellos}/{fidelidad.meta}
                  </div>
                </td>
                <td>{t.compras}</td>
                <td className="muted">{t.ultimaCompra ? fecha(t.ultimaCompra) : '—'}</td>
                <td className="derecha">{dinero(t.totalGastado)}</td>
                <td className="derecha">
                  {t.completa ? (
                    <button className="boton primario" onClick={() => canjearPremio(c.id)}>
                      Entregar premio
                    </button>
                  ) : (
                    <button
                      className="enlace muted"
                      onClick={() => {
                        if (confirm(`¿Eliminar a ${c.nombre}? Sus ventas se conservan.`)) eliminarCliente(c.id)
                      }}
                    >
                      Eliminar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filas.length === 0 && (
          <p className="muted vacio">
            {clientes.length === 0
              ? 'Aún no hay clientes. Escanea el QR o usa "Abrir el formulario" para probar.'
              : 'Nadie coincide con la búsqueda.'}
          </p>
        )}
      </div>
    </>
  )
}

// Ley 1581: sin autorización guardada (clientes de antes de la casilla). Se le pide de palabra y se marca aquí.
function Autorizacion({ id, nombre }: { id: number; nombre: string }) {
  const negocio = useNegocio()!
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const marcar = async () => {
    if (enviando || !confirm(`¿${nombre} autorizó el tratamiento de sus datos según la política del negocio?`)) return
    setEnviando(true)
    const err = await marcarAutorizacion(id)
    setEnviando(false)
    if (err) setError(err)
  }
  return (
    <div className="pequeno">
      <span className="etiqueta alerta">Sin autorización de datos</span>{' '}
      <button className="enlace" onClick={marcar} disabled={enviando}>
        Ya autorizó
      </button>{' '}
      <a className="enlace muted" href={`/${negocio.slug}/privacidad`} target="_blank" rel="noopener">
        Ver política
      </a>
      {error && <div className="aviso alerta">{error}</div>}
    </div>
  )
}

// La clave de 4 números la dice el cliente en la caja; poner una nueva también desbloquea la tarjeta
function ClaveCliente({ id, estado, onListo }: { id: number; estado: 'sin' | 'ok' | 'bloqueada'; onListo: () => void }) {
  const [abierto, setAbierto] = useState(false)
  const [clave, setClave] = useState('')
  const [error, setError] = useState('')
  const guardar = async (e: FormEvent) => {
    e.preventDefault()
    const err = await ponerClaveCliente(id, clave)
    if (err) return setError(err)
    setAbierto(false)
    setClave('')
    setError('')
    onListo()
  }
  if (!abierto)
    return (
      <div className="pequeno">
        {estado === 'sin' && <span className="muted">Sin clave · </span>}
        {estado === 'bloqueada' && <><span className="etiqueta alerta">Tarjeta bloqueada</span> </>}
        <button className="enlace" onClick={() => setAbierto(true)}>
          {estado === 'sin' ? 'Poner clave' : estado === 'bloqueada' ? 'Poner clave nueva' : 'Cambiar clave'}
        </button>
      </div>
    )
  return (
    <form className="pequeno" onSubmit={guardar}>
      <input
        className="campo"
        type="password"
        inputMode="numeric"
        maxLength={4}
        placeholder="4 números"
        value={clave}
        onChange={(e) => setClave(e.target.value.replace(/\D/g, '').slice(0, 4))}
        autoFocus
        style={{ width: '7em' }}
      />{' '}
      <button className="boton primario" disabled={clave.length !== 4}>
        Guardar
      </button>{' '}
      <button type="button" className="enlace muted" onClick={() => (setAbierto(false), setError(''))}>
        Cancelar
      </button>
      {error && <div className="aviso alerta">{error}</div>}
    </form>
  )
}

function AgregarCliente({ onListo }: { onListo: () => void }) {
  const negocio = useNegocio()!
  const [nombre, setNombre] = useState('')
  const [telefono, setTelefono] = useState('')
  const [aviso, setAviso] = useState('')
  const [autoriza, setAutoriza] = useState(false)
  const [enviando, setEnviando] = useState(false)

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    if (enviando) return
    if (!autoriza) return setAviso('Pídele al cliente que autorice el tratamiento de sus datos y marca la casilla.')
    setEnviando(true)
    const r = await registrarCliente(negocio.id, { nombre, telefono, origen: 'manual', autoriza })
    setEnviando(false)
    if ('error' in r) return setAviso(r.error)
    if (!r.nuevo) return setAviso(`Ese celular ya es de ${r.cliente.nombre}.`)
    onListo()
  }

  return (
    <form className="panel formulario en-fila" onSubmit={enviar}>
      <label>
        Nombre
        <input className="campo" value={nombre} onChange={(e) => setNombre(e.target.value)} required minLength={2} />
      </label>
      <label>
        Celular
        <input className="campo" type="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} required minLength={7} />
      </label>
      <label className="autoriza-caja">
        <input type="checkbox" checked={autoriza} onChange={(e) => (setAutoriza(e.target.checked), setAviso(''))} />
        <span>
          El cliente autorizó el tratamiento de sus datos (
          <a href={`/${negocio.slug}/privacidad`} target="_blank" rel="noopener">
            política
          </a>
          )
        </span>
      </label>
      <button className="boton primario" disabled={enviando}>
        {enviando ? 'Guardando…' : 'Guardar'}
      </button>
      <button type="button" className="boton" onClick={onListo}>
        Cancelar
      </button>
      {aviso && <p className="aviso alerta">{aviso}</p>}
    </form>
  )
}

function EditarPremio({ onListo }: { onListo: () => void }) {
  const { fidelidad } = useDatos()
  const [premio, setPremio] = useState(fidelidad.premio)
  return (
    <form
      className="en-fila"
      onSubmit={(e) => {
        e.preventDefault()
        if (premio.trim()) guardarFidelidad({ ...fidelidad, premio: premio.trim() })
        onListo()
      }}
    >
      <input className="campo" value={premio} onChange={(e) => setPremio(e.target.value)} maxLength={120} autoFocus />
      <button className="boton primario">Guardar</button>
    </form>
  )
}
