IF NOT EXISTS (SELECT name FROM sys.databases WHERE name = N'ControlFinanciero')
BEGIN
    CREATE DATABASE ControlFinanciero;
END
GO

USE ControlFinanciero;
GO

IF OBJECT_ID('dbo.cortes_caja', 'U') IS NOT NULL DROP TABLE dbo.cortes_caja;
IF OBJECT_ID('dbo.detalle_pagos', 'U') IS NOT NULL DROP TABLE dbo.detalle_pagos;
IF OBJECT_ID('dbo.pagos', 'U') IS NOT NULL DROP TABLE dbo.pagos;
IF OBJECT_ID('dbo.cargos', 'U') IS NOT NULL DROP TABLE dbo.cargos;
IF OBJECT_ID('dbo.egresos', 'U') IS NOT NULL DROP TABLE dbo.egresos;
IF OBJECT_ID('dbo.usuarios', 'U') IS NOT NULL DROP TABLE dbo.usuarios;
GO

CREATE TABLE usuarios (
    id_usuario INT IDENTITY(1,1) PRIMARY KEY,
    numero_socio VARCHAR(20) NULL,
    nombre_completo VARCHAR(120) NOT NULL,
    correo VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    rol VARCHAR(15) NOT NULL DEFAULT 'MIEMBRO',
    cuota_mensual_base DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    activo BIT NOT NULL DEFAULT 1,
    fecha_registro DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT chk_usuarios_rol CHECK (rol IN ('ADMIN', 'MIEMBRO')),
    CONSTRAINT chk_usuarios_cuota_nonneg CHECK (cuota_mensual_base >= 0.00)
);
GO

CREATE UNIQUE INDEX uq_usuarios_numero_socio 
ON usuarios(numero_socio) 
WHERE numero_socio IS NOT NULL;
GO

CREATE TABLE cargos (
    id_cargo INT IDENTITY(1,1) PRIMARY KEY,
    id_usuario INT NOT NULL,
    tipo_cargo VARCHAR(20) NOT NULL,
    concepto VARCHAR(150) NOT NULL,
    periodo_mes TINYINT NULL,
    periodo_anio SMALLINT NULL,
    monto_total DECIMAL(10,2) NOT NULL,
    monto_pagado DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    saldo_pendiente DECIMAL(10,2) NOT NULL,
    estatus VARCHAR(15) NOT NULL DEFAULT 'PENDIENTE',
    fecha_emision DATE NOT NULL,
    fecha_vencimiento DATE NULL,
    CONSTRAINT fk_cargos_usuario FOREIGN KEY (id_usuario)
        REFERENCES usuarios(id_usuario) ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT chk_cargos_tipo CHECK (tipo_cargo IN ('CUOTA_MENSUAL', 'EXTRAORDINARIO')),
    CONSTRAINT chk_cargos_estatus CHECK (estatus IN ('PENDIENTE', 'PARCIAL', 'LIQUIDADO')),
    CONSTRAINT chk_cargos_monto_pos CHECK (monto_total > 0.00),
    CONSTRAINT chk_cargos_pagado_nonneg CHECK (monto_pagado >= 0.00),
    CONSTRAINT chk_cargos_saldo_nonneg CHECK (saldo_pendiente >= 0.00),
    CONSTRAINT chk_cargos_cuadre CHECK (monto_total = ROUND(monto_pagado + saldo_pendiente, 2)),
    CONSTRAINT chk_cargos_periodo_mes CHECK (periodo_mes IS NULL OR (periodo_mes BETWEEN 1 AND 12)),
    CONSTRAINT chk_cargos_periodo_anio CHECK (periodo_anio IS NULL OR (periodo_anio BETWEEN 2000 AND 2100))
);
GO

CREATE TABLE pagos (
    id_pago INT IDENTITY(1,1) PRIMARY KEY,
    id_usuario INT NOT NULL,
    registrado_por INT NOT NULL,
    fecha_pago DATETIME NOT NULL DEFAULT GETDATE(),
    monto_total_recibido DECIMAL(10,2) NOT NULL,
    metodo_pago VARCHAR(20) NOT NULL,
    referencia VARCHAR(80) NULL,
    CONSTRAINT fk_pagos_miembro FOREIGN KEY (id_usuario)
        REFERENCES usuarios(id_usuario) ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT fk_pagos_admin FOREIGN KEY (registrado_por)
        REFERENCES usuarios(id_usuario) ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT chk_pagos_metodo CHECK (metodo_pago IN ('EFECTIVO', 'TRANSFERENCIA', 'TARJETA')),
    CONSTRAINT chk_pagos_monto_pos CHECK (monto_total_recibido > 0.00)
);
GO

CREATE TABLE detalle_pagos (
    id_detalle INT IDENTITY(1,1) PRIMARY KEY,
    id_pago INT NOT NULL,
    id_cargo INT NOT NULL,
    monto_abonado DECIMAL(10,2) NOT NULL,
    CONSTRAINT fk_detalle_pago FOREIGN KEY (id_pago)
        REFERENCES pagos(id_pago) ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT fk_detalle_cargo FOREIGN KEY (id_cargo)
        REFERENCES cargos(id_cargo) ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT chk_detalle_monto_pos CHECK (monto_abonado > 0.00)
);
GO

CREATE TABLE egresos (
    id_egreso INT IDENTITY(1,1) PRIMARY KEY,
    registrado_por INT NOT NULL,
    concepto VARCHAR(150) NOT NULL,
    categoria VARCHAR(60) NOT NULL,
    monto DECIMAL(10,2) NOT NULL,
    fecha_egreso DATETIME NOT NULL DEFAULT GETDATE(),
    comprobante_ref VARCHAR(100) NULL,
    CONSTRAINT fk_egresos_admin FOREIGN KEY (registrado_por)
        REFERENCES usuarios(id_usuario) ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT chk_egresos_monto_pos CHECK (monto > 0.00)
);
GO

CREATE TABLE cortes_caja (
    id_corte INT IDENTITY(1,1) PRIMARY KEY,
    ejecutado_por INT NOT NULL,
    fecha_inicio DATE NOT NULL,
    fecha_fin DATE NOT NULL,
    saldo_inicial DECIMAL(10,2) NOT NULL,
    total_ingresos DECIMAL(10,2) NOT NULL,
    total_egresos DECIMAL(10,2) NOT NULL,
    balance_neto DECIMAL(10,2) NOT NULL,
    saldo_final DECIMAL(10,2) NOT NULL,
    fecha_ejecucion DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT fk_cortes_admin FOREIGN KEY (ejecutado_por)
        REFERENCES usuarios(id_usuario) ON DELETE NO ACTION ON UPDATE CASCADE
);
GO

-- Administrador inicial: Correo perla.ramirez@asociacion.org | Contraseña: Judith006.
INSERT INTO usuarios (numero_socio, nombre_completo, correo, password_hash, rol, cuota_mensual_base, activo) VALUES
(NULL, 'Perla Ramirez', 'perlaramirez@asociacion.org', '$2a$10$CwTycUXWue0Thq9StjUM0uJ8p9q2r5s8v1x4z7b0n3m6q9w2e5r8t', 'ADMIN', 0.00, 1);
GO