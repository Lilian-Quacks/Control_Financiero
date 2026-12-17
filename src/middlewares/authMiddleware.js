const jwt = require('jsonwebtoken');

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'Token de autenticación requerido.'
    });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = {
      id_usuario: decoded.id_usuario,
      rol: decoded.rol,
      nombre_completo: decoded.nombre_completo
    };
    return next();
  } catch (err) {
    return res.status(401).json({
      error: 'Token inválido o expirado.'
    });
  }
}

module.exports = authMiddleware;
