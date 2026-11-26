// Invitación por correo al dueño de un restaurante (solo el equipo de VendiMax: plataforma o completo).
// La app llama con el JWT de quien invita: {"negocio": id, "correo": "..."}
//   - Si el correo no tiene cuenta: Supabase le manda el correo de invitación (plantilla "Invite user" de Auth);
//     al abrirlo llega a /entrar?invitacion=1 con sesión, crea su contraseña y entra a su negocio.
//   - Si ya tiene cuenta: queda como dueño del negocio de una vez y entra con su contraseña de siempre.
// Se despliega con --no-verify-jwt (el JWT se valida aquí con invitacion_permiso).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'

const URL_SB = Deno.env.get('SUPABASE_URL')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!
const SITIO = 'https://vendimax.andresgomax0411.workers.dev'
const db = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

const CORS = {
  'Access-Control-Allow-Origin': SITIO,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
}
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const fallo = (error: string, status = 400) => json({ error }, status)
const CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  if (req.method !== 'POST') return fallo('Método no permitido', 405)
  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return fallo('Inicia sesión', 401)

  let cuerpo: { negocio?: unknown; correo?: unknown }
  try {
    cuerpo = await req.json()
  } catch {
    return fallo('Datos inválidos')
  }
  const negocio = Number(cuerpo.negocio)
  const correo = String(cuerpo.correo ?? '').trim().toLowerCase()
  if (!Number.isInteger(negocio) || negocio <= 0) return fallo('Falta el negocio')
  if (!CORREO.test(correo) || correo.length > 254) return fallo('Ese correo no es válido')

  // Permiso con la sesión de quien invita (RLS y es_admin deciden)
  const comoUsuario = createClient(URL_SB, ANON, {
    auth: { persistSession: false },
    global: { headers: { Authorization: auth } },
  })
  const { data: quien } = await comoUsuario.auth.getUser()
  if (!quien?.user) return fallo('Inicia sesión', 401)
  const permiso = await comoUsuario.rpc('invitacion_permiso', { p_negocio: negocio })
  if (permiso.error) return fallo(permiso.error.message, permiso.error.code === '42501' ? 403 : 400)
  const nombre = String(permiso.data)

  // Cuenta nueva → correo de invitación. Si ya existe, Supabase responde que el correo ya está registrado.
  const inv = await db.auth.admin.inviteUserByEmail(correo, {
    redirectTo: `${SITIO}/entrar?invitacion=1`,
    data: { negocio: nombre },
  })
  const yaExiste = inv.error && /already|registered|exists/i.test(inv.error.message)
  if (inv.error && !yaExiste) {
    console.error('invitar', inv.error.message)
    if (/rate|limit/i.test(inv.error.message)) return fallo('Se mandaron muchos correos seguidos. Prueba en unos minutos.', 429)
    return fallo('No se pudo mandar el correo de invitación. Revisa el correo o el SMTP de Supabase.', 502)
  }

  const r = await db.rpc('invitacion_agregar_dueno', {
    p_negocio: negocio,
    p_correo: correo,
    p_invitado_por: quien.user.id,
  })
  if (r.error) return fallo(r.error.message)
  // invitado = le llegó el correo; agregado = ya tenía cuenta y ahora es dueño; ya-era-miembro = no cambió nada
  return json({ resultado: yaExiste ? r.data : 'invitado' })
})
