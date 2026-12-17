const express = require('express');
const bcrypt = require('bcryptjs');
const { sql, getPool } = require('../config/db');
const authMiddleware = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/rbacMiddleware');

const router = express.Router();

router.use(authMiddleware, authorizeRoles('ADMIN'));

async function obtenerSiguienteNumeroSocio(request) {
  const result = await request.query(`
    SELECT COALESCE(MAX(TRY_CONVERT(INT, SUBSTRING(numero_socio, 5, 16))), 0) + 1 AS siguiente
    FROM usuarios
    WHERE numero_socio LIKE 'SOC-%'
  `);
  return `SOC-${String(result.recordset[0].siguiente).padStart(3, '0')}`;
}

router.get('/', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        id_usuario,
        numero_socio,
        nombre_completo,
        correo,
        rol,
        cuota_mensual_base,
        activo
      FROM usuarios
      WHERE rol = 'MIEMBRO'
      ORDER BY id_usuario ASC
    `);
    return res.json(result.recordset);
  } catch (err) {
    console.error('Error en GET /api/usuarios:', err);
    return res.status(500).json({ error: 'Error al consultar usuarios.' });
  }
});

router.patch('/:id_usuario/estado', async (req, res) => {
  const idUsuario = Number(req.params.id_usuario);
  const { activo } = req.body;

  if (!Number.isInteger(idUsuario) || idUsuario <= 0) {
    return res.status(400).json({ error: 'El identificador del socio no es válido.' });
  }

  if (typeof activo !== 'boolean') {
    return res.status(400).json({ error: 'El estado activo debe ser verdadero o falso.' });
  }

  try {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id_usuario', sql.Int, idUsuario)
      .input('activo', sql.Bit, activo)
      .query(`
        UPDATE usuarios
        SET activo = @activo
        OUTPUT INSERTED.id_usuario, INSERTED.activo
        WHERE id_usuario = @id_usuario AND rol = 'MIEMBRO'
      `);

    if (!result.recordset.length) {
      return res.status(404).json({ error: 'No se encontró el socio solicitado.' });
    }

    return res.json({
      mensaje: `Socio ${activo ? 'activado' : 'desactivado'} correctamente.`,
      usuario: result.recordset[0]
    });
  } catch (err) {
    console.error('Error en PATCH /api/usuarios/:id_usuario/estado:', err);
    return res.status(500).json({ error: 'Error al actualizar el estado del socio.' });
  }
});

router.get('/:id_usuario/estado-cuenta', async (req, res) => {
  const idUsuario = Number(req.params.id_usuario);
  if (!Number.isInteger(idUsuario) || idUsuario <= 0) {
    return res.status(400).json({ error: 'El identificador del socio no es válido.' });
  }

  try {
    const pool = await getPool();
    const usuarioResult = await pool
      .request()
      .input('id_usuario', sql.Int, idUsuario)
      .query(`
        SELECT id_usuario, numero_socio, nombre_completo, correo, cuota_mensual_base, activo
        FROM usuarios
        WHERE id_usuario = @id_usuario AND rol = 'MIEMBRO'
      `);

    if (!usuarioResult.recordset.length) {
      return res.status(404).json({ error: 'No se encontró el socio solicitado.' });
    }

    const [cargosResult, abonosResult] = await Promise.all([
      pool
        .request()
        .input('id_usuario', sql.Int, idUsuario)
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
        `),
      pool
        .request()
        .input('id_usuario', sql.Int, idUsuario)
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
        `)
    ]);

    const cargos = cargosResult.recordset;
    const resumen = cargos.reduce((totals, cargo) => {
      totals.total_cargos += Number(cargo.monto_total || 0);
      totals.total_abonado += Number(cargo.monto_pagado || 0);
      totals.saldo_pendiente += Number(cargo.saldo_pendiente || 0);
      return totals;
    }, { total_cargos: 0, total_abonado: 0, saldo_pendiente: 0 });

    return res.json({
      usuario: usuarioResult.recordset[0],
      resumen: Object.fromEntries(
        Object.entries(resumen).map(([key, value]) => [key, Number(value.toFixed(2))])
      ),
      cargos,
      historial_abonos: abonosResult.recordset
    });
  } catch (err) {
    console.error('Error en GET /api/usuarios/:id_usuario/estado-cuenta:', err);
    return res.status(500).json({ error: 'Error al consultar el estado de cuenta del socio.' });
  }
});

router.post('/', async (req, res) => {
  const {
    nombre_completo,
    correo,
    password,
    cuota_mensual_base
  } = req.body;

  const cuota = Number(cuota_mensual_base ?? 0);

  if (!nombre_completo || !correo || !password) {
    return res.status(400).json({
      error: 'Debes enviar nombre_completo, correo y password.'
    });
  }

  if (req.body.rol && String(req.body.rol).trim().toUpperCase() !== 'MIEMBRO') {
    return res.status(400).json({
      error: 'Solo se pueden registrar socios.'
    });
  }

  if (Number.isNaN(cuota) || cuota < 0) {
    return res.status(400).json({
      error: 'cuota_mensual_base debe ser un número mayor o igual a 0.'
    });
  }

  let transaction;
  let transactionOpen = false;

  try {
    const pool = await getPool();
    const passwordHash = await bcrypt.hash(String(password), 10);
    transaction = new sql.Transaction(pool);
    await transaction.begin();
    transactionOpen = true;

    const lockResult = await new sql.Request(transaction).query(`
      DECLARE @lock_result INT;
      EXEC @lock_result = sp_getapplock
        @Resource = 'ControlFinanciero:numero-socio',
        @LockMode = 'Exclusive',
        @LockOwner = 'Transaction',
        @LockTimeout = 10000;
      SELECT @lock_result AS lock_result;
    `);

    if (lockResult.recordset[0].lock_result < 0) {
      throw new Error('No fue posible reservar el número de socio.');
    }

    const numeroSocio = await obtenerSiguienteNumeroSocio(new sql.Request(transaction));

    const userResult = await new sql.Request(transaction)
      .input('numero_socio', sql.VarChar(20), numeroSocio)
      .input('nombre_completo', sql.VarChar(120), String(nombre_completo).trim())
      .input('correo', sql.VarChar(100), String(correo).trim().toLowerCase())
      .input('password_hash', sql.VarChar(255), passwordHash)
      .input('cuota_mensual_base', sql.Decimal(10, 2), cuota)
      .query(`
        INSERT INTO usuarios (
          numero_socio,
          nombre_completo,
          correo,
          password_hash,
          rol,
          cuota_mensual_base,
          activo
        )
        OUTPUT
          INSERTED.id_usuario,
          INSERTED.numero_socio,
          INSERTED.nombre_completo,
          INSERTED.correo,
          INSERTED.rol,
          INSERTED.cuota_mensual_base,
          INSERTED.activo
        VALUES (
          @numero_socio,
          @nombre_completo,
          @correo,
          @password_hash,
          'MIEMBRO',
          @cuota_mensual_base,
          1
        )
      `);

    const nuevoUsuario = userResult.recordset[0];
    await transaction.commit();
    transactionOpen = false;

    return res.status(201).json({
      mensaje: 'Usuario creado correctamente.',
      usuario: nuevoUsuario
    });
  } catch (err) {
    if (transactionOpen) {
      try {
        await transaction.rollback();
      } catch (rollbackErr) {
        console.error('Error al revertir el registro del socio:', rollbackErr);
      }
    }

    if (err.number === 2627 || err.number === 2601) {
      return res.status(409).json({
        error: 'Ya existe un usuario con ese correo.'
      });
    }
    console.error('Error en POST /api/usuarios:', err);
    return res.status(500).json({ error: 'Error al crear el usuario.' });
  }
});

module.exports = router;
