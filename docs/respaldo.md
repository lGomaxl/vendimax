# Respaldo de la base de VendiMax

El plan gratis de Supabase no hace copias automáticas. El workflow `.github/workflows/respaldo.yml` saca una copia
todos los días a las 4 a. m. (hora Colombia), la cifra y la guarda 30 días como artefacto del repositorio
(GitHub → Actions → "Respaldo diario de la base" → la corrida → Artifacts). También se puede correr a mano con
"Run workflow".

Qué trae: roles, esquema (tablas, funciones, políticas) y datos de la base, incluidas las cuentas (`auth`).
Qué NO trae: las imágenes de Storage (logos y fotos de productos; los logos fijos están en `app/public/`), los secretos
de las Edge Functions ni la configuración del panel de Supabase (Auth, SMTP, plantillas de correo).

## Configurarlo (una sola vez, lo hace el usuario en su terminal)

1. Supabase → proyecto VendiMax → botón **Connect** → **Session pooler** → copiar la cadena URI y cambiar
   `[YOUR-PASSWORD]` por la contraseña de la base (si no la recuerdas: Project Settings → Database → Reset password).
2. En la carpeta del proyecto:
   ```
   gh secret set SUPABASE_DB_URL
   gh secret set RESPALDO_CLAVE
   ```
   Cada comando pide el valor y no lo deja en el historial. `RESPALDO_CLAVE` es una frase larga que inventas tú:
   **guárdala en un lugar seguro**, sin ella los respaldos no se pueden abrir.
3. GitHub → Actions → "Respaldo diario de la base" → **Run workflow** para probarlo.

## Restaurar

```
gpg -d vendimax-AAAA-MM-DD.tar.gz.gpg > respaldo.tar.gz   # pide RESPALDO_CLAVE
mkdir respaldo && tar -xzf respaldo.tar.gz -C respaldo
psql --single-transaction --variable ON_ERROR_STOP=1 \
  --file respaldo/roles.sql --file respaldo/esquema.sql \
  --command 'SET session_replication_role = replica' \
  --file respaldo/datos.sql --dbname "<cadena de la base NUEVA>"
```

Restaurar sobre un proyecto nuevo de Supabase (nunca encima del que está funcionando sin hablarlo antes).
Después: volver a poner los secretos de las Edge Functions, desplegarlas y ajustar la URL del sitio en Auth.
