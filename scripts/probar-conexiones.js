// Prueba las conexiones configuradas en .env sin procesar nada.
// Uso:  docker compose run --rm app node scripts/probar-conexiones.js
'use strict';
const sp = require('../lib/sharepoint');
const ok = (m) => console.log('  OK   ' + m), mal = (m) => console.log('  FALLA ' + m);

(async () => {
  let fallas = 0;
  console.log('1. Sesiones');
  (process.env.SESSION_SECRET || '').length >= 32 ? ok('SESSION_SECRET definido') : (mal('SESSION_SECRET falta o tiene menos de 32 caracteres'), fallas++);

  console.log('2. SharePoint (Microsoft Graph)');
  if (!sp.configurado()) { mal('Faltan GRAPH_TENANT_ID, GRAPH_CLIENT_ID o GRAPH_CLIENT_SECRET'); fallas++; }
  else {
    try {
      const cs = await sp.carpetasSemana();
      ok(`Sitio ${sp.cfg.host}${sp.cfg.site}, carpeta "${sp.cfg.folder}": ${cs.length} carpetas de semana`);
      for (const c of cs.slice(0, 8)) console.log(`         · ${c.nombre} (${c.archivos} elementos)`);
    } catch (e) {
      mal(e.message); fallas++;
      if (/403|Access denied|accessDenied/i.test(e.message)) console.log('         → La app no tiene permiso sobre el sitio. Revisa Sites.Selected + permiso "read" al sitio (paso 4 de la guía).');
      if (/404|itemNotFound/i.test(e.message)) console.log(`         → No existe la carpeta "${sp.cfg.folder}" en la biblioteca, o SP_LIBRARY no es la correcta.`);
    }
  }

  console.log('3. Claude (Anthropic)');
  if (!process.env.ANTHROPIC_API_KEY) { mal('Falta ANTHROPIC_API_KEY'); fallas++; }
  else {
    try {
      const Anthropic = require('@anthropic-ai/sdk');
      const m = await new Anthropic().models.retrieve(process.env.ANTHROPIC_MODEL || 'claude-opus-5-5');
      ok(`API key válida; modelo ${m.id} disponible`);
    } catch (e) { mal(e.message); fallas++; }
  }
  console.log(fallas ? `\n${fallas} problema(s) por resolver.` : '\nTodo listo.');
  process.exit(fallas ? 1 : 0);
})();
