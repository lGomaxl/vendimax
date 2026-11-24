# VendiMax · Aplicación web

Este directorio contiene el frontend React/TypeScript, el Cloudflare Worker y las migraciones/funciones Supabase.

**El documento fuente de verdad es el [README de la raíz](../README.md).** Consúltalo primero: describe módulos, diagramas, flujos, tecnologías, configuración, pruebas, limitaciones del piloto y prioridades.

## Ejecutar localmente

```bash
npm ci
npm run dev
npm run build
npm run lint
```

El directorio `src/paginas/` contiene las pantallas; `src/componentes/` las piezas visuales; `src/data/` el estado, tipado y conexión; `worker/index.ts` los endpoints; `supabase/migrations/` el esquema y RLS. **No desplegar ni activar cron sin aprobación.**

Para trabajar en Intelligence, empezar por `src/paginas/Inteligencia.tsx`, `src/componentes/PronosticoPiloto.tsx`, `src/componentes/HoraCaliente.tsx`, `src/componentes/AgenteInteligencia.tsx` y las pruebas de `tests/intelligence/`. El chat de Ayuda permanece aparte en `src/componentes/Ayuda.tsx`.
