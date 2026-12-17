const express = require('express');
const { sql, getPool } = require('../config/db');
const authMiddleware = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/rbacMiddleware');

const router = express.Router();

router.use(authMiddleware, authorizeRoles('MIEMBRO'));

router.get('/estado-cuenta', async (req, res) => {
  const idUsuarioToken = Number(req.user.id_usuario);

  try {
    const pool = await getPool();

    const cargosResult = await pool
      .request()
      .input('id_usuario', sql.Int, idUsuarioToken)
      .query(`
        SELECT
          id_cargo,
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
        FROM cargos
        WHERE id_usuario = @id_usuario
        ORDER BY fecha_emision DESC, id_cargo DESC
      `);

    const abonosResult = await pool
      .request()
      .input('id_usuario', sql.Int, idUsuarioToken)
      .query(`
        SELECT
          dp.id_detalle,
          dp.id_cargo,
          c.concepto AS concepto_cargo,
          dp.monto_abonado,
          p.id_pago,
          p.fecha_pago,
          p.metodo_pago,
          p.referencia
        FROM detalle_pagos dp
        INNER JOIN pagos p ON p.id_pago = dp.id_pago
        INNER JOIN cargos c ON c.id_cargo = dp.id_cargo
        WHERE p.id_usuario = @id_usuario
          AND c.id_usuario = @id_usuario
        ORDER BY p.fecha_pago DESC, dp.id_detalle DESC
      `);

    const saldoTotalPendiente = cargosResult.recordset.reduce(
      (acc, item) => acc + Number(item.saldo_pendiente || 0),
      0
    );

    return res.json({
      id_usuario: idUsuarioToken,
      saldo_pendiente_total: Number(saldoTotalPendiente.toFixed(2)),
      cargos: cargosResult.recordset,
      historial_abonos: abonosResult.recordset
    });
  } catch (err) {
    console.error('Error en GET /api/socio/estado-cuenta:', err);
    return res.status(500).json({ error: 'Error al consultar el estado de cuenta.' });
  }
});

module.exports = router;
