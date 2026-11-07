export type Tema = 'claro' | 'oscuro'

// El tema vive en <html data-tema="oscuro">; sin atributo = claro.
export function aplicarTema(tema: Tema) {
  if (tema === 'oscuro') document.documentElement.dataset.tema = 'oscuro'
  else delete document.documentElement.dataset.tema
}
