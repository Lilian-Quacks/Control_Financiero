const express = require('express');
const { sql, getPool } = require('../config/db');
const authMiddleware = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/rbacMiddleware');

const router = express.Router();

router.use(authMiddleware, authorizeRoles('ADMIN'));

async function consultarMovimientosCorte(pool, fechaInicio, fechaFin) {
  const [ingresosResult, egresosResult] = await Promise.all([
    pool
      .request()
      .input('fechaInicio', sql.Date, fechaInicio)
      .input('fechaFin', sql.Date, fechaFin)
      .query(`
        SELECT
          p.id_pago,
          p.fecha_pago,
          p.monto_total_recibido,
          p.metodo_pago,
          p.referencia,
          u.nombre_completo AS socio
        FROM pagos p
        INNER JOIN usuarios u ON u.id_usuario = p.id_usuario
        WHERE p.fecha_pago >= CAST(@fechaInicio AS DATETIME)
          AND p.fecha_pago < DATEADD(DAY, 1, CAST(@fechaFin AS DATETIME))
        ORDER BY p.fecha_pago ASC
      `),
    pool
      .request()
      .input('fechaInicio', sql.Date, fechaInicio)
      .input('fechaFin', sql.Date, fechaFin)
      .query(`
        SELECT
          e.id_egreso,
          e.fecha_egreso,
          e.concepto,
          e.categoria,
          e.monto,
          e.comprobante_ref
        FROM egresos e
        WHERE e.fecha_egreso >= CAST(@fechaInicio AS DATETIME)
          AND e.fecha_egreso < DATEADD(DAY, 1, CAST(@fechaFin AS DATETIME))
        ORDER BY e.fecha_egreso ASC
      `)
  ]);
  return {
    ingresos: ingresosResult.recordset,
    egresos: egresosResult.recordset
  };
}

router.get('/', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        e.id_egreso,
        e.concepto,
        e.categoria,
        e.monto,
        e.fecha_egreso,
        e.comprobante_ref,
        u.nombre_completo AS registrado_por_nombre
      FROM egresos e
      INNER JOIN usuarios u ON u.id_usuario = e.registrado_por
      ORDER BY e.fecha_egreso DESC, e.id_egreso DESC
    `);

    return res.json(result.recordset);
  } catch (err) {
    console.error('Error en GET /api/egresos:', err);
    return res.status(500).json({ error: 'Error al consultar egresos.' });
  }
});

router.post('/', async (req, res) => {
  const { concepto, categoria, monto, fecha_egreso, comprobante_ref } = req.body;
  const valorMonto = Number(monto);

  if (!concepto || !categoria || Number.isNaN(valorMonto) || valorMonto <= 0) {
    return res.status(400).json({
      error: 'Debes enviar concepto, categoria y un monto mayor a 0.'
    });
  }

  try {
    const pool = await getPool();
    const request = pool
      .request()
      .input('registrado_por', sql.Int, Number(req.user.id_usuario))
      .input('concepto', sql.VarChar(150), concepto.trim())
      .input('categoria', sql.VarChar(60), categoria.trim())
      .input('monto', sql.Decimal(10, 2), valorMonto)
      .input('comprobante_ref', sql.VarChar(100), comprobante_ref ? comprobante_ref.trim() : null);

    if (fecha_egreso) {
      request.input('fecha_egreso', sql.DateTime, new Date(fecha_egreso));
    }

    const result = await request.query(`
      INSERT INTO egresos (registrado_por, concepto, categoria, monto, fecha_egreso, comprobante_ref)
      OUTPUT INSERTED.id_egreso, INSERTED.concepto, INSERTED.monto, INSERTED.fecha_egreso
      VALUES (
        @registrado_por,
        @concepto,
        @categoria,
        @monto,
        ${fecha_egreso ? '@fecha_egreso' : 'GETDATE()'},
        @comprobante_ref
      )
    `);

    return res.status(201).json({
      mensaje: 'Egreso registrado correctamente.',
      egreso: result.recordset[0]
    });
  } catch (err) {
    console.error('Error en POST /api/egresos:', err);
    return res.status(500).json({ error: 'Error al registrar el egreso.' });
  }
});

router.get('/resumen', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        ISNULL((SELECT SUM(monto_total_recibido) FROM pagos), 0) AS total_recaudado,
        ISNULL((SELECT SUM(monto) FROM egresos), 0) AS total_gastado,
        ISNULL((SELECT SUM(monto_total_recibido) FROM pagos), 0) -
        ISNULL((SELECT SUM(monto) FROM egresos), 0) AS saldo_neto_disponible
    `);

    return res.json(result.recordset[0]);
  } catch (err) {
    console.error('Error en GET /api/egresos/resumen:', err);
    return res.status(500).json({ error: 'Error al calcular el resumen financiero.' });
  }
});

router.get('/cortes-historial', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        c.id_corte,
        c.fecha_inicio,
        c.fecha_fin,
        c.saldo_inicial,
        c.total_ingresos,
        c.total_egresos,
        c.balance_neto,
        c.saldo_final,
        c.fecha_ejecucion,
        u.nombre_completo AS ejecutado_por_nombre
      FROM cortes_caja c
      INNER JOIN usuarios u ON u.id_usuario = c.ejecutado_por
      ORDER BY c.id_corte ASC
    `);
    return res.json(result.recordset);
  } catch (err) {
    console.error('Error en GET /api/egresos/cortes-historial:', err);
    return res.status(500).json({ error: 'Error al consultar historial de cortes de caja.' });
  }
});

router.get('/corte-caja', async (req, res) => {
  const { fechaInicio, fechaFin, guardar } = req.query;

  if (!fechaInicio || !fechaFin) {
    return res.status(400).json({
      error: 'Debes enviar fechaInicio y fechaFin en formato YYYY-MM-DD.'
    });
  }

  try {
    const pool = await getPool();

    const resumenResult = await pool
      .request()
      .input('fechaInicio', sql.Date, fechaInicio)
      .input('fechaFin', sql.Date, fechaFin)
      .query(`
        WITH Calculo AS (
          SELECT
            ISNULL((SELECT SUM(monto_total_recibido) FROM pagos WHERE fecha_pago < CAST(@fechaInicio AS DATETIME)), 0) -
            ISNULL((SELECT SUM(monto) FROM egresos WHERE fecha_egreso < CAST(@fechaInicio AS DATETIME)), 0) AS saldo_inicial,

            ISNULL((SELECT SUM(monto_total_recibido) FROM pagos
                    WHERE fecha_pago >= CAST(@fechaInicio AS DATETIME)
                      AND fecha_pago < DATEADD(DAY, 1, CAST(@fechaFin AS DATETIME))), 0) AS ingresos_periodo,

            ISNULL((SELECT SUM(monto) FROM egresos
                    WHERE fecha_egreso >= CAST(@fechaInicio AS DATETIME)
                      AND fecha_egreso < DATEADD(DAY, 1, CAST(@fechaFin AS DATETIME))), 0) AS egresos_periodo
        )
        SELECT
          saldo_inicial,
          ingresos_periodo,
          egresos_periodo,
          (ingresos_periodo - egresos_periodo) AS flujo_neto_periodo,
          (saldo_inicial + ingresos_periodo - egresos_periodo) AS saldo_final_caja
        FROM Calculo
      `);

    const resumen = resumenResult.recordset[0];

    if (guardar === 'true' || guardar === '1') {
      await pool
        .request()
        .input('ejecutado_por', sql.Int, Number(req.user.id_usuario))
        .input('fecha_inicio', sql.Date, fechaInicio)
        .input('fecha_fin', sql.Date, fechaFin)
        .input('saldo_inicial', sql.Decimal(10, 2), resumen.saldo_inicial)
        .input('total_ingresos', sql.Decimal(10, 2), resumen.ingresos_periodo)
        .input('total_egresos', sql.Decimal(10, 2), resumen.egresos_periodo)
        .input('balance_neto', sql.Decimal(10, 2), resumen.flujo_neto_periodo)
        .input('saldo_final', sql.Decimal(10, 2), resumen.saldo_final_caja)
        .query(`
          INSERT INTO cortes_caja (
            ejecutado_por,
            fecha_inicio,
            fecha_fin,
            saldo_inicial,
            total_ingresos,
            total_egresos,
            balance_neto,
            saldo_final
          )
          VALUES (
            @ejecutado_por,
            @fecha_inicio,
            @fecha_fin,
            @saldo_inicial,
            @total_ingresos,
            @total_egresos,
            @balance_neto,
            @saldo_final
          )
        `);
    }

    const movimientos = await consultarMovimientosCorte(pool, fechaInicio, fechaFin);

    return res.json({
      rango: { fechaInicio, fechaFin },
      resumen,
      ...movimientos
    });
  } catch (err) {
    console.error('Error en GET /api/egresos/corte-caja:', err);
    return res.status(500).json({ error: 'Error al generar el corte de caja.' });
  }
});

module.exports = router;
