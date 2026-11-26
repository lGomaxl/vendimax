import { useState } from 'react'
import FotoProducto from '../componentes/FotoProducto'
import { eliminarProducto, guardarProducto, useDatos } from '../data/store'
import type { LineaReceta, Producto } from '../data/tipos'
import { cantidad, dinero, unidadCorta } from '../formato'
import { achicarImagen } from '../imagen'

type Borrador = Omit<Producto, 'id'> & { id?: number }

const vacio: Borrador = { nombre: '', categoria: '', precio: 0, receta: [], activo: true }

export default function Productos() {
  const { productos, insumos } = useDatos()
  const [editando, setEditando] = useState<Borrador | null>(null)
  const [busqueda, setBusqueda] = useState('')

  const categorias = [...new Set(productos.map((p) => p.categoria))].sort()
  const filtrados = productos.filter((p) => p.nombre.toLowerCase().includes(busqueda.toLowerCase()))
  const nombreInsumo = (id: number) => insumos.find((i) => i.id === id)

  if (editando) {
    return (
      <FormularioProducto
        inicial={editando}
        categorias={categorias}
        onCancelar={() => setEditando(null)}
        onGuardar={(p) => {
          guardarProducto(p)
          setEditando(null)
        }}
      />
    )
  }

  return (
    <>
      <div className="barra">
        <input className="campo" placeholder="Buscar producto…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        <button className="boton primario" onClick={() => setEditando(vacio)}>
          + Agregar producto
        </button>
      </div>

      {categorias.map((cat) => {
        const deCat = filtrados.filter((p) => p.categoria === cat)
        if (!deCat.length) return null
        return (
          <section key={cat}>
            <h2 className="subtitulo">{cat}</h2>
            <div className="rejilla">
              {deCat.map((p) => (
                <button key={p.id} className="tarjeta-producto" onClick={() => setEditando(p)}>
                  <FotoProducto producto={p} />
                  <strong>{p.nombre}</strong>
                  <span className="precio">{dinero(p.precio)}</span>
                  {p.grupo && <span className="muted pequeno">Grupo: {p.grupo}</span>}
                  <span className="muted pequeno">
                    {p.receta.length
                      ? p.receta
                          .map((r) => {
                            const i = nombreInsumo(r.insumoId)
                            return i ? `${i.nombre} ${cantidad(r.cantidad)} ${unidadCorta(i.unidad)}` : '?'
                          })
                          .join(' · ')
                      : p.sabores
                        ? ''
                        : 'Sin receta: no descuenta inventario'}
                  </span>
                  {p.sabores && (
                    <span className="muted pequeno">
                      Hasta {p.sabores.max} sabores · {p.sabores.porciones} porciones
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>
        )
      })}
    </>
  )
}

function FormularioProducto({
  inicial,
  categorias,
  onGuardar,
  onCancelar,
}: {
  inicial: Borrador
  categorias: string[]
  onGuardar: (p: Borrador) => void
  onCancelar: () => void
}) {
  const { insumos, productos } = useDatos()
  const [p, setP] = useState<Borrador>(inicial)
  // Productos que pueden ser sabor: los demás que no se arman con sabores
  const candidatos = productos.filter((x) => x.id !== p.id && !x.sabores)
  const catsSabor = [...new Set(candidatos.map((x) => x.categoria))]
  const conSabores = p.sabores != null
  const sinOpciones = conSabores && p.sabores!.opciones.length === 0
  const ponerSabores = (cambio: Partial<NonNullable<Borrador['sabores']>>) =>
    setP({ ...p, sabores: { max: 4, porciones: 8, opciones: [], ...p.sabores, ...cambio } })
  const tocarSabor = (id: number) =>
    ponerSabores({
      opciones: p.sabores?.opciones.includes(id) ? p.sabores.opciones.filter((x) => x !== id) : [...(p.sabores?.opciones ?? []), id],
    })
  const [errorFoto, setErrorFoto] = useState('')
  const valido = p.nombre.trim() && p.categoria.trim() && p.precio > 0

  const cambiarLinea = (idx: number, cambio: Partial<LineaReceta>) =>
    setP({ ...p, receta: p.receta.map((r, i) => (i === idx ? { ...r, ...cambio } : r)) })

  const libres = insumos.filter((i) => !p.receta.some((r) => r.insumoId === i.id))

  return (
    <div className="panel formulario">
      <h2 className="subtitulo">{p.id ? 'Editar producto' : 'Nuevo producto'}</h2>

      <div className="editor-foto">
        <FotoProducto producto={p} />
        <div className="acciones">
          <label className="boton">
            {p.imagen ? 'Cambiar foto' : 'Subir foto'}
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const archivo = e.target.files?.[0]
                e.target.value = ''
                if (!archivo) return
                try {
                  setP({ ...p, imagen: await achicarImagen(archivo) })
                  setErrorFoto('')
                } catch {
                  setErrorFoto('No se pudo leer esa imagen. Prueba con una foto JPG o PNG.')
                }
              }}
            />
          </label>
          {p.imagen && (
            <button className="boton" onClick={() => setP({ ...p, imagen: undefined })}>
              Quitar foto
            </button>
          )}
        </div>
        {errorFoto && <p className="negativo pequeno">{errorFoto}</p>}
      </div>

      <label>
        Nombre
        <input className="campo" value={p.nombre} onChange={(e) => setP({ ...p, nombre: e.target.value })} />
      </label>
      <label>
        Categoría
        <input
          className="campo"
          list="categorias"
          value={p.categoria}
          onChange={(e) => setP({ ...p, categoria: e.target.value })}
        />
        <datalist id="categorias">
          {categorias.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </label>
      <label>
        Grupo en la caja (opcional)
        <input
          className="campo"
          list="grupos"
          maxLength={60}
          placeholder="Ej.: Baguette clásica, Taco, Empanada"
          value={p.grupo ?? ''}
          onChange={(e) => setP({ ...p, grupo: e.target.value })}
        />
        <datalist id="grupos">
          {[...new Set(productos.map((x) => x.grupo?.trim()).filter(Boolean))].sort().map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
        <span className="muted pequeno">
          Los productos con el mismo grupo salen en la caja como un solo botón; al tocarlo se elige el sabor.
        </span>
      </label>
      <label>
        Precio de venta
        <input
          className="campo"
          type="number"
          min={0}
          value={p.precio || ''}
          onChange={(e) => setP({ ...p, precio: Number(e.target.value) })}
        />
      </label>

      <h3 className="subtitulo">Receta</h3>
      <p className="muted pequeno">Lo que se descuenta del inventario cada vez que se vende una unidad.</p>
      {p.receta.map((r, idx) => {
        const ins = insumos.find((i) => i.id === r.insumoId)
        return (
          <div key={r.insumoId} className="linea-receta">
            <span>{ins?.nombre ?? '?'}</span>
            <input
              className="campo corto"
              type="number"
              min={0}
              value={r.cantidad || ''}
              onChange={(e) => cambiarLinea(idx, { cantidad: Number(e.target.value) })}
            />
            <span className="muted">{ins && unidadCorta(ins.unidad)}</span>
            <button className="boton" onClick={() => setP({ ...p, receta: p.receta.filter((_, i) => i !== idx) })}>
              Quitar
            </button>
          </div>
        )
      })}
      {libres.length > 0 && (
        <select
          className="campo"
          value=""
          onChange={(e) => setP({ ...p, receta: [...p.receta, { insumoId: Number(e.target.value), cantidad: 1 }] })}
        >
          <option value="">+ Agregar insumo a la receta…</option>
          {libres.map((i) => (
            <option key={i.id} value={i.id}>
              {i.nombre}
            </option>
          ))}
        </select>
      )}
      {insumos.length === 0 && (
        <p className="aviso">
          Para armar la receta primero crea los insumos (queso, masa, salsa…) en <strong>Inventario → + Agregar insumo</strong>.
          Luego vuelve aquí y aparece “+ Agregar insumo a la receta”.
        </p>
      )}

      <h3 className="subtitulo">Sabores</h3>
      <label className="check-linea">
        <input
          type="checkbox"
          checked={conSabores}
          onChange={(e) => setP({ ...p, sabores: e.target.checked ? { max: 4, porciones: 8, opciones: [] } : undefined })}
        />
        Se arma con sabores de otros productos (ej. pizza familiar mitad y mitad)
      </label>
      {conSabores && (
        <div className="config-sabores">
          <p className="muted pequeno">
            Al venderla se eligen los sabores y cada uno gasta su receta por porción: con {p.sabores!.porciones} porciones y 2 sabores son{' '}
            {p.sabores!.porciones / 2} porciones de cada uno. La receta de arriba se suma aparte (pon ahí solo lo propio, como la caja; no
            repitas masa, queso ni salsa, que ya vienen en cada sabor).
          </p>
          <div className="fila-campos">
            <label>
              Máximo de sabores
              <input
                className="campo corto"
                type="number"
                min={1}
                max={8}
                value={p.sabores!.max}
                onChange={(e) => ponerSabores({ max: Math.min(8, Math.max(1, Math.round(Number(e.target.value) || 1))) })}
              />
            </label>
            <label>
              Equivale a (porciones)
              <input
                className="campo corto"
                type="number"
                min={1}
                max={64}
                value={p.sabores!.porciones}
                onChange={(e) => ponerSabores({ porciones: Math.min(64, Math.max(1, Number(e.target.value) || 1)) })}
              />
            </label>
          </div>
          <span>Sabores que se pueden elegir</span>
          {catsSabor.map((c) => {
            const deCat = candidatos.filter((x) => x.categoria === c)
            const todos = deCat.every((x) => p.sabores!.opciones.includes(x.id))
            return (
              <div key={c} className="sabores-grupo">
                <label className="check-linea muted pequeno">
                  <input
                    type="checkbox"
                    checked={todos}
                    onChange={() =>
                      ponerSabores({
                        opciones: todos
                          ? p.sabores!.opciones.filter((id) => !deCat.some((x) => x.id === id))
                          : [...new Set([...p.sabores!.opciones, ...deCat.map((x) => x.id)])],
                      })
                    }
                  />
                  {c} (todas)
                </label>
                <div className="sabores-lista">
                  {deCat.map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      className={`sabor ${p.sabores!.opciones.includes(x.id) ? 'activa' : ''}`}
                      aria-pressed={p.sabores!.opciones.includes(x.id)}
                      onClick={() => tocarSabor(x.id)}
                    >
                      {x.nombre}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
          {sinOpciones && <p className="aviso alerta">Elige al menos un sabor.</p>}
        </div>
      )}

      <div className="acciones">
        {p.id && (
          <button
            className="boton peligro"
            onClick={() => {
              eliminarProducto(p.id!)
              onCancelar()
            }}
          >
            Eliminar
          </button>
        )}
        <span className="espacio" />
        <button className="boton" onClick={onCancelar}>
          Cancelar
        </button>
        <button
          className="boton primario"
          disabled={!valido || sinOpciones}
          onClick={() => onGuardar({ ...p, receta: p.receta.filter((r) => r.cantidad > 0) })}
        >
          Guardar
        </button>
      </div>
    </div>
  )
}
