"use client";

import { useEffect, useState } from "react";

type State = { enabled: boolean; email: string; lastSentOn: string | null; configured: boolean; cronConfigured: boolean };

/** Liga o resumo diário por e-mail, mostra a prévia e envia um teste. */
export function DigestSettings() {
  const [s, setS] = useState<State | null>(null);
  const [email, setEmail] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "test">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/digest", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: State | null) => {
        if (!b) return;
        setS(b);
        setEmail(b.email);
        setEnabled(b.enabled);
      })
      .catch(() => null);
  }, []);

  async function save(nextEnabled = enabled) {
    setBusy("save");
    setMsg(null);
    const r = await fetch("/api/digest", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: nextEnabled, email }) });
    const b = await r.json().catch(() => null);
    setBusy("");
    if (!r.ok) return setMsg({ ok: false, text: b?.error ?? "Não consegui salvar." });
    setS(b);
    setEnabled(b.enabled);
    setMsg({ ok: true, text: b.enabled ? "Resumo ligado. Chega todo dia às 8h." : "Resumo desligado." });
  }

  async function test() {
    setBusy("test");
    setMsg(null);
    const r = await fetch("/api/digest/test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: true }) });
    const b = await r.json().catch(() => null);
    setBusy("");
    setMsg(r.ok ? { ok: true, text: `Enviado para ${b.to}. Confira a caixa de entrada (e o spam, na primeira vez).` } : { ok: false, text: b?.error ?? "Não consegui enviar." });
  }

  if (!s) return null;
  const dirty = email !== s.email || enabled !== s.enabled;
  return (
    <section className="clean-panel digest-card" aria-labelledby="digest-title">
      <header className="digest-head">
        <div>
          <p className="vr-eyebrow">Resumo diário</p>
          <h2 id="digest-title">Receba a loja no seu e-mail às 8h</h2>
          <p>Vendas de ontem, perguntas sem resposta, estoque acabando e as 3 coisas que mais valem a pena fazer hoje.</p>
        </div>
        <label className="digest-switch">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span aria-hidden="true" />
          {enabled ? "Ligado" : "Desligado"}
        </label>
      </header>

      <div className="digest-row">
        <label>
          <span>Enviar para</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} autoComplete="email" />
        </label>
        <button type="button" className="vr-btn" disabled={busy !== "" || !dirty} onClick={() => void save()}>
          {busy === "save" ? "Salvando…" : "Salvar"}
        </button>
      </div>

      <div className="digest-actions">
        <a className="vr-btn vr-btn--ghost vr-btn--small" href="/api/digest/preview" target="_blank" rel="noreferrer">Ver como fica</a>
        <button type="button" className="vr-btn vr-btn--small" disabled={busy !== "" || !s.configured || dirty} onClick={() => void test()}>
          {busy === "test" ? "Enviando…" : "Enviar teste agora"}
        </button>
        {s.lastSentOn ? <small>Último resumo enviado em {new Date(s.lastSentOn + "T12:00:00").toLocaleDateString("pt-BR")}.</small> : null}
      </div>
      {msg ? <p className={msg.ok ? "digest-ok" : "digest-error"} role="status">{msg.text}</p> : null}

      {!s.configured || !s.cronConfigured ? (
        <details className="digest-setup" open={!s.configured}>
          <summary>Falta configurar no servidor ({[!s.configured && "serviço de e-mail", !s.cronConfigured && "agendamento"].filter(Boolean).join(" e ")})</summary>
          <ol>
            {!s.configured ? (
              <>
                <li>
                  Crie uma conta grátis em <a href="https://resend.com" target="_blank" rel="noreferrer">resend.com</a> e gere uma chave de API. Para enviar de um endereço seu, confirme o
                  domínio lá; enquanto isso, o remetente <code>onboarding@resend.dev</code> funciona, mas só envia para o e-mail da sua conta no Resend.
                </li>
                <li>
                  No Coolify, adicione <code>RESEND_API_KEY</code> com a chave e <code>RADAR_EMAIL_FROM</code> com o remetente, por exemplo{" "}
                  <code>Vidalys Radar &lt;radar@seudominio.com.br&gt;</code>. Depois faça o redeploy.
                </li>
              </>
            ) : null}
            <li>
              No Coolify, crie uma tarefa agendada que chame <code>/api/cron/daily-digest</code> às 8h, com o cabeçalho <code>Authorization: Bearer</code> e a sua{" "}
              <code>RADAR_CRON_SECRET</code>{s.cronConfigured ? "" : " (crie essa variável se ainda não existir)"}. Se o servidor estiver em UTC, 8h de Brasília é <code>0 11 * * *</code>.
            </li>
          </ol>
        </details>
      ) : null}
    </section>
  );
}
