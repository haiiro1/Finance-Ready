# EP-01 — Identidad y experiencia base

## Objetivo

Agrupar las historias históricas de identidad, acceso y experiencia pública que permiten a
un usuario crear cuenta, verificarla, autenticarse, recuperar acceso y entrar al shell
protegido.

## HUs terminadas

### Identidad y acceso

- [HU-0101 — Registro de usuario](terminado/hu-0101-registro-usuario.md)
- [HU-0102 — Login de usuario](terminado/hu-0102-login-usuario.md)
- [HU-0103 — Recuperación de contraseña](terminado/hu-0103-recuperacion-contrasena.md)
- [HU-0104 — Verificación de email](terminado/hu-0104-verificacion-email.md)
- [HU-0117 — Redirecciones de autenticación](terminado/hu-0117-redirecciones-autenticacion.md)
- [HU-0302 — Login con Google](terminado/hu-0302-login-google.md)
- [HU-0307 — Expiración y revocación de sesiones](terminado/hu-0307-expiracion-revocacion-sesion.md)

### Experiencia visual y pública

- [HU-0106 — Modelo visual de login](terminado/hu-0106-modelo-visual-login.md)
- [HU-0107 — Modelo visual de registro](terminado/hu-0107-modelo-visual-registro.md)
- [HU-0108 — Estilo de recuperación y verificación](terminado/hu-0108-estilo-recuperacion-verificacion.md)
- [HU-0116 — Landing y páginas legales](terminado/hu-0116-landing-paginas-legales.md)

## HUs no terminadas

No hay HUs sin terminar registradas en esta épica.

## Fixes relacionados

- [FIX-001 — Verificación de `hmac.new`](../ep-00-fundaciones-tecnicas/terminado/fix-001-hmac-new-attributeerror.md)
  es transversal y confirmó que los usos de auth no requieren cambios.

## Dependencias principales

- Las HUs visuales consumen los contratos de auth; no redefinen credenciales ni estados.
- `HU-0302` integra un proveedor externo, pero la sesión final y el JWT siguen perteneciendo
  a Finance Ready.
- Las rutas financieras protegidas de `EP-02` dependen de esta épica.

## Brechas documentales conocidas

- No existe un archivo `HU-0105.md` en el repositorio inspeccionado. El número permanece
  reservado históricamente y no debe reutilizarse sin confirmar su origen.

## Regla de mantenimiento

Los documentos fueron reorganizados sin cambiar IDs. Cualquier cambio futuro de auth debe
revisar registro, verificación, recuperación, login local, Google y redirecciones como un
flujo completo.
