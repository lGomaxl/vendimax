import { test } from 'node:test'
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
