// Cómo pagó: Efectivo, Tarjeta (débito o crédito) o Transferencia (a qué cuenta del negocio llegó).
// Lo usan la caja del computador (Ingresos) y la del celular. Las cuentas las registra el dueño en Configuración.
import type { MetodoPago } from '../data/tipos'
import { FORMAS, formaDe, type FormaPago } from '../pagos'

export type Pago = { metodo: MetodoPago; cuenta?: string }

// Falta escoger algo para poder cobrar (tarjeta sin tipo no existe: siempre queda débito o crédito)
export const pagoIncompleto = (p: Pago, cuentas: string[]) =>
  p.metodo === 'transferencia' && cuentas.length > 0 && !(p.cuenta && cuentas.includes(p.cuenta))

export default function ElegirPago({
  pago,
  cuentas,
  onCambio,
  movil,
}: {
  pago: Pago
  cuentas: string[]
  onCambio: (p: Pago) => void
  movil?: boolean
}) {
  const forma = formaDe(pago.metodo)
  const elegirForma = (f: FormaPago) => {
    if (f === forma) return
    if (f === 'efectivo') onCambio({ metodo: 'efectivo' })
    else if (f === 'tarjeta') onCambio({ metodo: 'tarjeta_debito' })
    // Con una sola cuenta no hace falta preguntar
    else onCambio({ metodo: 'transferencia', cuenta: cuentas.length === 1 ? cuentas[0] : undefined })
  }
  const grupo = movil ? 'cm-metodos' : 'elegir-pago'

  return (
    <div className="pago-opciones">
      <div className={grupo} role="group" aria-label="Forma de pago">
        {FORMAS.map(({ forma: f, nombre }) => (
          <button
            key={f}
            type="button"
            className={`${movil ? '' : 'boton '}${f === forma ? 'activo' : ''}`}
            aria-pressed={f === forma}
            onClick={() => elegirForma(f)}
          >
            {nombre}
          </button>
        ))}
      </div>

      {forma === 'tarjeta' && (
        <div className={`${grupo} sub`} role="group" aria-label="Tipo de tarjeta">
          {(['tarjeta_debito', 'tarjeta_credito'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`${movil ? '' : 'boton '}${pago.metodo === m ? 'activo' : ''}`}
              aria-pressed={pago.metodo === m}
              onClick={() => onCambio({ metodo: m })}
            >
              {m === 'tarjeta_debito' ? 'Débito' : 'Crédito'}
            </button>
          ))}
        </div>
      )}

      {forma === 'transferencia' &&
        (cuentas.length > 0 ? (
          <>
            <span className="pequeno muted">¿A qué cuenta llegó?</span>
            <div className={`${grupo} sub`} role="group" aria-label="Cuenta de la transferencia">
              {cuentas.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`${movil ? '' : 'boton '}${pago.cuenta === c ? 'activo' : ''}`}
                  aria-pressed={pago.cuenta === c}
                  onClick={() => onCambio({ metodo: 'transferencia', cuenta: c })}
                >
                  {c}
                </button>
              ))}
            </div>
          </>
        ) : (
          <span className="pequeno muted">
            Sin cuentas registradas: el dueño las agrega en Configuración → Cuentas para transferencias.
          </span>
        ))}
    </div>
  )
}
