// Logo y color del negocio. Aparte de Plataforma.tsx para que la página pública del QR no descargue el panel.
import type { CSSProperties } from 'react'
import { textoSobre } from '../color'
import type { Negocio } from '../data/tipos'

// Variables CSS que pintan una parte de la interfaz con el color del negocio.
export const estiloMarca = (color?: string): CSSProperties | undefined =>
  color ? ({ '--brand': color, '--sobre-brand': textoSobre(color) } as CSSProperties) : undefined

// Logo del negocio o, si no tiene, sus iniciales.
export function LogoNegocio({ negocio }: { negocio: Pick<Negocio, 'nombre' | 'logo'> }) {
  if (negocio.logo) return <img className="logo-cliente" src={negocio.logo} alt={negocio.nombre} />
  const iniciales = negocio.nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('')
  return <div className="logo-cliente vacio-logo">{iniciales || '?'}</div>
}
