// Primera vez de una cuenta nueva: confirma los datos de su negocio y lo crea (queda "en prueba").
import { useEffect, useState, type FormEvent } from 'react'
import LogoVendiMax from '../componentes/LogoVendiMax'
import { irAlInicioGeneral } from './Bienvenida'
import BotonTema from '../componentes/BotonTema'
import { aceptarInvitacion, crearMiNegocio, misInvitaciones, salir, useNube, type Invitacion } from '../data/store'
import { NOMBRE_PAIS, type Pais } from '../data/tipos'

const TIPOS = ['Restaurante', 'Comidas rápidas', 'Panadería', 'Cafetería', 'Tienda', 'Otro']

export default function CrearNegocio() {
  const { registro, correo } = useNube()
  const [d, setD] = useState({
    nombre: registro?.negocio ?? '',
    tipo: 'Restaurante',
    ciudad: registro?.ciudad ?? '',
    telefono: registro?.telefono ?? '',
    pais: 'CO' as Pais,
  })
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  // Si un dueño la invitó como encargada de un punto, puede aceptar en vez de crear un negocio propio
  const [invitaciones, setInvitaciones] = useState<Invitacion[]>([])
  useEffect(() => {
    void misInvitaciones().then(setInvitaciones)
  }, [])
  const aceptar = async (id: number) => {
    setEnviando(true)
    const r = await aceptarInvitacion(id)
    setEnviando(false)
    if (r) setError(r)
  }

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setEnviando(true)
    const r = await crearMiNegocio({ ...d, nombre: d.nombre.trim() })
    setEnviando(false)
    if (r) setError(r)
  }

  return (
    <div className="afuera">
      <header className="logo">
        <button className="logo-boton" onClick={irAlInicioGeneral} aria-label="Ir a la página de inicio de VendiMax">
          <LogoVendiMax tamano={36} />
        </button>
        <span className="espacio" />
        <BotonTema espacio="panel" />
        <button className="boton" onClick={() => void salir()} title={correo}>
          Salir
        </button>
      </header>
      {invitaciones.map((i) => (
        <div key={i.negocioId} className="panel formulario entrar">
          <h2>Te invitaron a {i.negocio}</h2>
          <p className="muted">
            Vas a ser encargado de <strong>{i.punto}</strong>: verás y manejarás solo ese punto de venta.
          </p>
          <button className="boton primario" type="button" disabled={enviando} onClick={() => void aceptar(i.negocioId)}>
            Aceptar y entrar a {i.punto}
          </button>
        </div>
      ))}
      {invitaciones.length > 0 && error && <p className="aviso alerta">{error}</p>}
      <form className="panel formulario entrar" onSubmit={enviar}>
        <h1>{registro?.nombre ? `¡Hola, ${registro.nombre.split(' ')[0]}!` : '¡Bienvenido!'}</h1>
        <p className="muted">Confirma los datos de tu negocio. Los puedes cambiar después.</p>
        <label>
          Nombre del negocio
          <input
            className="campo"
            value={d.nombre}
            onChange={(e) => (setD({ ...d, nombre: e.target.value }), setError(''))}
            required
            minLength={2}
            maxLength={60}
          />
        </label>
        <label>
          Tipo
          <select className="campo" value={d.tipo} onChange={(e) => setD({ ...d, tipo: e.target.value })}>
            {TIPOS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          País
          <select className="campo" value={d.pais} onChange={(e) => setD({ ...d, pais: e.target.value as Pais })}>
            {(Object.keys(NOMBRE_PAIS) as Pais[]).map((p) => (
              <option key={p} value={p}>
                {NOMBRE_PAIS[p]}
              </option>
            ))}
          </select>
          <span className="pequeno muted">Define la moneda y las leyes de datos que aplican a tus clientes.</span>
        </label>
        <div className="en-fila">
          <label>
            Ciudad
            <input className="campo" value={d.ciudad} onChange={(e) => setD({ ...d, ciudad: e.target.value })} />
          </label>
          <label>
            Celular
            <input className="campo" type="tel" value={d.telefono} onChange={(e) => setD({ ...d, telefono: e.target.value })} />
          </label>
        </div>
        {error && <p className="aviso alerta">{error}</p>}
        <button className="boton primario grande" disabled={enviando}>
          {enviando ? 'Creando…' : 'Crear mi negocio'}
        </button>
      </form>
    </div>
  )
}
