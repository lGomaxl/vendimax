const query = {
  select: () => query,
  eq: () => query,
  in: async () => ({ data: await (await fetch('/qa-rows')).json(), error: null }),
}

export const supabase = {
  auth: { getSession: async () => ({ data: { session: { access_token: 'fixture' } } }) },
  from: () => query,
}
