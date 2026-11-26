// Entrar o crear cuenta. Quien crea cuenta arma su propio negocio (ver CrearNegocio.tsx).
import { useState, type FormEvent } from 'react'
import LogoVendiMax from '../componentes/LogoVendiMax'
import { RUTA_LEGAL, VERSION_LEGAL } from './Legal'
import BotonTema from '../componentes/BotonTema'
import BotonInstalar from '../componentes/BotonInstalar'
import { irA, RUTA_EQUIPO } from './Bienvenida'
import { cambiarClave, crearCuenta, empezarCaja, entrar, recuperarClave, salir, useNube } from '../data/store'

type Modo = 'entrar' | 'registro' | 'recuperar'

export default function Entrar({ modoInicial = 'entrar' }: { modoInicial?: Modo }) {
  const [modo, setModo] = useState<Modo>(modoInicial)
  // /equipo: entrada del equipo de VendiMax (misma cuenta y contraseña, sin pestaña de Crear cuenta)
  const deEquipo = location.pathname.replace(/\/+$/, '') === RUTA_EQUIPO
  const [revisarCorreo, setRevisarCorreo] = useState('')

  return (
    <div className="afuera">
      <header className="logo">
        <button className="logo-boton" onClick={() => irA('inicio')} aria-label="Volver al inicio de VendiMax">
          <LogoVendiMax tamano={36} />
        </button>
        <span className="espacio" />
        <BotonInstalar />
        <BotonTema espacio="panel" />
      </header>
      <div className="panel formulario entrar">
        {revisarCorreo ? (
          <>
            <h1>Revisa tu correo</h1>
            <p>
              Te enviamos un enlace a <strong>{revisarCorreo}</strong>. Ábrelo para activar tu cuenta y entrar a VendiMax.
            </p>
            <p className="muted pequeno">¿No llega? Mira en spam o promociones. Puede tardar un par de minutos.</p>
            <button className="boton" onClick={() => (setRevisarCorreo(''), setModo('entrar'))}>
              Volver a entrar
            </button>
          </>
        ) : (
          <>
            {deEquipo ? <h1>Equipo VendiMax</h1> : <div className="chips" role="tablist">
              <button
                role="tab"
                aria-selected={modo !== 'registro'}
                className={`chip ${modo !== 'registro' ? 'activa' : ''}`}
                onClick={() => setModo('entrar')}
              >
                Entrar
              </button>
              <button
                role="tab"
                aria-selected={modo === 'registro'}
                className={`chip ${modo === 'registro' ? 'activa' : ''}`}
                onClick={() => setModo('registro')}
              >
                Crear cuenta
              </button>
            </div>}
            {modo === 'entrar' ? (
              <FormEntrar onOlvide={() => setModo('recuperar')} />
            ) : modo === 'recuperar' ? (
              <FormRecuperar onVolver={() => setModo('entrar')} />
            ) : (
              <FormRegistro onConfirmar={setRevisarCorreo} />
            )}
          </>
        )}
      </div>
      <UsarComoCaja />
    </div>
  )
}

// Celular del local: entra sin correo (sesión anónima) y luego pide el código que da el dueño en la web.
function UsarComoCaja() {
  const [error, setError] = useState('')
  const [abriendo, setAbriendo] = useState(false)
  return (
    <div className="usar-caja">
      <button
        className="enlace"
        disabled={abriendo}
        onClick={async () => {
          setAbriendo(true)
          const r = await empezarCaja()
          setAbriendo(false)
          if (r) setError(r)
        }}
      >
        {abriendo ? 'Preparando…' : 'Usar este celular como caja de un punto'}
      </button>
      <p className="muted pequeno">Para empleados: el dueño te da un código desde su cuenta.</p>
      {error && <p className="aviso alerta">{error}</p>}
    </div>
  )
}

function FormEntrar({ onOlvide }: { onOlvide: () => void }) {
  const [correo, setCorreo] = useState('')
  const [clave, setClave] = useState('')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setEnviando(true)
    const r = await entrar(correo, clave)
    setEnviando(false)
    if (r) setError(r)
  }

  return (
    <form className="formulario" onSubmit={enviar}>
      <h1>Entrar a VendiMax</h1>
      <label>
        Correo
        <input
          className="campo"
          type="email"
          value={correo}
          onChange={(e) => (setCorreo(e.target.value), setError(''))}
          autoComplete="username"
          required
        />
      </label>
      <label>
        Contraseña
        <input
          className="campo"
          type="password"
          value={clave}
          onChange={(e) => (setClave(e.target.value), setError(''))}
          autoComplete="current-password"
          required
        />
      </label>
      {error && <p className="aviso alerta">{error}</p>}
      <button className="boton primario grande" disabled={enviando}>
        {enviando ? 'Entrando…' : 'Entrar'}
      </button>
      <p className="centrado">
        <button type="button" className="enlace" onClick={onOlvide}>
          ¿Olvidaste tu contraseña?
        </button>
      </p>
    </form>
  )
}

function FormRecuperar({ onVolver }: { onVolver: () => void }) {
  const [correo, setCorreo] = useState('')
  const [error, setError] = useState('')
  const [enviado, setEnviado] = useState('')
  const [enviando, setEnviando] = useState(false)

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setEnviando(true)
    const r = await recuperarClave(correo)
    setEnviando(false)
    if (r) return setError(r)
    setEnviado(correo.trim())
  }

  if (enviado)
    return (
      <div className="formulario">
        <h1>Revisa tu correo</h1>
        <p>
          Si <strong>{enviado}</strong> tiene cuenta en VendiMax, te llegó un enlace para crear una contraseña nueva.
        </p>
        <p className="muted pequeno">¿No llega? Mira en spam o promociones. Puede tardar un par de minutos.</p>
        <button className="boton" onClick={onVolver}>
          Volver a entrar
        </button>
      </div>
    )

  return (
    <form className="formulario" onSubmit={enviar}>
      <h1>Recupera tu contraseña</h1>
      <p className="muted">Escribe el correo de tu cuenta y te enviamos un enlace para crear una nueva.</p>
      <label>
        Correo
        <input
          className="campo"
          type="email"
          value={correo}
          onChange={(e) => (setCorreo(e.target.value), setError(''))}
          autoComplete="email"
          required
        />
      </label>
      {error && <p className="aviso alerta">{error}</p>}
      <button className="boton primario grande" disabled={enviando}>
        {enviando ? 'Enviando…' : 'Enviar enlace'}
      </button>
      <p className="centrado">
        <button type="button" className="enlace" onClick={onVolver}>
          Volver a entrar
        </button>
      </p>
    </form>
  )
}

// Se abre al entrar con el enlace del correo de recuperación.
export function NuevaClave() {
  const invitado = useNube().invitado
  const [clave, setClave] = useState('')
  const [repetir, setRepetir] = useState('')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const claveOk = clave.length >= 8 && /[a-zA-Z]/.test(clave) && /\d/.test(clave)

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    if (!claveOk) return setError('La contraseña necesita al menos 8 caracteres, con letras y números.')
    if (clave !== repetir) return setError('Las dos contraseñas no son iguales.')
    setEnviando(true)
    const r = await cambiarClave(clave)
    setEnviando(false)
    if (r) setError(r)
  }

  return (
    <div className="afuera">
      <header className="logo">
        <LogoVendiMax tamano={36} />
        <span className="espacio" />
        <BotonTema espacio="panel" />
      </header>
      <form className="panel formulario entrar" onSubmit={enviar}>
        <h1>{invitado ? 'Bienvenido a VendiMax' : 'Crea tu contraseña nueva'}</h1>
        {invitado && <p>Te invitaron a manejar tu negocio en VendiMax. Crea tu contraseña para entrar; la próxima vez entras con tu correo y esta contraseña.</p>}
        <label>
          Contraseña nueva
          <input
            className="campo"
            type="password"
            value={clave}
            onChange={(e) => (setClave(e.target.value), setError(''))}
            autoComplete="new-password"
            required
            minLength={8}
            autoFocus
          />
          <span className="muted pequeno">Mínimo 8 caracteres, con letras y números.</span>
        </label>
        <label>
          Repite la contraseña
          <input
            className="campo"
            type="password"
            value={repetir}
            onChange={(e) => (setRepetir(e.target.value), setError(''))}
            autoComplete="new-password"
            required
          />
        </label>
        {error && <p className="aviso alerta">{error}</p>}
        <button className="boton primario grande" disabled={enviando}>
          {enviando ? 'Guardando…' : 'Guardar y entrar'}
        </button>
        <p className="centrado">
          <button type="button" className="enlace muted pequeno" onClick={() => void salir()}>
            Cancelar
          </button>
        </p>
      </form>
    </div>
  )
}

function FormRegistro({ onConfirmar }: { onConfirmar: (correo: string) => void }) {
  const [d, setD] = useState({ nombre: '', negocio: '', ciudad: '', telefono: '', correo: '', clave: '' })
  const [acepta, setAcepta] = useState(false)
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const poner = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement>) => (setD({ ...d, [k]: e.target.value }), setError(''))
  const claveOk = d.clave.length >= 8 && /[a-zA-Z]/.test(d.clave) && /\d/.test(d.clave)

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    if (!claveOk) return setError('La contraseña necesita al menos 8 caracteres, con letras y números.')
    if (!acepta) return setError('Para crear la cuenta acepta los términos y la política de privacidad.')
    setEnviando(true)
    const { correo, clave, ...datos } = d
    const r = await crearCuenta(correo, clave, {
      nombre: datos.nombre.trim(),
      negocio: datos.negocio.trim(),
      ciudad: datos.ciudad.trim(),
      telefono: datos.telefono.trim(),
      terminos: VERSION_LEGAL,
    })
    setEnviando(false)
    if ('error' in r) return setError(r.error)
    // Sin confirmación la sesión ya quedó abierta y la app pasa sola a crear el negocio
    if (r.confirmar) onConfirmar(correo.trim())
  }

  return (
    <form className="formulario" onSubmit={enviar}>
      <h1>Crea tu cuenta</h1>
      <p className="muted">Registra tu negocio y empieza a vender, llevar el inventario y la caja desde cualquier celular.</p>
      <label>
        Tu nombre
        <input className="campo" value={d.nombre} onChange={poner('nombre')} autoComplete="name" required minLength={2} />
      </label>
      <label>
        Nombre de tu negocio
        <input className="campo" value={d.negocio} onChange={poner('negocio')} autoComplete="organization" required minLength={2} maxLength={60} />
      </label>
      <div className="en-fila">
        <label>
          Ciudad
          <input className="campo" value={d.ciudad} onChange={poner('ciudad')} autoComplete="address-level2" />
        </label>
        <label>
          Celular
          <input className="campo" type="tel" inputMode="tel" value={d.telefono} onChange={poner('telefono')} autoComplete="tel" />
        </label>
      </div>
      <label>
        Correo
        <input className="campo" type="email" value={d.correo} onChange={poner('correo')} autoComplete="email" required />
      </label>
      <label>
        Contraseña
        <input
          className="campo"
          type="password"
          value={d.clave}
          onChange={poner('clave')}
          autoComplete="new-password"
          required
          minLength={8}
        />
        <span className="muted pequeno">Mínimo 8 caracteres, con letras y números.</span>
      </label>
      <label className="autoriza">
        <input type="checkbox" checked={acepta} onChange={(e) => (setAcepta(e.target.checked), setError(''))} required />
        <span>
          Soy mayor de edad y acepto los{' '}
          <a href={RUTA_LEGAL.terminos} target="_blank" rel="noopener">
            términos y condiciones
          </a>{' '}
          y la{' '}
          <a href={RUTA_LEGAL.privacidad} target="_blank" rel="noopener">
            política de privacidad
          </a>{' '}
          de VendiMax, y autorizo el tratamiento de mis datos para crear y manejar mi cuenta.
        </span>
      </label>
      {error && <p className="aviso alerta">{error}</p>}
      <button className="boton primario grande" disabled={enviando}>
        {enviando ? 'Creando…' : 'Crear cuenta'}
      </button>
    </form>
  )
}
