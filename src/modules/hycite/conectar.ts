// Enlace público para vincular la oficina virtual (pantalla del puente, sin réplica del portal).
// Es la única dirección del puente que conoce el navegador: página pública, sin token ni parámetros.
// Las llamadas de datos siguen yendo solo por /api/hycite/* (el token vive en el servidor).
export const URL_CONECTAR_OFICINA = "https://impactos-puente-fase1-production.up.railway.app/conectar";
