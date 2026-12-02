// Envio de e-mail pelo Resend (https://resend.com). Sem RESEND_API_KEY, nada é enviado.

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RADAR_EMAIL_FROM?.trim());
}

export async function sendEmail(input: { to: string; subject: string; html: string; text: string }) {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RADAR_EMAIL_FROM?.trim();
  if (!key || !from) throw new Error("E-mail não configurado: falta RESEND_API_KEY ou RADAR_EMAIL_FROM no Coolify.");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [input.to], subject: input.subject, html: input.html, text: input.text }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await r.json().catch(() => null)) as { id?: string; message?: string } | null;
  if (!r.ok) throw new Error(`O serviço de e-mail recusou o envio (${r.status})${body?.message ? ": " + body.message : ""}.`);
  return { id: body?.id ?? null };
}
