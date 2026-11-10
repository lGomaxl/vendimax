// Color de marca de cada negocio: se saca del logo y se aplica como acento (botones, menú, barras).

const aHex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')

function aRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

// Luminancia relativa (WCAG), de 0 (negro) a 1 (blanco).
function luminancia(hex: string) {
  const [r, g, b] = aRgb(hex).map((c) => {
    const x = c / 255
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// Texto blanco o casi negro, el que más contraste tenga sobre el color.
export function textoSobre(hex: string) {
  const l = luminancia(hex)
  return (1.05 / (l + 0.05) >= (l + 0.05) / 0.05) ? '#ffffff' : '#111827'
}

// El color más repetido del logo entre los que tienen color de verdad (ignora blancos, negros y grises).
export function colorDelLogo(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image()
    // Logos guardados en Storage: sin esto el canvas queda "contaminado" y no se puede leer el color
    if (/^https?:/.test(src)) img.crossOrigin = 'anonymous'
    img.onload = () => {
      const lado = 64
      const escala = Math.min(1, lado / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * escala))
      canvas.height = Math.max(1, Math.round(img.height * escala))
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data

      const grupos = new Map<string, { n: number; r: number; g: number; b: number }>()
      for (let i = 0; i < px.length; i += 4) {
        const [r, g, b, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]]
        if (a < 128) continue
        const max = Math.max(r, g, b) / 255
        const min = Math.min(r, g, b) / 255
        const l = (max + min) / 2
        const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1))
        if (s < 0.25 || l < 0.15 || l > 0.9) continue
        const clave = `${r >> 4},${g >> 4},${b >> 4}`
        const gr = grupos.get(clave) ?? { n: 0, r: 0, g: 0, b: 0 }
        grupos.set(clave, { n: gr.n + 1, r: gr.r + r, g: gr.g + g, b: gr.b + b })
      }
      const mejor = [...grupos.values()].sort((a, b) => b.n - a.n)[0]
      resolve(mejor ? aHex(mejor.r / mejor.n, mejor.g / mejor.n, mejor.b / mejor.n) : null)
    }
    img.onerror = () => resolve(null)
    img.src = src
  })
}
