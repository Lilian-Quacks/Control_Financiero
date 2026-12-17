const express = require('express');
const { sql, getPool } = require('../config/db');
const authMiddleware = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/rbacMiddleware');

const router = express.Router();

router.use(authMiddleware, authorizeRoles('ADMIN'));

router.get('/', async (req, res) => {
  const { id_usuario, estatus } = req.query;

  try {
    const pool = await getPool();
    const request = pool.request();

    let query = `
      SELECT
        c.id_cargo,
        c.id_usuario,
        u.numero_socio,
        u.nombre_completo,
        c.tipo_cargo,
        c.concepto,
        c.periodo_mes,
        c.periodo_anio,
        c.monto_total,
        c.monto_pagado,
        c.saldo_pendiente,
        c.estatus,
        c.fecha_emision,
        c.fecha_vencimiento
      FROM cargos c
      INNER JOIN usuarios u ON u.id_usuario = c.id_usuario
      WHERE 1 = 1
    `;

    if (id_usuario) {
      request.input('id_usuario', sql.Int, Number(id_usuario));
      query += ' AND c.id_usuario = @id_usuario';
    }

    if (estatus) {
      request.input('estatus', sql.VarChar(15), estatus);
      query += ' AND c.estatus = @estatus';
    }

    query += ' ORDER BY c.fecha_emision DESC, c.id_cargo DESC';

    const result = await request.query(query);
    return res.json(result.recordset);
  } catch (err) {
    console.error('Error en GET /api/cargos:', err);
    return res.status(500).json({ error: 'Error al consultar cargos.' });
  }
});

router.post('/mensuales', async (req, res) => {
  const { periodo_mes, periodo_anio, concepto, fecha_emision, fecha_vencimiento } = req.body;

  const mes = Number(periodo_mes);
  const anio = Number(periodo_anio);

  if (!Number.isInteger(mes) || mes < 1 || mes > 12 || !Number.isInteger(anio) || anio < 2000) {
    return res.status(400).json({
      error: 'Debes enviar periodo_mes (1-12) y periodo_anio válidos.'
    });
  }

  try {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('periodo_mes', sql.TinyInt, mes)
      .input('periodo_anio', sql.SmallInt, anio)
      .input('concepto', sql.VarChar(150), concepto || `Cuota Ordinaria ${mes}/${anio}`)
      .input('fecha_emision', sql.Date, fecha_emision || null)
      .input('fecha_vencimiento', sql.Date, fecha_vencimiento || null)
      .query(`
        INSERT INTO cargos (
          id_usuario,
          tipo_cargo,
          concepto,
          periodo_mes,
          periodo_anio,
          monto_total,
          monto_pagado,
          saldo_pendiente,
          estatus,
          fecha_emision,
          fecha_vencimiento
        )
        OUTPUT INSERTED.id_cargo, INSERTED.id_usuario, INSERTED.monto_total
        SELECT
          u.id_usuario,
          'CUOTA_MENSUAL',
          @concepto,
          @periodo_mes,
          @periodo_anio,
          u.cuota_mensual_base,
          0.00,
          u.cuota_mensual_base,
          'PENDIENTE',
          COALESCE(@fecha_emision, CAST(GETDATE() AS DATE)),
          @fecha_vencimiento
        FROM usuarios u
        WHERE u.rol = 'MIEMBRO'
          AND u.activo = 1
          AND u.cuota_mensual_base > 0
          AND NOT EXISTS (
            SELECT 1
            FROM cargos c
            WHERE c.id_usuario = u.id_usuario
              AND c.tipo_cargo = 'CUOTA_MENSUAL'
              AND c.periodo_mes = @periodo_mes
              AND c.periodo_anio = @periodo_anio
          )
      `);

    return res.status(201).json({
      mensaje: 'Cuotas mensuales procesadas.',
      cargos_creados: result.recordset.length,
      detalle: result.recordset
    });
  } catch (err) {
    console.error('Error en POST /api/cargos/mensuales:', err);
    return res.status(500).json({ error: 'Error al generar cuotas mensuales.' });
  }
});

router.post('/extraordinarios', async (req, res) => {
  const { id_usuario, aplicar_a_todos, concepto, monto_total, fecha_emision, fecha_vencimiento } = req.body;
  const monto = Number(monto_total);

  if (!concepto || Number.isNaN(monto) || monto <= 0) {
    return res.status(400).json({
      error: 'Debes enviar un concepto y un monto_total mayor a 0.'
    });
  }

  if (!aplicar_a_todos && !id_usuario) {
    return res.status(400).json({
      error: 'Especifica id_usuario o envía aplicar_a_todos: true.'
    });
  }

  try {
    const pool = await getPool();
    const request = pool
      .request()
      .input('concepto', sql.VarChar(150), concepto.trim())
      .input('monto_total', sql.Decimal(10, 2), monto)
      .input('fecha_emision', sql.Date, fecha_emision || null)
      .input('fecha_vencimiento', sql.Date, fecha_vencimiento || null);

    let query;
    if (aplicar_a_todos) {
      query = `
        INSERT INTO cargos (
          id_usuario,
          tipo_cargo,
          concepto,
          monto_total,
          monto_pagado,
          saldo_pendiente,
          estatus,
          fecha_emision,
          fecha_vencimiento
        )
        OUTPUT INSERTED.id_cargo, INSERTED.id_usuario, INSERTED.monto_total
        SELECT
          u.id_usuario,
          'EXTRAORDINARIO',
          @concepto,
          @monto_total,
          0.00,
          @monto_total,
          'PENDIENTE',
          COALESCE(@fecha_emision, CAST(GETDATE() AS DATE)),
          @fecha_vencimiento
        FROM usuarios u
        WHERE u.rol = 'MIEMBRO' AND u.activo = 1
      `;
    } else {
      request.input('id_usuario', sql.Int, Number(id_usuario));
      query = `
        INSERT INTO cargos (
          id_usuario,
          tipo_cargo,
          concepto,
          monto_total,
          monto_pagado,
          saldo_pendiente,
          estatus,
          fecha_emision,
          fecha_vencimiento
        )
        OUTPUT INSERTED.id_cargo, INSERTED.id_usuario, INSERTED.monto_total
        VALUES (
          @id_usuario,
          'EXTRAORDINARIO',
          @concepto,
          @monto_total,
          0.00,
          @monto_total,
          'PENDIENTE',
          COALESCE(@fecha_emision, CAST(GETDATE() AS DATE)),
          @fecha_vencimiento
        )
      `;
    }

    const result = await request.query(query);
    return res.status(201).json({
      mensaje: 'Cargo extraordinario registrado.',
      cargos_creados: result.recordset.length,
      detalle: result.recordset
    });
  } catch (err) {
    console.error('Error en POST /api/cargos/extraordinarios:', err);
    return res.status(500).json({ error: 'Error al registrar cargo extraordinario.' });
  }
});

module.exports = router;
