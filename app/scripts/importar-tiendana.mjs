// Convierte los pedidos copiados de Tiendana (formato compacto, una línea por pedido)
// al formato de VendiMax y reparte sus fechas dentro de octubre de 2026.
//
// Línea: NUMERO|dd/mm/aa hh:mm a. m.|Método|Estado|Producto~cant~precio^Producto~cant~precio
// Uso: node scripts/importar-tiendana.mjs entrada.txt src/data/pedidos-tiendana.json
import { readFileSync, writeFileSync } from 'fs'

const [entrada, salida] = process.argv.slice(2)

const METODOS = {
  Efectivo: 'efectivo',
  Nequi: 'nequi',
  DaviPlata: 'daviplata',
  'Bre-B': 'transferencia',
  // Tiendana no dice cómo se repartió: se toma todo como transferencia.
  'División de cuenta': 'transferencia',
  'Tarjeta crédito': 'tarjeta_credito',
  'Tarjeta débito': 'tarjeta_debito',
}
const ESTADOS = { Entregado: 'entregado', Confirmado: 'confirmado', Anulado: 'anulado', Pendiente: 'pendiente', Fiado: 'fiado' }

const { aliasTiendana, productosIniciales } = await import('../src/data/catalogo.ts')
const idPorNombre = new Map(Object.entries(aliasTiendana))
const nombrePorId = new Map(productosIniciales.map((p) => [p.id, p.nombre]))

function fallar(msg) {
  throw new Error(msg)
}

function leerFecha(txt) {
  const m = txt.match(/(\d\d)\/(\d\d)\/(\d\d) (\d\d):(\d\d) ([ap])/)
  if (!m) throw new Error(`fecha rara: ${txt}`)
  let h = Number(m[4]) % 12
  if (m[6] === 'p') h += 12
  return { dia: Date.UTC(2000 + Number(m[3]), Number(m[2]) - 1, Number(m[1])), h, min: Number(m[5]) }
}

const pedidos = readFileSync(entrada, 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => {
    const [numero, f, metodo, estado, items] = l.split('|')
    return {
      numero,
      f: leerFecha(f),
      metodo: METODOS[metodo] ?? fallar(`método de pago desconocido: ${metodo} (${numero})`),
      estado: ESTADOS[estado] ?? 'confirmado',
      items: items.split('^').map((it) => {
        const [nombre, cant, precio] = it.split('~')
        const productoId = idPorNombre.get(nombre) ?? null
        // Nombre del catálogo actual; el precio es el que se cobró en su momento.
        return { productoId, nombre: nombrePorId.get(productoId) ?? nombre, cantidad: Number(cant), precioUnit: Number(precio) }
      }),
    }
  })

// Reparto lineal: el primer día con ventas pasa a ser el 1 de octubre y el último el 31.
const DIA = 86400000
const dias = pedidos.map((p) => p.f.dia)
const min = Math.min(...dias)
const rango = Math.max(...dias) - min || 1
const octubre = Date.UTC(2026, 9, 1)

const resultado = pedidos
  .map((p) => {
    const dia = octubre + Math.round(((p.f.dia - min) / rango) * 30) * DIA
    // Colombia es UTC-5: la hora local se guarda en UTC sumando 5 horas.
    const fecha = new Date(dia + (p.f.h + 5) * 3600000 + p.f.min * 60000).toISOString()
    return {
      numero: p.numero,
      fecha,
      estado: p.estado,
      metodo: p.metodo,
      items: p.items,
      total: p.items.reduce((s, it) => s + it.cantidad * it.precioUnit, 0),
      origen: 'tiendana',
    }
  })
  .sort((a, b) => (a.fecha < b.fecha ? 1 : -1))
  .map((p, i, arr) => ({ id: arr.length - i, ...p }))

writeFileSync(salida, JSON.stringify(resultado, null, 1))
const sinProducto = new Set(resultado.flatMap((p) => p.items.filter((it) => it.productoId == null).map((it) => it.nombre)))
console.log(`${resultado.length} pedidos → ${salida}`)
console.log(`del ${resultado.at(-1).fecha} al ${resultado[0].fecha}`)
if (sinProducto.size) console.log('Productos que no están en el catálogo:', [...sinProducto].join(', '))
