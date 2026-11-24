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
