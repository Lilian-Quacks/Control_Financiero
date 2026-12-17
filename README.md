# Sistema Web de Control Financiero y Cuotas de Asociación (ISC)

Proyecto adaptado 100 % a tu esquema de SQL Server (`usuarios`, `cargos`, `pagos`, `detalle_pagos`, `egresos`, `cortes_caja`) y a tu paleta de diseño (`#F8F4EE`, `#EBE3EF`, `#F1E2E8`, `#8E6FA3`, `#6E5184`).

## Configuración en 3 pasos

1. **Base de datos en SQL Server:**
   - Crea tu base de datos en SSMS (por ejemplo `control_asociacion_isc`) y ejecuta el script que ya tienes (también incluido en `database/schema.sql`).
2. **Archivo `.env`:**
   - Edita `.env` con tus credenciales locales:
     ```env
     DB_SERVER=PERLA
     DB_NAME=control_asociacion_isc
     DB_USER=sa
     DB_PASSWORD=TuPasswordSQLServer
     ```
3. **Arrancar servidor:**
   ```bash
   npm install
   npm start
   ```
   - Abre `http://localhost:3000`.
   - **Usuario administrador inicial:** `perla.ramirez@asociacion.org` · **Contraseña:** `Judith006.`

## Abrir con Live Server en VS Code

1. Deja el backend ejecutándose con `npm start` y asegúrate de que SQL Server esté disponible.
2. En VS Code, abre `public/index.html` con **Open with Live Server**.
3. La página puede servirse desde el puerto de Live Server (normalmente `5500`); las solicitudes de datos se conectan al backend en `http://localhost:3000`.
