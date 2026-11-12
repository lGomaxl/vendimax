// Responsable de la caja en el computador (o en el celular del dueño): se elige el empleado y pone su PIN.
// El PIN lo valida la base (pin_responsable) y entrega un pase de un solo uso para abrir o cerrar la caja.
import { pinResponsable } from '../data/store'
import type { Cajero } from '../data/tipos'

export interface Responsable {
  cajeroId: number | null
  pin: string
}

export const RESPONSABLE_VACIO: Responsable = { cajeroId: null, pin: '' }

export const responsableListo = (r: Responsable) => r.cajeroId != null && /^\d{4}$/.test(r.pin)

// Pase para abrir/cerrar: null si no hace falta (sin PIN escrito y se permite sin él)
export async function paseDe(r: Responsable): Promise<{ pase?: string } | { error: string }> {
  if (r.cajeroId == null || r.pin === '') return {}
  if (!/^\d{4}$/.test(r.pin)) return { error: 'El PIN es de 4 números.' }
  const p = await pinResponsable(r.cajeroId, r.pin)
  return 'error' in p ? p : { pase: p.pase }
}

export default function ResponsableCaja({
  empleados,
  valor,
  onCambio,
  titulo = 'Responsable de caja',
  opcional,
}: {
  empleados: Cajero[]
  valor: Responsable
  onCambio: (r: Responsable) => void
  titulo?: string
  // Texto que explica cuándo se puede dejar vacío (p. ej. el dueño al cerrar)
  opcional?: string
}) {
  return (
    <div className="responsable-caja">
      <label>
        {titulo}
        <select
          className="campo"
          value={valor.cajeroId ?? ''}
          onChange={(e) => onCambio({ cajeroId: e.target.value === '' ? null : Number(e.target.value), pin: '' })}
        >
          <option value="">{opcional ? '— Sin PIN —' : 'Elige quién…'}</option>
          {empleados.map((c) => (
            <option key={c.id} value={c.id} disabled={c.bloqueado}>
              {c.nombre}
              {c.bloqueado ? ' (bloqueado)' : ''}
            </option>
          ))}
        </select>
      </label>
      {valor.cajeroId != null && (
        <label>
          Su PIN
          <input
            className="campo pin"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            placeholder="••••"
            value={valor.pin}
            onChange={(e) => onCambio({ ...valor, pin: e.target.value.replace(/\D/g, '').slice(0, 4) })}
          />
        </label>
      )}
      {opcional && <p className="muted pequeno">{opcional}</p>}
    </div>
  )
}
