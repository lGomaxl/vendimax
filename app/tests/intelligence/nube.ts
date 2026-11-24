// Supabase simulado con filtro de punto para probar cambio de sucursal con RLS.
const query = {
  select: () => query,
  eq: () => query,
  in: async (campo: string, ids: number[]) => {
    const filas = await (await fetch('/qa-rows')).json() as { punto_id: number }[]
    return { data: campo === 'punto_id' ? filas.filter(x => ids.includes(x.punto_id)) : filas, error: null }
  },
}

export const supabase = {
  auth: { getSession: async () => ({ data: { session: { access_token: 'fixture' } } }) },
  from: () => query,
}
