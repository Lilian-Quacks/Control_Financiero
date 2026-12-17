const express = require('express');
const { sql, getPool } = require('../config/db');
const authMiddleware = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/rbacMiddleware');

const router = express.Router();

router.use(authMiddleware, authorizeRoles('ADMIN'));

router.get('/', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        p.id_pago,
        p.fecha_pago,
        p.monto_total_recibido,
        p.metodo_pago,
        p.referencia,
        u.id_usuario,
        u.numero_socio,
        u.nombre_completo AS socio,
        admin_u.nombre_completo AS registrado_por_nombre,
        dp.id_detalle,
        dp.id_cargo,
        c.concepto AS concepto_cargo,
        dp.monto_abonado
      FROM pagos p
      INNER JOIN usuarios u ON u.id_usuario = p.id_usuario
      INNER JOIN usuarios admin_u ON admin_u.id_usuario = p.registrado_por
      LEFT JOIN detalle_pagos dp ON dp.id_pago = p.id_pago
      LEFT JOIN cargos c ON c.id_cargo = dp.id_cargo
      ORDER BY p.fecha_pago DESC, p.id_pago DESC
    `);

    return res.json(result.recordset);
  } catch (err) {
    console.error('Error en GET /api/pagos:', err);
    return res.status(500).json({ error: 'Error al consultar pagos.' });
  }
});

router.post('/', async (req, res) => {
  const { id_usuario, id_cargo, monto_abonado, metodo_pago, referencia } = req.body;
  const monto = Number(Number(monto_abonado).toFixed(2));
  const metodo = String(metodo_pago || '').trim().toUpperCase();

  if (!id_usuario || !id_cargo || Number.isNaN(monto) || monto <= 0 || !metodo) {
    return res.status(400).json({
      error: 'Debes enviar id_usuario, id_cargo, monto_abonado (> 0) y metodo_pago.'
    });
  }

  if (!['EFECTIVO', 'TRANSFERENCIA', 'TARJETA'].includes(metodo)) {
    return res.status(400).json({
      error: 'Método de pago inválido. Usa EFECTIVO, TRANSFERENCIA o TARJETA.'
    });
  }

  let transaction;
  try {
    const pool = await getPool();
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const cargoRes = await new sql.Request(transaction)
      .input('id_cargo', sql.Int, Number(id_cargo))
      .query(`
        SELECT id_cargo, id_usuario, monto_total, monto_pagado, saldo_pendiente, estatus
        FROM cargos WITH (UPDLOCK, HOLDLOCK)
        WHERE id_cargo = @id_cargo
      `);

    const cargo = cargoRes.recordset[0];
    if (!cargo) {
      await transaction.rollback();
      return res.status(404).json({ error: 'El cargo especificado no existe.' });
    }

    if (Number(cargo.id_usuario) !== Number(id_usuario)) {
      await transaction.rollback();
      return res.status(400).json({ error: 'El cargo no pertenece al socio seleccionado.' });
    }

    const saldoActual = Number(Number(cargo.saldo_pendiente).toFixed(2));
    if (cargo.estatus === 'LIQUIDADO' || saldoActual <= 0) {
      await transaction.rollback();
      return res.status(400).json({ error: 'Este cargo ya se encuentra liquidado.' });
    }

    if (monto > saldoActual) {
      await transaction.rollback();
      return res.status(400).json({
        error: `El abono ($${monto.toFixed(2)}) excede el saldo pendiente ($${saldoActual.toFixed(2)}).`
      });
    }

    const pagoRes = await new sql.Request(transaction)
      .input('id_usuario', sql.Int, Number(id_usuario))
      .input('registrado_por', sql.Int, Number(req.user.id_usuario))
      .input('monto_total_recibido', sql.Decimal(10, 2), monto)
      .input('metodo_pago', sql.VarChar(20), metodo)
      .input('referencia', sql.VarChar(80), referencia ? String(referencia).trim() : null)
      .query(`
        INSERT INTO pagos (id_usuario, registrado_por, fecha_pago, monto_total_recibido, metodo_pago, referencia)
        OUTPUT INSERTED.id_pago
        VALUES (@id_usuario, @registrado_por, GETDATE(), @monto_total_recibido, @metodo_pago, @referencia)
      `);

    const nuevoIdPago = pagoRes.recordset[0].id_pago;

    await new sql.Request(transaction)
      .input('id_pago', sql.Int, nuevoIdPago)
      .input('id_cargo', sql.Int, Number(id_cargo))
      .input('monto_abonado', sql.Decimal(10, 2), monto)
      .query(`
        INSERT INTO detalle_pagos (id_pago, id_cargo, monto_abonado)
        VALUES (@id_pago, @id_cargo, @monto_abonado)
      `);

    const nuevoPagado = Number((Number(cargo.monto_pagado) + monto).toFixed(2));
    const nuevoSaldo = Number((Number(cargo.monto_total) - nuevoPagado).toFixed(2));
    const nuevoEstatus = nuevoSaldo === 0 ? 'LIQUIDADO' : 'PARCIAL';

    await new sql.Request(transaction)
      .input('id_cargo', sql.Int, Number(id_cargo))
      .input('monto_pagado', sql.Decimal(10, 2), nuevoPagado)
      .input('saldo_pendiente', sql.Decimal(10, 2), nuevoSaldo)
      .input('estatus', sql.VarChar(15), nuevoEstatus)
      .query(`
        UPDATE cargos
        SET monto_pagado = @monto_pagado,
            saldo_pendiente = @saldo_pendiente,
            estatus = @estatus
        WHERE id_cargo = @id_cargo
      `);

    await transaction.commit();

    return res.status(201).json({
      mensaje: 'Abono registrado correctamente.',
      resultado: {
        id_pago: nuevoIdPago,
        id_cargo: Number(id_cargo),
        monto_abonado: monto,
        saldo_pendiente: nuevoSaldo,
        estatus: nuevoEstatus
      }
    });
  } catch (err) {
    if (transaction) {
      try { await transaction.rollback(); } catch (_) {}
    }
    console.error('Error en POST /api/pagos:', err);
    return res.status(500).json({ error: 'Error al registrar el abono.' });
  }
});

module.exports = router;
