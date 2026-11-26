// Panel de afuera: los clientes de VendiMax (negocios). No confundir con el módulo Clientes de cada negocio.
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { colorDelLogo } from '../color'
import { estiloMarca, LogoNegocio } from '../componentes/MarcaNegocio'
import {
  abrirNegocio,
  crearNegocio,
  darRol,
  duenosDe,
  invitarDueno,
  avisarError,
  editarNegocio,
  eliminarNegocio,
  enlaceNegocio,
  hacerSlug,
  NOMBRE_ROL,
  quitarRol,
  rolesEquipo,
  slugValido,
  subirNegocios,
  useNegocios,
  useNube,
  type DatosNegocio,
  type MiembroEquipo,
} from '../data/store'
import { baronaInicial, leerLocal, marcarSubido } from '../data/local'
import { NOMBRE_ESTADO_NEGOCIO, NOMBRE_PAIS, ZONAS_MX, type EstadoNegocio, type Negocio, type Pais } from '../data/tipos'

const CUENTAS_INICIALES_CO = ['Llave Bre-B', 'Nequi', 'DaviPlata']
import { diaLocal, dinero, fecha } from '../formato'
import { achicarImagen } from '../imagen'
import { adminSuscripcion, leerSuscripcion, vigencia } from '../suscripcion'

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
const nombreMes = (x: string) => `${MESES[Number(x.slice(5)) - 1]} ${x.slice(0, 4)}`

// Logo y color del negocio viven en componentes/MarcaNegocio.tsx (los usa también la página del QR)
export { estiloMarca, LogoNegocio }

const vacio: DatosNegocio = {
  nombre: '',
  tipo: '',
  dueno: '',
  telefono: '',
  correo: '',
  ciudad: '',
  prefijo: '',
  slug: '',
  estado: 'activo',
  pais: 'CO',
  zona: 'America/Bogota',
  cuentas: [],
}

type Edicion = { id?: number; datos: DatosNegocio }

export default function Plataforma() {
  const negocios = useNegocios()
  const { admin, rol } = useNube()
  const [editando, setEditando] = useState<Edicion | null>(null)
  const correos = useCorreosDuenos(admin ? negocios.map((n) => n.id) : [])

  const todas = negocios.flatMap((n) => n.datos.pedidos.filter((p) => p.estado !== 'anulado'))
  const meses = [...new Set(todas.map((p) => diaLocal(p.fecha).slice(0, 7)))].sort().reverse()
  const [mes, setMes] = useState(meses[0] ?? diaLocal(new Date().toISOString()).slice(0, 7))
  // Solo el dueño de VendiMax ve la pestaña Equipo (roles), separada de la lista de restaurantes
  const [pestana, setPestana] = useState<'restaurantes' | 'equipo'>('restaurantes')

  if (editando) {
    return (
      <FormularioNegocio
        inicial={editando}
        prefijosUsados={negocios.filter((n) => n.id !== editando.id).map((n) => n.prefijo)}
        slugsUsados={negocios.filter((n) => n.id !== editando.id).map((n) => n.slug)}
        onCancelar={() => setEditando(null)}
        puedeEliminar={admin}
        onEliminado={() => setEditando(null)}
        onGuardar={async (d, invitar) => {
          if (editando.id) editarNegocio(editando.id, d)
          else {
            const id = await crearNegocio(d)
            if (id == null) return
            if (invitar && d.correo) {
              const r = await invitarDueno(id, d.correo)
              if (r.error) avisarError( `El negocio se creó, pero la invitación no salió: ${r.error}. Mándala desde Editar.`)
            }
          }
          setEditando(null)
        }}
      />
    )
  }

  const pestanas = rol === 'plataforma' && (
    <div className="chips pestanas-admin">
      <button className={`chip ${pestana === 'restaurantes' ? 'activa' : ''}`} onClick={() => setPestana('restaurantes')}>
        Restaurantes
      </button>
      <button className={`chip ${pestana === 'equipo' ? 'activa' : ''}`} onClick={() => setPestana('equipo')}>
        Equipo
      </button>
    </div>
  )
  if (pestanas && pestana === 'equipo')
    return (
      <>
        {pestanas}
        <EquipoVendiMax />
      </>
    )

  const resumen = (n: Negocio) => {
    const validas = n.datos.pedidos.filter((p) => p.estado !== 'anulado')
    const delMes = validas.filter((p) => diaLocal(p.fecha).startsWith(mes))
    const ultima = validas.reduce<string | null>((u, p) => (!u || p.fecha > u ? p.fecha : u), null)
    return { ventas: delMes.length, total: delMes.reduce((s, p) => s + p.total, 0), ultima }
  }
  // Pesos colombianos y mexicanos no se suman: un total por país
  const totalPais = (pais: Pais) => negocios.filter((n) => n.pais === pais).reduce((s, n) => s + resumen(n).total, 0)
  const paises = [...new Set(negocios.map((n) => n.pais))]
  const todosLosCorreos = [...new Set(Object.values(correos).flat())]

  return (
    <>
      {pestanas}
      <div className="barra">
        <p className="muted">
          {negocios.length} {negocios.length === 1 ? 'negocio' : 'negocios'} · ventas de {nombreMes(mes)}:{' '}
          {paises.map((p, i) => (
            <span key={p}>
              {i > 0 && ' · '}
              <strong>{dinero(totalPais(p), p)}</strong>
              {paises.length > 1 && ` (${NOMBRE_PAIS[p]})`}
            </span>
          ))}
          {paises.length === 0 && <strong>{dinero(0)}</strong>}
        </p>
        <span className="espacio" />
        <select className="campo" value={mes} onChange={(e) => setMes(e.target.value)}>
          {(meses.length ? meses : [mes]).map((x) => (
            <option key={x} value={x}>
              {nombreMes(x)}
            </option>
          ))}
        </select>
        {admin && (
          <button className="boton primario" onClick={() => setEditando({ datos: vacio })}>
            + Agregar cliente
          </button>
        )}
      </div>

      {rol === 'soporte' && (
        <p className="aviso">
          Entraste con rol de <strong>Soporte</strong>: puedes ver y ayudar a editar los negocios, pero no crearlos, borrarlos
          ni cambiar su estado, y no ves los datos de sus clientes.
        </p>
      )}
      {admin && todosLosCorreos.length > 0 && <EscribirATodos correos={todosLosCorreos} />}
      {admin && <SubirDatos hayNegocios={negocios.length > 0} />}
      {!admin && negocios.length === 0 && (
        <p className="aviso alerta">Tu cuenta todavía no tiene negocios asignados. Pídele acceso al administrador de VendiMax.</p>
      )}

      <div className="rejilla-negocios">
        {negocios.map((n) => {
          const r = resumen(n)
          return (
            <div key={n.id} className="tarjeta-negocio" style={{ '--negocio': n.color ?? '#2346E8' } as CSSProperties}>
              <div className="cabeza">
                <LogoNegocio negocio={n} />
                <span className={`etiqueta ${n.estado === 'activo' ? 'ok' : n.estado === 'prueba' ? 'alerta' : 'agotado'}`}>
                  {NOMBRE_ESTADO_NEGOCIO[n.estado]}
                </span>
              </div>
              <div>
                <strong>{n.nombre}</strong>
                <div className="muted pequeno">
                  {[n.tipo, n.ciudad, n.pais === 'MX' ? '🇲🇽 México' : ''].filter(Boolean).join(' · ') || 'Sin datos de contacto'}
                </div>
                {(n.dueno || n.telefono) && (
                  <div className="muted pequeno">{[n.dueno, n.telefono].filter(Boolean).join(' · ')}</div>
                )}
                {admin && <CorreosDueno nombre={n.nombre} correos={correos[n.id]} />}
              </div>
              <div className="cifras">
                <div>
                  <div className="muted pequeno">Ventas {nombreMes(mes)}</div>
                  <div className="valor">{dinero(r.total, n.pais)}</div>
                </div>
                <div>
                  <div className="muted pequeno">Pedidos</div>
                  <div className="valor">{r.ventas}</div>
                </div>
              </div>
              <div className="muted pequeno">
                {r.ultima ? `Última venta: ${fecha(r.ultima)}` : 'Todavía no tiene ventas'} ·{' '}
                {n.datos.productos.length} productos
              </div>
              <a className="enlace-negocio pequeno" href={`/${n.slug}`} onClick={(e) => (e.preventDefault(), abrirNegocio(n.id))}>
                {enlaceNegocio(n).replace(/^https?:\/\//, '')}
              </a>
              <div className="acciones">
                <button className="boton" onClick={() => setEditando({ id: n.id, datos: datosDe(n) })}>
                  Editar
                </button>
                <span className="espacio" />
                <button className="boton primario" onClick={() => abrirNegocio(n.id)}>
                  Entrar
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

// ───────────── Correos de los dueños (solo administradores; los entrega la base de datos con duenos_de) ─────────────

// Correo nuevo en Gmail (si usa Gmail en el navegador) o en el programa de correo del equipo (mailto)
const enGmail = (para: string[], asunto: string, oculto = false) =>
  `https://mail.google.com/mail/?view=cm&fs=1&${oculto ? 'bcc' : 'to'}=${encodeURIComponent(para.join(','))}&su=${encodeURIComponent(asunto)}`
const enCorreo = (para: string[], asunto: string, oculto = false) =>
  oculto
    ? `mailto:?bcc=${para.map(encodeURIComponent).join(',')}&subject=${encodeURIComponent(asunto)}`
    : `mailto:${para.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(asunto)}`

function useCorreosDuenos(ids: number[]): Record<number, string[]> {
  const [correos, setCorreos] = useState<Record<number, string[]>>({})
  const clave = ids.join(',')
  useEffect(() => {
    if (!clave) return
    let vivo = true
    void Promise.all(clave.split(',').map(async (id) => [Number(id), await duenosDe(Number(id))] as const)).then(
      (filas) => vivo && setCorreos(Object.fromEntries(filas)),
    )
    return () => {
      vivo = false
    }
  }, [clave])
  return correos
}

function BotonCopiar({ texto }: { texto: string }) {
  const [listo, setListo] = useState(false)
  return (
    <button
      className="enlace pequeno"
      onClick={() =>
        void navigator.clipboard.writeText(texto).then(
          () => (setListo(true), setTimeout(() => setListo(false), 1500)),
          () => undefined,
        )
      }
    >
      {listo ? '✓ Copiado' : 'Copiar'}
    </button>
  )
}

function CorreosDueno({ nombre, correos }: { nombre: string; correos?: string[] }) {
  if (!correos) return <div className="muted pequeno">Cargando correo…</div>
  if (correos.length === 0) return <div className="muted pequeno">Sin cuenta de dueño</div>
  const asunto = `VendiMax · ${nombre}`
  return (
    <div className="correos-dueno pequeno">
      {correos.map((c) => (
        <div key={c} className="en-fila">
          <span title="Correo con el que entra el dueño">{c}</span>
          <BotonCopiar texto={c} />
        </div>
      ))}
      <div className="en-fila">
        <a className="enlace" href={enGmail(correos, asunto)} target="_blank" rel="noopener noreferrer">
          Escribir en Gmail
        </a>
        <a className="enlace muted" href={enCorreo(correos, asunto)}>
          Otro programa
        </a>
      </div>
    </div>
  )
}

// Un solo correo a todos los dueños, con los destinatarios ocultos (CCO) para que no vean los correos de los demás
function EscribirATodos({ correos }: { correos: string[] }) {
  const asunto = 'Novedades de VendiMax'
  return (
    <div className="panel escribir-todos en-fila">
      <span>
        <strong>Escribir a todos los dueños</strong>{' '}
        <span className="muted pequeno">
          ({correos.length} {correos.length === 1 ? 'correo' : 'correos'}, van ocultos para que no se vean entre ellos)
        </span>
      </span>
      <span className="espacio" />
      <a className="boton primario" href={enGmail(correos, asunto, true)} target="_blank" rel="noopener noreferrer">
        En Gmail
      </a>
      <a className="boton" href={enCorreo(correos, asunto, true)}>
        Otro programa
      </a>
      <BotonCopiar texto={correos.join(', ')} />
    </div>
  )
}

// ───────────── Equipo de VendiMax (solo lo ve y lo maneja el dueño de la plataforma) ─────────────

function EquipoVendiMax() {
  const [abierto, setAbierto] = useState(true)
  const [lista, setLista] = useState<MiembroEquipo[] | null>(null)
  const [correo, setCorreo] = useState('')
  const [rolNuevo, setRolNuevo] = useState<'completo' | 'soporte'>('soporte')
  const [quitando, setQuitando] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const cargar = async () => {
    const r = await rolesEquipo()
    if (typeof r === 'string') setError(r)
    else setLista(r)
  }
  useEffect(() => {
    if (abierto && lista === null) void cargar()
  }, [abierto, lista])

  const dar = async (e: FormEvent) => {
    e.preventDefault()
    setOcupado(true)
    const err = await darRol(correo, rolNuevo)
    setOcupado(false)
    if (err) return setError(err)
    setCorreo('')
    setError('')
    void cargar()
  }
  const quitar = async (c: string) => {
    setOcupado(true)
    const err = await quitarRol(c)
    setOcupado(false)
    setQuitando(null)
    if (err) return setError(err)
    void cargar()
  }

  return (
    <div className="panel equipo">
      <button className="enlace" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>
        {abierto ? '▾' : '▸'} Equipo de VendiMax (roles)
      </button>
      {abierto && (
        <>
          <p className="muted pequeno">
            <strong>Administrador completo</strong>: crea, edita, suspende y borra negocios. <strong>Soporte</strong>: ve
            todos los negocios y ayuda a editarlos, pero no los borra ni los suspende y no ve los datos de los clientes. Solo
            tú puedes dar o quitar roles. La persona debe tener cuenta en VendiMax con ese correo; el cambio se le aplica al
            recargar la página.
          </p>
          <form className="formulario en-fila" onSubmit={dar}>
            <label>
              Correo
              <input
                className="campo"
                type="email"
                value={correo}
                onChange={(e) => (setCorreo(e.target.value), setError(''))}
                placeholder="correo@ejemplo.com"
                required
              />
            </label>
            <label>
              Rol
              <select className="campo" value={rolNuevo} onChange={(e) => setRolNuevo(e.target.value as 'completo' | 'soporte')}>
                <option value="soporte">{NOMBRE_ROL.soporte}</option>
                <option value="completo">{NOMBRE_ROL.completo}</option>
              </select>
            </label>
            <button className="boton primario" disabled={ocupado || !correo.trim()}>
              Dar rol
            </button>
          </form>
          {error && <p className="aviso alerta">{error}</p>}
          {lista === null && !error && <p className="muted">Cargando…</p>}
          {lista?.map((m) => (
            <div key={m.correo} className="linea-detalle">
              <span>
                {m.correo} {m.soyYo && <span className="muted pequeno">(tú)</span>}
                <div className="muted pequeno">
                  {NOMBRE_ROL[m.rol]} · desde {new Date(m.asignadoEn).toLocaleDateString('es-CO')}
                </div>
              </span>
              {m.rol !== 'plataforma' &&
                (quitando === m.correo ? (
                  <span className="en-fila">
                    <button className="enlace" onClick={() => setQuitando(null)}>
                      No
                    </button>
                    <button className="enlace peligro-texto" disabled={ocupado} onClick={() => void quitar(m.correo)}>
                      Sí, quitar
                    </button>
                  </span>
                ) : (
                  <button className="enlace muted" onClick={() => setQuitando(m.correo)}>
                    Quitar rol
                  </button>
                ))}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

function datosDe(n: Negocio): DatosNegocio {
  const { nombre, tipo, dueno, telefono, correo, ciudad, logo, color, prefijo, slug, estado, pais, zona, cuentas } = n
  return { nombre, tipo, dueno, telefono, correo, ciudad, logo, color, prefijo, slug, estado, pais, zona, cuentas }
}

// Pasa a la nube los negocios que estaban guardados en este navegador (o Barona de ejemplo si la nube está vacía).
function SubirDatos({ hayNegocios }: { hayNegocios: boolean }) {
  const [locales] = useState(leerLocal)
  const [estado, setEstado] = useState<'listo' | 'subiendo' | 'oculto'>('listo')
  const [resultado, setResultado] = useState('')
  const lista = locales ?? (hayNegocios ? null : [baronaInicial()])
  if (!lista || estado === 'oculto') return resultado ? <p className="aviso ok">{resultado}</p> : null

  const ventas = lista.reduce((s, n) => s + n.datos.pedidos.length, 0)
  const subir = async () => {
    setEstado('subiendo')
    const r = await subirNegocios(lista)
    if (r.error) {
      setEstado('listo')
      return setResultado(`No se pudo subir todo (${r.error}). Lo que sí subió quedó guardado; inténtalo otra vez.`)
    }
    if (locales) marcarSubido()
    setEstado('oculto')
    setResultado(
      `Listo: ${r.subidos} ${r.subidos === 1 ? 'negocio subido' : 'negocios subidos'} a la nube.` +
        (r.repetidos.length ? ` Ya estaban: ${r.repetidos.join(', ')}.` : ''),
    )
  }

  return (
    <div className="aviso alerta">
      <p>
        {locales ? (
          <>
            Este navegador tiene datos guardados de antes de la nube: <strong>{lista.map((n) => n.nombre).join(', ')}</strong> (
            {ventas} ventas). Súbelos para verlos desde cualquier celular. Hazlo desde el navegador donde están los datos
            más completos.
          </>
        ) : (
          <>
            La nube está vacía. ¿Cargo <strong>Barona Pizza</strong> con su menú y las {ventas} ventas importadas de
            Tiendana?
          </>
        )}
      </p>
      {resultado && <p>{resultado}</p>}
      <p className="en-fila">
        <button className="boton primario" onClick={() => void subir()} disabled={estado === 'subiendo'}>
          {estado === 'subiendo' ? 'Subiendo…' : locales ? 'Subir a la nube' : 'Cargar Barona'}
        </button>
        {locales && (
          <button className="boton" onClick={() => (marcarSubido(), setEstado('oculto'))} disabled={estado === 'subiendo'}>
            No, descartar este aviso
          </button>
        )}
      </p>
    </div>
  )
}


// Prefijo de los pedidos (#ZFN-285): letras del nombre, en mayúscula.
const sugerirPrefijo = (nombre: string) =>
  nombre
    .normalize('NFD')
    .replace(/[^A-Za-z\s]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((p, _, todas) => (todas.length === 1 ? p.slice(0, 3) : p[0]))
    .join('')
    .slice(0, 4)
    .toUpperCase()

function FormularioNegocio({
  inicial,
  prefijosUsados,
  slugsUsados,
  onGuardar,
  onCancelar,
  puedeEliminar,
  onEliminado,
}: {
  inicial: Edicion
  prefijosUsados: string[]
  slugsUsados: string[]
  onGuardar: (d: DatosNegocio, invitar?: boolean) => void
  onCancelar: () => void
  puedeEliminar: boolean
  onEliminado: () => void
}) {
  const [d, setD] = useState<DatosNegocio>(inicial.datos)
  const [errorLogo, setErrorLogo] = useState('')
  const [invitar, setInvitar] = useState(true)
  const prefijo = d.prefijo || sugerirPrefijo(d.nombre)
  const repetido = prefijosUsados.includes(prefijo)
  const slug = d.slug || hacerSlug(d.nombre)
  const slugOk = slugValido(slug, slugsUsados)
  const valido = d.nombre.trim() && prefijo && !repetido && slugOk

  const campo = (clave: keyof DatosNegocio, etiqueta: string, tipo = 'text') => (
    <label>
      {etiqueta}
      <input
        className="campo"
        type={tipo}
        value={(d[clave] as string | undefined) ?? ''}
        onChange={(e) => setD({ ...d, [clave]: e.target.value })}
      />
    </label>
  )

  return (
    <div className="panel formulario" style={estiloMarca(d.color)}>
      <h2 className="subtitulo">{inicial.id ? 'Editar cliente' : 'Nuevo cliente de VendiMax'}</h2>
      {!inicial.id && (
        <p className="muted pequeno">
          Se crea el negocio con su propio inventario, productos, ventas y caja, vacíos. Entra después para cargar su
          menú.
        </p>
      )}

      <div className="editor-foto">
        <LogoNegocio negocio={d} />
        <div className="acciones">
          <label className="boton">
            {d.logo ? 'Cambiar logo' : 'Subir logo'}
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const archivo = e.target.files?.[0]
                e.target.value = ''
                if (!archivo) return
                try {
                  const logo = await achicarImagen(archivo, 360)
                  // Con logo nuevo se propone su color; el usuario lo puede cambiar abajo
                  setD({ ...d, logo, color: (await colorDelLogo(logo)) ?? d.color })
                  setErrorLogo('')
                } catch {
                  setErrorLogo('No se pudo leer esa imagen. Prueba con una foto JPG o PNG.')
                }
              }}
            />
          </label>
          {d.logo && (
            <button className="boton" onClick={() => setD({ ...d, logo: undefined })}>
              Quitar logo
            </button>
          )}
        </div>
        {errorLogo && <p className="negativo pequeno">{errorLogo}</p>}
      </div>

      <label>
        Color de marca
        <span className="campo-color">
          <input type="color" value={d.color ?? '#16a34a'} onChange={(e) => setD({ ...d, color: e.target.value })} />
          <button className="boton primario" type="button" tabIndex={-1}>
            Así lo ven sus clientes
          </button>
          {d.logo && (
            <button
              className="boton"
              type="button"
              onClick={async () => setD({ ...d, color: (await colorDelLogo(d.logo!)) ?? d.color })}
            >
              Sacar del logo
            </button>
          )}
          {d.color && (
            <button className="boton" type="button" onClick={() => setD({ ...d, color: undefined })}>
              Usar verde VendiMax
            </button>
          )}
        </span>
      </label>
      {campo('nombre', 'Nombre del negocio')}
      {campo('tipo', 'Tipo de negocio (restaurante, tienda, panadería…)')}
      {campo('dueno', 'Nombre del dueño o encargado')}
      {campo('telefono', 'Teléfono', 'tel')}
      {campo('correo', 'Correo', 'email')}
      {!inicial.id && puedeEliminar && (
        <label className="en-fila">
          <input type="checkbox" checked={invitar} onChange={(e) => setInvitar(e.target.checked)} />
          Mandarle al dueño un correo de invitación a este correo al crear el negocio
        </label>
      )}
      {campo('ciudad', 'Ciudad')}
      <label>
        País
        <select
          className="campo"
          value={d.pais}
          onChange={(e) => {
            const pais = e.target.value as Pais
            // Un negocio nuevo arranca con las cuentas típicas de su país; uno que ya existe conserva las suyas
            setD({
              ...d,
              pais,
              zona: pais === 'MX' ? 'America/Mexico_City' : 'America/Bogota',
              ...(inicial.id ? {} : { cuentas: pais === 'CO' ? CUENTAS_INICIALES_CO : [] }),
            })
          }}
        >
          {(Object.keys(NOMBRE_PAIS) as Pais[]).map((p) => (
            <option key={p} value={p}>
              {NOMBRE_PAIS[p]}
            </option>
          ))}
        </select>
        <span className="pequeno muted">Decide la moneda, el WhatsApp y los términos y aviso de privacidad que ven sus clientes.</span>
      </label>
      {d.pais === 'MX' && (
        <label>
          Zona horaria
          <select className="campo" value={d.zona} onChange={(e) => setD({ ...d, zona: e.target.value })}>
            {ZONAS_MX.map((z) => (
              <option key={z.zona} value={z.zona}>
                {z.nombre}
              </option>
            ))}
          </select>
          <span className="pequeno muted">El día de la caja y los avisos del bot (7 y 8 a. m.) van a esta hora.</span>
        </label>
      )}
      <label>
        Prefijo de los pedidos
        <input
          className="campo corto"
          value={prefijo}
          maxLength={5}
          onChange={(e) => setD({ ...d, prefijo: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })}
        />
        <span className={`pequeno ${repetido ? 'negativo' : 'muted'}`}>
          {repetido ? 'Ese prefijo ya lo usa otro cliente.' : `Las ventas saldrán como #${prefijo || 'XXX'}-1, -2…`}
        </span>
      </label>
      <label>
        Link propio
        <div className="con-prefijo">
          <span className="muted">{location.host}/</span>
          <input
            className="campo"
            value={slug}
            maxLength={40}
            onChange={(e) => setD({ ...d, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })}
          />
        </div>
        <span className={`pequeno ${slugOk ? 'muted' : 'negativo'}`}>
          {slugOk
            ? `Panel: /${slug} · QR de clientes: /${slug}/registro`
            : 'Ese link ya está en uso o no es válido (solo letras, números y guiones).'}
        </span>
      </label>
      <label>
        Estado
        <select
          className="campo"
          value={d.estado}
          disabled={!puedeEliminar}
          title={puedeEliminar ? undefined : 'Solo un administrador puede cambiar el estado'}
          onChange={(e) => setD({ ...d, estado: e.target.value as EstadoNegocio })}
        >
          {Object.entries(NOMBRE_ESTADO_NEGOCIO).map(([valor, nombre]) => (
            <option key={valor} value={valor}>
              {nombre}
            </option>
          ))}
        </select>
      </label>

      <div className="acciones">
        <span className="espacio" />
        <button className="boton" onClick={onCancelar}>
          Cancelar
        </button>
        <button
          className="boton primario"
          disabled={!valido}
          onClick={() => onGuardar({ ...d, nombre: d.nombre.trim(), prefijo, slug }, invitar && puedeEliminar)}
        >
          {inicial.id ? 'Guardar' : 'Crear cliente'}
        </button>
      </div>

      {inicial.id && puedeEliminar && <InvitarDueno id={inicial.id} correoInicial={d.correo ?? ''} />}

      {inicial.id && puedeEliminar && <SuscripcionAdmin id={inicial.id} />}

      {inicial.id && puedeEliminar && (
        <EliminarNegocio id={inicial.id} nombre={inicial.datos.nombre} onEliminado={onEliminado} />
      )}
    </div>
  )
}

// Invitación por correo al dueño (solo equipo plataforma/completo). Con cuenta nueva le llega un correo para
// crear su contraseña; si ya tenía cuenta, queda como dueño de una vez.
function InvitarDueno({ id, correoInicial }: { id: number; correoInicial: string }) {
  const [correo, setCorreo] = useState(correoInicial)
  const [estado, setEstado] = useState<'' | 'enviando'>('')
  const [mensajeOk, setMensajeOk] = useState('')
  const [error, setError] = useState('')
  const valido = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo.trim())
  const enviar = async () => {
    setEstado('enviando'), setError(''), setMensajeOk('')
    const r = await invitarDueno(id, correo.trim())
    setEstado('')
    if (r.error) return setError(r.error)
    setMensajeOk(
      r.resultado === 'agregado' ? 'Ese correo ya tenía cuenta: ya es dueño de este negocio y entra con su contraseña de siempre.'
        : r.resultado === 'ya-era-miembro' ? 'Ese correo ya tenía acceso a este negocio.'
        : `Invitación enviada a ${correo.trim()}. Al abrir el correo crea su contraseña y entra a su negocio.`,
    )
  }
  return (
    <section className="panel">
      <h3>Invitar al dueño por correo</h3>
      <p className="muted pequeno">
        Le llega un correo de VendiMax con un enlace para crear su contraseña y entrar directo a este negocio.
      </p>
      <div className="en-fila">
        <input className="campo" type="email" value={correo} placeholder="correo@deldueno.com" autoComplete="off"
          onChange={(e) => (setCorreo(e.target.value), setError(''), setMensajeOk(''))} />
        <button type="button" className="boton primario" disabled={!valido || estado === 'enviando'} onClick={() => void enviar()}>
          {estado === 'enviando' ? 'Enviando…' : 'Mandar invitación'}
        </button>
      </div>
      {mensajeOk && <p className="aviso ok">{mensajeOk}</p>}
      {error && <p className="aviso alerta">{error}</p>}
    </section>
  )
}

// Suscripción del negocio (solo equipo): cortesía, volver a cobrar o registrar un pago hecho por fuera (+1 mes)
function SuscripcionAdmin({ id }: { id: number }) {
  const [s, setS] = useState<Awaited<ReturnType<typeof leerSuscripcion>>>(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const cargar = () => leerSuscripcion(id).then(setS)
  useEffect(() => {
    leerSuscripcion(id).then(setS)
  }, [id])
  const hacer = async (accion: 'cortesia' | 'cobrar' | 'pago_manual') => {
    setOcupado(true)
    const e = await adminSuscripcion(id, accion, accion === 'pago_manual' ? 'Pago registrado desde /admin' : undefined)
    setOcupado(false)
    setError(e ?? '')
    cargar()
  }
  if (!s) return null
  const v = vigencia(s)
  const fechaCorta = (d: Date | null) => (d ? d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
  return (
    <div className="panel">
      <h3 className="subtitulo pequeno">Suscripción</h3>
      <p className="muted">
        {s.plan === 'cortesia'
          ? 'Cortesía: no paga.'
          : `${s.plan === 'prueba' ? 'Prueba' : s.plan === 'cancelada' ? 'Cancelada' : 'Activa'} · ${v.vencida ? 'venció' : 'vale hasta'} el ${fechaCorta(v.hasta)}${v.bloqueada ? ' · BLOQUEADA' : ''}${s.automatica ? ' · pago automático' : ''}`}
      </p>
      <div className="acciones-fila">
        {s.plan === 'cortesia' ? (
          <button className="boton" disabled={ocupado} onClick={() => hacer('cobrar')}>
            Empezar a cobrar
          </button>
        ) : (
          <button className="boton" disabled={ocupado} onClick={() => hacer('cortesia')}>
            Dejar de cortesía
          </button>
        )}
        {s.plan !== 'cortesia' && (
          <button className="boton" disabled={ocupado} onClick={() => hacer('pago_manual')}>
            Registrar pago por fuera (+1 mes)
          </button>
        )}
      </div>
      {error && <p className="aviso alerta">{error}</p>}
    </div>
  )
}

// Zona de peligro: borra el negocio y todo lo suyo. Pide escribir el nombre para no borrar el que no es.
function EliminarNegocio({ id, nombre, onEliminado }: { id: number; nombre: string; onEliminado: () => void }) {
  const [abierto, setAbierto] = useState(false)
  const [texto, setTexto] = useState('')
  const [duenos, setDuenos] = useState<string[] | null>(null)
  const [borrarCuentas, setBorrarCuentas] = useState(true)
  const [error, setError] = useState('')
  const [borrando, setBorrando] = useState(false)

  useEffect(() => {
    if (abierto && duenos === null) void duenosDe(id).then(setDuenos)
  }, [abierto, duenos, id])

  const borrar = async () => {
    setBorrando(true)
    const r = await eliminarNegocio(id, texto, borrarCuentas && !!duenos?.length)
    setBorrando(false)
    if (r) return setError(r)
    onEliminado()
  }

  if (!abierto)
    return (
      <div className="zona-peligro">
        <button className="enlace peligro-texto" onClick={() => setAbierto(true)}>
          Eliminar este negocio…
        </button>
      </div>
    )

  return (
    <div className="zona-peligro abierta">
      <h3>Eliminar {nombre}</h3>
      <p>
        Se borran para siempre sus productos, inventario, ventas, caja y clientes de fidelidad. <strong>No se puede
        deshacer.</strong> Si solo quieres pausarlo, mejor cambia el estado a "Suspendido".
      </p>
      {duenos === null ? (
        <p className="muted pequeno">Buscando las cuentas de sus dueños…</p>
      ) : duenos.length > 0 ? (
        <label className="en-fila">
          <input type="checkbox" checked={borrarCuentas} onChange={(e) => setBorrarCuentas(e.target.checked)} />
          Borrar también {duenos.length === 1 ? 'la cuenta de su dueño' : 'las cuentas de sus dueños'} ({duenos.join(', ')})
        </label>
      ) : (
        <p className="muted pequeno">Este negocio no tiene cuentas de dueño (lo manejan los administradores).</p>
      )}
      <label>
        Para confirmar, escribe <strong>{nombre}</strong>
        <input
          className="campo"
          value={texto}
          onChange={(e) => (setTexto(e.target.value), setError(''))}
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {error && <p className="aviso alerta">{error}</p>}
      <div className="acciones">
        <span className="espacio" />
        <button className="boton" onClick={() => (setAbierto(false), setTexto(''), setError(''))} disabled={borrando}>
          Cancelar
        </button>
        <button className="boton peligro" disabled={texto.trim() !== nombre || borrando} onClick={() => void borrar()}>
          {borrando ? 'Eliminando…' : 'Eliminar para siempre'}
        </button>
      </div>
    </div>
  )
}
