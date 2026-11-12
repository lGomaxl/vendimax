// Periodo elegido en las pantallas con fechas (Inicio, Egresos, Historial, Reportes, Cuadrar caja).
// Por defecto el mes actual en hora local; lo que se elija se recuerda mientras la pestaña esté abierta,
// así al ir a otra sección y volver no se pierde (antes volvía a octubre).
import { useState } from 'react'
import { diaLocal } from './formato'

export const hoyLocal = () => diaLocal(new Date().toISOString())
export const mesActual = () => hoyLocal().slice(0, 7)
export const finDeMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number)
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
}

const leer = (clave: string) => {
  try {
    return sessionStorage.getItem(`vendimax:periodo:${clave}`)
  } catch {
    return null
  }
}

// Como useState, pero guarda el valor en sessionStorage. Solo acepta textos con el formato esperado.
export function useRecordado(clave: 'mes' | 'desde' | 'hasta', inicial: () => string) {
  const formato = clave === 'mes' ? /^\d{4}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/
  const [valor, setValor] = useState(() => {
    const g = leer(clave)
    return g && formato.test(g) ? g : inicial()
  })
  const poner = (v: string) => {
    setValor(v)
    try {
      sessionStorage.setItem(`vendimax:periodo:${clave}`, v)
    } catch {
      // sin almacenamiento: vale solo en esta pantalla
    }
  }
  return [valor, poner] as const
}
