/**
 * El Worker sólo envía a Gemini evidencias anonimizadas.
 * Los valores reales se restauran en el servidor tras validar la redacción.
 */
export type EvidenciaProtegida = { texto: string; valores: Record<string,string>; cantidad: number }
const TOKEN = /\[\[VM_(?:N|V)\d+\]\]/g
const esc=(x:string)=>x.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&')

export function protegerPregunta(pregunta:string,nombres:string[]):string {
  let t=pregunta.slice(0,600)
  for(const nombre of [...new Set(nombres.filter(n=>n.length>2))].sort((a,b)=>b.length-a.length)){
    t=t.replace(new RegExp(esc(nombre),'gi'),'[artículo]')
  }
  return t.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[contacto]')
    .replace(/\+?\d[\d(). \-]{6,}\d/g,'[dato]')
    .replace(/\d+(?:[.,]\d+)*/g,'[cifra]')
}

export function protegerEvidencias(frases:string[],nombres:string[]):EvidenciaProtegida {
  let t=frases.slice(0,12).map(x=>x.slice(0,900)).join('\n')
  const valores:Record<string,string>={}
  let nom=0,num=0
  for(const nombre of [...new Set(nombres.filter(n=>n.length>2))].sort((a,b)=>b.length-a.length)){
    if(!t.toLowerCase().includes(nombre.toLowerCase()))continue
    const etiqueta='[[VM_N'+(++nom)+']]'
    valores[etiqueta]=nombre
    t=t.replace(new RegExp(esc(nombre),'gi'),etiqueta)
  }
  // Sólo valores del informe pueden convertirse en números de la respuesta.
  t=t.replace(/(?<![A-Za-z_])\d+(?:[.,]\d+)*/g,(v)=>{
    const etiqueta='[[VM_V'+(++num)+']]'
    valores[etiqueta]=v
    return etiqueta
  })
  return {texto:t,valores,cantidad:Object.keys(valores).length}
}

export function restaurarRespuesta(texto:string,evidencia:EvidenciaProtegida):string|null {
  if(typeof texto!=='string'||texto.length<25||texto.length>1900)return null
  const tokens=texto.match(/\[\[[^\]]+\]\]/g)??[]
  if(tokens.some(t=>!(t in evidencia.valores)))return null
  if(evidencia.cantidad && !tokens.length)return null
  const limpio=texto.replace(TOKEN,'')
  if(/\d/.test(limpio))return null
  if(/https?:\/\/|www\.|@\w+|garantizad|aseguramos|compra ya|obligatoriamente/i.test(limpio))return null
  let salida=texto
  for(const [etiqueta,valor] of Object.entries(evidencia.valores)){
    salida=salida.replaceAll(etiqueta,valor)
  }
  if(/\[\[VM_/.test(salida))return null
  return salida.trim()
}
