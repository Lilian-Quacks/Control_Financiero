require('dotenv').config();
const sql = require('mssql');

let poolPromise;

function parseBoolean(value, defaultValue = false) {
  if (value === undefined || value === '') {
    return defaultValue;
  }
  return ['true', '1', 'yes', 'si', 'sí'].includes(
    String(value).trim().toLowerCase()
  );
}

async function getPool() {
  if (!poolPromise) {
    const encrypt = parseBoolean(process.env.DB_ENCRYPT, false);

    if (
      !process.env.DB_SERVER ||
      !process.env.DB_NAME ||
      !process.env.DB_USER ||
      !process.env.DB_PASSWORD
    ) {
      throw new Error(
        'Faltan variables de conexion SQL Server: DB_SERVER, DB_NAME, DB_USER y DB_PASSWORD.'
      );
    }

    const rawServer = String(process.env.DB_SERVER).trim();
    const hasInstance = rawServer.includes('\\');
    const [serverHost, instanceName] = hasInstance ? rawServer.split('\\') : [rawServer, undefined];

    const config = {
      server: serverHost,
      database: process.env.DB_NAME,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      options: {
        encrypt,
        trustServerCertificate: true,
        ...(instanceName ? { instanceName } : {})
      },
      pool: {
        max: 10,
        min: 0,
        idleTimeoutMillis: 30000
      }
    };

    if (!instanceName && process.env.DB_PORT) {
      config.port = Number(process.env.DB_PORT);
    }

    poolPromise = sql.connect(config);
  }

  try {
    return await poolPromise;
  } catch (error) {
    poolPromise = undefined;
    throw error;
  }
}

module.exports = {
  sql,
  getPool
};
