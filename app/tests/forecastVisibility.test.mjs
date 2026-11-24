import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { coincideAlcance, esPronosticoVigente } from '../src/data/forecastVisibility.ts'
const run = { negocio_id: 1, punto_id: 5, research_only: false, fecha_origen: '2026-11-23', ultima_venta: '2026-11-22' }
test('rejects different tenant even when point matches', () => {
  assert.equal(coincideAlcance(run, 12, [5]), false)
  assert.equal(coincideAlcance(run, 1, [1]), false)
  assert.equal(coincideAlcance(run, 1, [5]), true)
})
test('rejects research runs', () => {
  assert.equal(coincideAlcance({...run, research_only:true}, 1, [5]), false)
  assert.equal(esPronosticoVigente({...run, research_only:true}, '2026-11-23'), false)
})
test('fresh execution cannot revive old sales', () => {
  assert.equal(esPronosticoVigente({...run, ultima_venta:'2026-11-15'}, '2026-11-23'), false)
  assert.equal(esPronosticoVigente(run, '2026-11-23'), true)
  assert.equal(esPronosticoVigente(run, '2026-11-30'), false)
  assert.equal(esPronosticoVigente({...run, ultima_venta:'2026-11-24'}, '2026-11-23'), false)
  assert.equal(esPronosticoVigente({...run, fecha_origen:'invalid'}, '2026-11-23'), false)
})

test('el corte local y la vigencia son iguales para la tarjeta y el agente', async () => {
  const { diaOperativo, snapshotVigente } = await import('../src/data/forecastVisibility.ts')
  const now = new Date('2026-11-24T11:30:00Z')
  assert.equal(diaOperativo('America/Bogota', now), '2026-11-24')
  assert.equal(diaOperativo('America/Mexico_City', now), '2026-11-23')
  const row = { local_day: '2026-11-24', generated_at: now.toISOString(), last_day: '2026-11-22', research_only: false }
  assert.equal(snapshotVigente(row, row.local_day, now), true)
  for (const override of [{ local_day: '2026-11-23' }, { research_only: true }, { last_day: null },
    { last_day: '2026-10-31' }, { generated_at: '2026-11-23T11:30:00Z' }]) {
    assert.equal(snapshotVigente({ ...row, ...override }, row.local_day, now), false)
  }
})

test('el Worker bloquea redirects sin soportar y no filtra JWT o Gemini a otros hosts', () => {
  const src = readFileSync(new URL('../worker/index.ts', import.meta.url), 'utf8')
  // El modo "error" del Fetch estándar lanza TypeError en workerd incluso antes de enviar la petición.
  const codigo = src.split('\n').filter(linea => !linea.trimStart().startsWith('//')).join('\n')
  assert.doesNotMatch(codigo, /redirect:\s*['"]error['"]/)
  assert.match(codigo, /auth\/v1\/user[^\n]*redirect:\s*['"]manual['"]/)
  assert.match(codigo, /rest\/v1\/intelligence_snapshot[\s\S]*?const result=await fetch\(query,\{headers,redirect:\s*['"]manual['"]/)
  assert.match(codigo, /fetch\(GEMINI_URL\(model\)[\s\S]*?redirect:\s*['"]manual['"]/)
})

test('preguntas de compras conjuntas no se confunden con los productos más vendidos', async () => {
  const { resolverTema } = await import('../worker/agentIntent.ts')
  for(const pregunta of [
    '¿Qué artículos suelen comprarse en conjunto?',
    'qué productos se compran juntos',
    '¿Qué combos puedo recomendar?',
    '¿Cuáles son las asociaciones con mayor lift?',
  ]) {
    assert.equal(resolverTema(pregunta,'productos').tema,'asociaciones')
    assert.equal(resolverTema(pregunta,'productos').fuente,'explicita')
  }
  assert.equal(resolverTema('¿Qué productos se venden más?','asociaciones').tema,'productos')
  assert.equal(resolverTema('¿Qué debería revisar hoy?','productos').tema,'recomendaciones')
  assert.equal(resolverTema('Explica mi situación','inventario').tema,'inventario')
  assert.equal(resolverTema('Cuéntame un chiste','datos inventados').tema,'fuera')
})

test('Gemini narrative protects SKU names, dates and counts and restores only authorized tags', async () => {
  const { protegerEvidencias, protegerPregunta, restaurarRespuesta } = await import('../worker/agentNarrative.ts')
  const facts=['Coca-Cola 400 ml + Hawaiana: 23 compras conjuntas, lift 1.65.',
    'Promedio histórico: 12.5 pedidos por jornada.',
    'Corte: 2026-11-23.']
  const e=protegerEvidencias(facts,['Coca-Cola 400 ml','Hawaiana'])
  assert.ok(e.cantidad>=7)
  assert.ok(!e.texto.includes('Hawaiana'))
  assert.ok(!e.texto.includes('Coca-Cola'))
  assert.ok(!e.texto.includes('23'))
  assert.ok(!e.texto.includes('1.65'))
  const valor=e.texto.match(/\[\[VM_V\d+\]\]/)?.[0]
  assert.ok(valor)
  const texto='En el historial aparecen juntos [[VM_N1]] y [[VM_N2]], en '+valor+' pedidos. Es exploratorio, no una garantía.'
  const real=restaurarRespuesta(texto,e)
  assert.ok(real?.includes('Coca-Cola 400 ml'))
  assert.ok(real?.includes('Hawaiana'))
  assert.ok(real?.includes('23 pedidos'))
  assert.equal(restaurarRespuesta('Se vendieron 999 pedidos inventados [[VM_N1]].',e),null)
  assert.equal(restaurarRespuesta('Podrías usar [[VM_N999]] con cautela.',e),null)
  assert.equal(restaurarRespuesta('Puedes usar esta respuesta sin evidencias.',e),null)
  assert.ok(!protegerPregunta('¿Cómo va Hawaiana, 200 pedidos?',['Hawaiana']).includes('Hawaiana'))
})

test('Inteligencia aparece al lado de Inicio, sin duplicar el módulo', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const menu = app.slice(app.indexOf('const modulos:'), app.indexOf('// El encargado de un punto'))
  const inicio = menu.indexOf("{ nombre: 'Inicio', ruta: ''")
  const inteligencia = menu.indexOf("{ nombre: 'Inteligencia', ruta: 'inteligencia'")
  const ventas = menu.indexOf("{ nombre: 'Ventas', ruta: 'ventas'")
  assert.ok(inicio >= 0 && inicio < inteligencia && inteligencia < ventas)
  assert.equal(menu.split("ruta: 'inteligencia'").length - 1, 1)
})
