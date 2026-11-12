// Descuento al cobrar: por porcentaje (1–100 %) o por valor (hasta el total). La base hace la cuenta final;
// aquí se muestra la misma cuenta para que el cajero vea el total antes de cobrar.
import { useState } from 'react'
import type { Descuento } from '../data/tipos'
import { dinero, paisActual } from '../formato'

// Igual que private.descuento_de: en Colombia pesos enteros, en México centavos
export function montoDescuento(subtotal: number, d: Descuento | null): number {
  if (!d || !(d.valor > 0)) return 0
  const dec = paisActual() === 'CO' ? 0 : 2
  const redondear = (x: number) => Math.round(x * 10 ** dec) / 10 ** dec
  if (d.tipo === 'porcentaje') return Math.min(subtotal, redondear((subtotal * Math.min(d.valor, 100)) / 100))
  return redondear(d.valor)
}

// Mensaje si el descuento no se puede aplicar (null = está bien)
export function errorDescuento(subtotal: number, d: Descuento | null): string | null {
  if (!d || !(d.valor > 0)) return null
  if (d.tipo === 'porcentaje' && d.valor > 100) return 'El descuento no puede ser de más del 100 %.'
  if (d.tipo === 'valor' && montoDescuento(subtotal, d) > subtotal) return `El descuento no puede ser mayor que ${dinero(subtotal)}.`
  return null
}

export default function ElegirDescuento({
  subtotal,
  valor,
  onCambio,
}: {
  subtotal: number
  valor: Descuento | null
  onCambio: (d: Descuento | null) => void
}) {
  const [abierto, setAbierto] = useState(valor != null)
  const [texto, setTexto] = useState(valor ? String(valor.valor) : '')
  const tipo = valor?.tipo ?? 'porcentaje'
  const monto = montoDescuento(subtotal, valor)
  const error = errorDescuento(subtotal, valor)

  const poner = (t: Descuento['tipo'], txt: string) => {
    const limpio = txt.replace(',', '.').replace(/[^\d.]/g, '')
    setTexto(limpio)
    const n = Number(limpio)
    onCambio(limpio === '' || !Number.isFinite(n) ? { tipo: t, valor: 0 } : { tipo: t, valor: n })
  }

  if (!abierto)
    return (
      <button type="button" className="enlace descuento-abrir" onClick={() => setAbierto(true)}>
        + Agregar descuento
      </button>
    )

  return (
    <div className="descuento">
      <div className="descuento-fila">
        <span>Descuento</span>
        <div className="segmentado" role="radiogroup" aria-label="Tipo de descuento">
          <button type="button" role="radio" aria-checked={tipo === 'porcentaje'} className={tipo === 'porcentaje' ? 'activa' : ''} onClick={() => poner('porcentaje', texto)}>
            % Porcentaje
          </button>
          <button type="button" role="radio" aria-checked={tipo === 'valor'} className={tipo === 'valor' ? 'activa' : ''} onClick={() => poner('valor', texto)}>
            $ Valor
          </button>
        </div>
        <input
          className="campo corto"
          inputMode="decimal"
          autoFocus
          placeholder={tipo === 'porcentaje' ? '10' : '5000'}
          aria-label={tipo === 'porcentaje' ? 'Porcentaje de descuento' : 'Valor del descuento'}
          value={texto}
          onChange={(e) => poner(tipo, e.target.value)}
        />
        <span className="muted">{tipo === 'porcentaje' ? '%' : ''}</span>
        <button
          type="button"
          className="enlace"
          onClick={() => {
            setTexto('')
            onCambio(null)
            setAbierto(false)
          }}
        >
          Quitar
        </button>
      </div>
      {error ? (
        <p className="aviso alerta">{error}</p>
      ) : (
        monto > 0 && (
          <div className="linea-detalle">
            <span>
              Subtotal {dinero(subtotal)} · descuento{tipo === 'porcentaje' ? ` ${valor?.valor} %` : ''}
            </span>
            <span>−{dinero(monto)}</span>
          </div>
        )
      )}
    </div>
  )
}
