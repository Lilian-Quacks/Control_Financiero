const path = require('path');
const express = require('express');
const cors = require('cors');
require('dotenv').config();

const { getPool } = require('./config/db');
const authRoutes = require('./routes/auth.routes');
const cargosRoutes = require('./routes/cargos.routes');
const pagosRoutes = require('./routes/pagos.routes');
const egresosRoutes = require('./routes/egresos.routes');
const socioRoutes = require('./routes/socio.routes');
const usuariosRoutes = require('./routes/usuarios.routes');

const app = express();
const PORT = Number(process.env.PORT || 3000);

const corsOrigin = process.env.CORS_ORIGIN;
app.use(
  cors({
    origin: !corsOrigin || corsOrigin === '*'
      ? true
      : (origin, callback) => {
          const esLiveServerLocal = /^http:\/\/(localhost|127\.0\.0\.1):55\d{2}$/.test(origin || '');
          if (!origin || origin === corsOrigin || esLiveServerLocal) {
            return callback(null, true);
          }
          return callback(new Error('Origen no permitido por CORS.'));
        }
  })
);
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

app.get('/api/health', async (req, res) => {
  try {
    await getPool();
    return res.json({ status: 'ok', database: 'connected' });
  } catch (err) {
    console.error('Error en /api/health:', err);
    return res.status(500).json({ status: 'error', database: 'disconnected' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/cargos', cargosRoutes);
app.use('/api/pagos', pagosRoutes);
app.use('/api/egresos', egresosRoutes);
app.use('/api/socio', socioRoutes);
app.use('/api/usuarios', usuariosRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada.' });
});

app.listen(PORT, () => {
  console.log(`Servidor ejecutándose en http://localhost:${PORT}`);
});
