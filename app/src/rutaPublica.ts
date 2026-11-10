// Links públicos (sin sesión): /<slug>/registro (QR), /<slug>/privacidad, /<slug>/terminos y el viejo /#/registro/<id>.
// Está aparte para que main.tsx decida, sin cargar todo el sistema, si basta con la página liviana del QR.
export type Publica = { slug?: string; id?: number; vista?: 'privacidad' | 'terminos' }

export function leerRegistro(): Publica | undefined {
  const viejo = /^#\/registro\/(\d+)/.exec(location.hash)
  if (viejo) return { id: Number(viejo[1]) }
  const [slug, sub] = location.pathname.split('/').filter(Boolean)
  if (slug && (sub === 'registro' || sub === 'privacidad' || sub === 'terminos'))
    return { slug: decodeURIComponent(slug).toLowerCase(), vista: sub === 'registro' ? undefined : sub }
}
