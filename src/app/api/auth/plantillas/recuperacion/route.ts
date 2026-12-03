/**
 * Plantilla del correo de recuperación de contraseña que envía Supabase Auth
 * (3-dic-2026). En Coolify, `MAILER_TEMPLATES_RECOVERY` apunta aquí y GoTrue
 * la descarga y la llena con su sintaxis de plantillas de Go ({{ .TokenHash }}…).
 *
 * Por qué una plantilla propia: la de Supabase enlaza a /auth/v1/verify, que
 * gasta el token en cuanto alguien abre el enlace. Brevo envuelve los enlaces
 * con su rastreador de clics y Outlook los abre para revisarlos, así que el
 * token podía llegar gastado («enlace vencido» sin haberlo usado). Este enlace
 * va directo a /nueva-contrasena con el token_hash: abrir la página no gasta
 * nada; el token se usa solo al pulsar «Guardar contraseña». De paso ya no
 * importa en qué navegador se abra (el de PKCE solo servía en el mismo).
 *
 * Va en /api/ porque el proxy no pasa por ahí: un .html en public/ pediría sesión.
 */
const PLANTILLA = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Restablecer contraseña</title></head>
<body style="margin:0;padding:0;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAFC;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;">
        <tr><td style="padding:28px 28px 8px;">
          <p style="margin:0;font-size:20px;font-weight:bold;color:#0F172A;">GESTIVO</p>
          <p style="margin:4px 0 0;font-size:13px;color:#64748B;">La Carolina</p>
        </td></tr>
        <tr><td style="padding:16px 28px;">
          <p style="margin:0 0 12px;font-size:15px;">Hola,</p>
          <p style="margin:0 0 20px;font-size:15px;line-height:1.5;">Recibimos una solicitud para restablecer la contraseña de <strong>{{ .Email }}</strong> en Gestivo. Para elegir una nueva, use este botón:</p>
          <p style="margin:0 0 24px;text-align:center;">
            <a href="{{ if .RedirectTo }}{{ .RedirectTo }}{{ else }}{{ .SiteURL }}/nueva-contrasena{{ end }}?token_hash={{ .TokenHash }}&type=recovery" style="display:inline-block;background:#4F46E5;color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 24px;border-radius:8px;">Elegir una contraseña nueva</a>
          </p>
          <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#475569;">El enlace sirve una sola vez y vence en una hora. Si no pidió este cambio, ignore este correo: su contraseña sigue igual.</p>
        </td></tr>
        <tr><td style="padding:12px 28px 24px;border-top:1px solid #F1F5F9;">
          <p style="margin:0;font-size:12px;color:#94A3B8;">Si el botón no funciona, pídale a un administrador de Gestivo que le restablezca la clave.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
`;

export function GET() {
  return new Response(PLANTILLA, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // GoTrue la guarda un rato; un cambio aquí llega en minutos.
      "Cache-Control": "public, max-age=300",
    },
  });
}
