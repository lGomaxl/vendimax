// Conexión con Supabase (la base de datos en la nube) para el sistema con sesión.
// La página pública del QR no usa este cliente (data/publico.ts llama directo, para no descargar la librería).
import { createClient } from '@supabase/supabase-js'
import { SUPABASE_LLAVE, SUPABASE_URL } from './conexion'

export const supabase = createClient(SUPABASE_URL, SUPABASE_LLAVE)
