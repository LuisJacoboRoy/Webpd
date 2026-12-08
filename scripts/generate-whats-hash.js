// scripts/generate-whats-hash.js — genera el hash inicial del panel /whats.
// Corre LOCAL en tu computadora, nunca se sube el resultado al repo:
//   node scripts/generate-whats-hash.js "diamante"
// Copia el salt y el hash que imprime y ponlos en Supabase (SQL Editor):
//   INSERT INTO whatsapp_panel_auth (id, username, password_salt, password_hash, must_change_password)
//   VALUES (1, 'diamante', '<salt>', '<hash>', true)
//   ON CONFLICT (id) DO UPDATE SET password_salt = EXCLUDED.password_salt,
//     password_hash = EXCLUDED.password_hash, must_change_password = true;
// Después del primer acceso la contraseña se cambia y este hash deja de servir.

const { randomBytes, scryptSync } = require('node:crypto');

const password = process.argv[2];
if (!password) {
  console.error('Uso: node scripts/generate-whats-hash.js "<contraseña>"');
  process.exit(1);
}
const salt = randomBytes(16);
const hash = scryptSync(password, salt, 64);
console.log('salt=' + salt.toString('hex'));
console.log('hash=' + hash.toString('hex'));
