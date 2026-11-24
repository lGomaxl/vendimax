/** Pure, tenant-agnostic question router; never sees business data or credentials. */
export const TEMAS = ['demanda','productos','inventario','asociaciones','calidad','resumen','recomendaciones','fuera'] as const
export type Tema = typeof TEMAS[number]
const normalizar = (s:string) => s.toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9\s]/g,' ').replace(/\s+/g,' ').trim()

/** An explicit meaning is more authoritative than a single model-generated label. */
export function temaExplicito(pregunta:string): Tema | null {
  const q=normalizar(pregunta)
  if (/junt|conjunt|combin|combo|asoci|coocurr|pareja|lift|soporte|confianza de la regla|venta cruzada|cross sell|complementari|se llevan con/.test(q)) return 'asociaciones'
  if (/inventario|insumo|stock|faltant|abastec|ingrediente|existencia|reabastec|mercancia|compras de insumos/.test(q)) return 'inventario'
  if (/confiab|calidad de datos?|fiabil|limitacion|precision|muestra|evidencia|puedo confiar/.test(q)) return 'calidad'
  if (/productos?|articulos?|sku|mas vendido|mas se vende|ranking|top de ventas/.test(q)) return 'productos'
  if (/pronost|pedidos por dia|cuantos pedidos|demanda|proximos pedidos|venta diaria|volumen de ventas|para manana/.test(q)) return 'demanda'
  if (/recomiend|recomend|sugerenc|oportunidad|estrategia|conviene|prioriz|que debo hacer|que hago|mejorar|promocion|que deberia revisar hoy|que revisar hoy/.test(q)) return 'recomendaciones'
  if (/resumen|analisis general|como vamos|como va el negocio|panorama|que paso hoy/.test(q)) return 'resumen'
  return null
}

export function resolverTema(pregunta:string, salidaGemini:unknown): {tema:Tema;fuente:'explicita'|'gemini'|'respaldo'} {
  const elegida=temaExplicito(pregunta)
  if(elegida) return {tema:elegida,fuente:'explicita'}
  const propuesta=typeof salidaGemini==='string'?normalizar(salidaGemini):''
  if((TEMAS as readonly string[]).includes(propuesta))return {tema:propuesta as Tema,fuente:'gemini'}
  return {tema:'fuera',fuente:'respaldo'}
}
