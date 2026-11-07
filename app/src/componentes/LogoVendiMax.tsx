// Marca de VendiMax (propuesta C "Cobalto Mercado"): globo de conversación con la V y un punto naranja.
export default function LogoVendiMax({ tamano = 32, texto = true }: { tamano?: number; texto?: boolean }) {
  return (
    <span className="logo-vendimax">
      <svg width={tamano} height={tamano} viewBox="0 0 64 64" aria-hidden="true">
        <path d="M32 4C50 4 60 14 60 30S50 56 32 56L14 60l4-12C8 42 4 36 4 30 4 14 14 4 32 4Z" fill="#2346E8" />
        <path
          d="M20 22l12 20 12-20"
          fill="none"
          stroke="#fff"
          strokeWidth="7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="50" cy="14" r="7" fill="#FF7A1A" />
      </svg>
      {texto && <span>VendiMax</span>}
    </span>
  )
}
