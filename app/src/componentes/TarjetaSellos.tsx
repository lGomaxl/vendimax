import type { CSSProperties } from 'react'

// Cada sello queda un poco torcido, como uno de goma; fijo por casilla para que no "baile" al recargar.
const GIROS = [-9, 6, -4, 8, -7, 3, -10, 5, 7, -5, 4, -8]

// Tarjeta de fidelidad: `meta` casillas, las primeras `sellos` marcadas.
// `nuevos`: cuántos de los sellos marcados acaban de llegar (se animan uno tras otro).
export default function TarjetaSellos({
  sellos,
  meta,
  premio,
  sello,
  nuevos = 0,
  pequena,
}: {
  sellos: number
  meta: number
  premio?: string
  sello?: string
  nuevos?: number
  pequena?: boolean
}) {
  // La meta viene de la base (la escribe el dueño): se acota para que nunca pinte miles de casillas
  meta = Math.max(1, Math.min(50, Math.floor(Number(meta)) || 10))
  const completa = sellos >= meta
  const desde = sellos - nuevos // primera casilla que se anima
  const PASO = 280 // ms entre un sello y el siguiente
  const finSellos = nuevos > 0 ? (nuevos - 1) * PASO + 500 : 0

  return (
    <div
      className={`tarjeta-sellos ${pequena ? 'pequena' : ''} ${completa ? 'completa' : ''} ${nuevos ? 'recien' : ''}`}
      style={{ '--fin-sellos': `${finSellos}ms` } as CSSProperties}
      aria-label={`${sellos} de ${meta} sellos`}
    >
      <div className="casillas" style={{ gridTemplateColumns: `repeat(${Math.min(meta, 5)}, 1fr)` }}>
        {Array.from({ length: meta }, (_, i) => {
          const marcada = i < sellos
          const nueva = marcada && i >= desde
          const siguiente = i === sellos && !pequena
          return (
            <span
              key={i}
              className={`casilla ${marcada ? 'marcada' : ''} ${nueva ? 'nueva' : ''} ${siguiente ? 'siguiente' : ''} ${
                i === meta - 1 ? 'ultima' : ''
              }`}
              style={
                {
                  '--giro': `${GIROS[i % GIROS.length]}deg`,
                  '--retraso': `${nueva ? (i - desde) * PASO : 0}ms`,
                  '--ola': `${i * 60}ms`,
                } as CSSProperties
              }
            >
              {marcada ? (
                sello && !pequena ? (
                  <img src={sello} alt="" draggable={false} />
                ) : (
                  <span className="check">✓</span>
                )
              ) : (
                !pequena && (i === meta - 1 ? '★' : i + 1)
              )}
            </span>
          )
        })}
      </div>
      {premio && !pequena && (
        <p className={`premio ${completa ? 'listo' : ''}`}>
          {completa ? (
            <>
              🎉 ¡Premio listo! <strong>{premio}</strong>
              <span className="pequeno">Muéstrale esta pantalla a la caja.</span>
            </>
          ) : (
            <>
              Te {meta - sellos === 1 ? 'falta' : 'faltan'} <strong>{meta - sellos}</strong> para: <strong>{premio}</strong>
            </>
          )}
        </p>
      )}
    </div>
  )
}
