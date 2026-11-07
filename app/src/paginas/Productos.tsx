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
                  <span className="muted pequeno">
                    {p.receta.length
                      ? p.receta
                          .map((r) => {
                            const i = nombreInsumo(r.insumoId)
                            return i ? `${i.nombre} ${cantidad(r.cantidad)} ${unidadCorta(i.unidad)}` : '?'
                          })
                          .join(' · ')
                      : 'Sin receta: no descuenta inventario'}
                  </span>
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
  const { insumos } = useDatos()
  const [p, setP] = useState<Borrador>(inicial)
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
          disabled={!valido}
          onClick={() => onGuardar({ ...p, receta: p.receta.filter((r) => r.cantidad > 0) })}
        >
          Guardar
        </button>
      </div>
    </div>
  )
}
