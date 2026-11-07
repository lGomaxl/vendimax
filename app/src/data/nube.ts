// Conexión con Supabase (la base de datos en la nube).
// La llave publicable está hecha para ir en la app: lo que cada quien puede ver o cambiar lo deciden las reglas (RLS)
// de supabase/migrations. La llave secreta NUNCA va aquí.
import { createClient } from '@supabase/supabase-js'

export const supabase = createClient(
  'https://gkrphmtkaavjyimfzvbd.supabase.co',
  'sb_publishable_qxEKOH9iZj9Rtr9bHp7c0A_KeKIGG_i',
)
