import {useState,useRef,useEffect} from 'react'
import {useNegocio,useNube,usePunto,usePuntos} from '../data/store'
import {supabase} from '../data/nube'

function Agent({tenant,points}:{tenant:number;points:{id:number;nombre:string}[]}) {
  const [point,setPoint]=useState(points[0].id)
  const [question,setQuestion]=useState('')
  const [answer,setAnswer]=useState('')
  const [busy,setBusy]=useState(false)
  const pending=useRef<AbortController|null>(null)
  useEffect(()=>()=>pending.current?.abort(),[])
  async function ask(){
    if(!question.trim()||busy||!points.some(p=>p.id===point))return
    const control=new AbortController()
    pending.current=control
    setBusy(true);setAnswer('')
    try{
      const {data}=await supabase.auth.getSession()
      if(control.signal.aborted)return
      if(!data.session){setAnswer('Vuelve a iniciar sesión para consultar esta sucursal.');return}
      const response=await fetch('/api/inteligencia-agente',{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},
        body:JSON.stringify({negocio_id:tenant,punto_id:point,pregunta:question.trim(),confirmar:true}),
        signal:control.signal,
      })
      const result=await response.json() as {texto?:string;error?:string}
      if(control.signal.aborted)return
      setAnswer(response.ok&&result.texto?result.texto:result.error==='sin-clave'?'Gemini todavía no está configurado en el servidor.':result.error==='sin-resultados'?'No hay resultados publicados para esta sucursal.':'No se pudo consultar el agente. Intenta nuevamente.')
    }catch{if(!control.signal.aborted)setAnswer('No se pudo consultar el agente.')}
    finally{if(!control.signal.aborted)setBusy(false)}
  }
  return <details className="vm-agent"><summary>Consultar Inteligencia · agente</summary>
    <p className="muted pequeno">Consulta datos de tu sucursal sin cambiar nada. Al preguntar, autorizas enviar tu pregunta a Gemini; no incluyas datos personales ni claves.</p>
    <label>Sucursal <select className="campo" value={point} onChange={e=>{pending.current?.abort();setBusy(false);setAnswer('');setPoint(Number(e.target.value))}}>{points.map(p=><option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
    <form onSubmit={e=>{e.preventDefault();void ask()}}>
      <input className="campo" aria-label="Pregunta al agente" placeholder="¿Qué productos se venden más?" maxLength={600} value={question} onChange={e=>setQuestion(e.target.value)}/>
      <button className="boton primario" disabled={busy||!question.trim()}>{busy?'Consultando…':'Preguntar'}</button>
    </form>
    {answer&&<p className="vm-agent-answer" aria-live="polite">{answer}</p>}
  </details>
}
export default function AgenteInteligencia(){
  const negocio=useNegocio(),nube=useNube(),punto=usePunto(),puntos=usePuntos()
  if(!negocio||![1,12].includes(negocio.id)||nube.estado!=='listo'||nube.anonima||!nube.correo)return null
  const fijo=nube.puntosFijos[negocio.id], allowed=negocio.id===1?[1,5]:[11]
  const visibles=puntos.filter(p=>p.activo&&allowed.includes(p.id)&&(punto==null||p.id===punto)&&(fijo==null||fijo===p.id))
  if(!visibles.length)return null
  return <Agent key={JSON.stringify([nube.correo,negocio.id,visibles.map(p=>p.id)])} tenant={negocio.id} points={visibles}/>
}
