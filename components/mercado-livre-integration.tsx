"use client";

import { useEffect, useState } from "react";

type MlDiagnostics = {
  checkedAt: string;
  checks: Array<{
    key: string;
    title: string;
    optional: boolean;
    status: number;
    state: string;
    ok: boolean;
    guidance: string;
    grant: string;
  }>;
  oauth: { storedScope: string[]; offlineAccess: boolean; note: string };
  summary: { healthy: boolean; optionalUnavailable: number };
  limits: string;
};

type MlStatus = {
  configured: boolean;
  connected: boolean;
  nickname?: string | null;
  userId?: string | null;
  tokenExpiresAt?: string | null;
  scopes?: string[];
  publishingScopeAuthorized?: boolean;
  publishingScopeNotice?: string | null;
  databaseAvailable?: boolean;
};

export function MercadoLivreIntegration() {
  const [status, setStatus] = useState<MlStatus | null>(null);
  const [error, setError] = useState("");
  const [diagnostics, setDiagnostics] = useState<MlDiagnostics | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);

  useEffect(() => {
    fetch("/api/integrations/mercadolivre/status")
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error ?? "Falha ao consultar integração.");
        }
        setStatus(payload);
      })
      .catch((caught) => {
        setError(
          caught instanceof Error
            ? caught.message
            : "Falha ao consultar integração.",
        );
      });
  }, []);

  async function runDiagnostics() {
    setDiagnosticsLoading(true);
    setError("");

    try {
      const response = await fetch(
        "/api/integrations/mercadolivre/diagnostics",
        { cache: "no-store" },
      );
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error ?? "Falha ao diagnosticar integração.");
      }

      setDiagnostics(payload);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Falha ao diagnosticar integração.",
      );
    } finally {
      setDiagnosticsLoading(false);
    }
  }

  return (
    <section className="integration-panel" id="integracoes">
      <header className="page-header clean-page-header integration-head">
        <div>
          <h1>Integrações</h1>
          <p>Conecte a conta para sincronizar anúncios, pedidos e tarifas.</p>
        </div>
      </header>

      <section className="clean-panel integration-account">
        <div className="integration-account-head">
          <span className="integration-logo" aria-hidden="true">
            ML
          </span>
          <div>
            <strong>Mercado Livre</strong>
            <span>
              Pedidos, anúncios, métricas e publicidade da sua conta de vendedor
            </span>
          </div>
          <span
            className={
              "connection-badge status-chip " +
              (status?.connected ? "good online" : "neutral")
            }
          >
            {status ? (status.connected ? "Conectado" : "Não conectado") : error ? "Indisponível" : "Consultando…"}
          </span>
        </div>

        {status && <details className="work-details"><summary>Dados da conta e da aplicação</summary>
        <div className="clean-mini-grid integration-grid">
          <div>
            <span>Aplicação</span>
            <strong>{status?.configured ? "Configurada" : "Pendente"}</strong>
            <small>
              {status?.configured
                ? "credenciais no ambiente"
                : "faltam variáveis de ambiente"}
            </small>
          </div>
          <div>
            <span>Conta</span>
            <strong>{status?.nickname ?? "—"}</strong>
            <small>
              {status?.connected
                ? "vendedor autorizado"
                : "nenhuma conta ligada"}
            </small>
          </div>
          <div>
            <span>ID do vendedor</span>
            <strong>{status?.userId ?? "—"}</strong>
            <small>identificador no Mercado Livre</small>
          </div>
        </div>

        </details>}

        {status?.connected && (
          <div className="integration-note" role="status">
            <strong>Permissão para cadastrar anúncios:</strong>{" "}
            {status.publishingScopeAuthorized ? "Escopo de escrita autorizado." : "Escopo de escrita ausente ou não confirmado."}
            {!status.publishingScopeAuthorized && <p>
              {status.publishingScopeNotice || "Habilite Publicação e sincronização (leitura e escrita) no DevCenter e reconecte este vendedor."}
            </p>}
            <small>Mesmo com escrita autorizada, a publicação precisa atender às políticas e regras do vendedor e da categoria.</small>
          </div>
        )}
        {error && <div className="error">{error}</div>}

        {status && !status.configured && (
          <div className="integration-note">
            Configure <code>MERCADO_LIVRE_CLIENT_ID</code>,{" "}
            <code>MERCADO_LIVRE_CLIENT_SECRET</code>,{" "}
            <code>MERCADO_LIVRE_REDIRECT_URI</code> e{" "}
            <code>APP_ENCRYPTION_KEY</code> no ambiente do deploy.
          </div>
        )}

        <div className="integration-actions">
          <a
            className={
              "primary-link " + (status?.connected ? "secondary" : "primary")
            }
            href="/api/integrations/mercadolivre/authorize"
          >
            {status?.connected ? "Reconectar conta" : "Conectar Mercado Livre"}
          </a>
          <button
            type="button"
            className={status?.connected ? "primary" : "secondary"}
            disabled={!status?.connected || diagnosticsLoading}
            onClick={runDiagnostics}
          >
            {diagnosticsLoading
              ? "Verificando recursos..."
              : "Verificar acesso às APIs"}
          </button>
          <small>
            Autorização OAuth 2.0 com PKCE. Os tokens ficam criptografados no
            banco de dados.
          </small>
        </div>
      </section>

      {diagnostics && (
        <section className="clean-panel integration-diagnostics">
          <div className="clean-panel-head integration-diagnostic-head">
            <div>
              <span>Diagnóstico</span>
              <strong>
                {diagnostics.summary.healthy
                  ? "Integração principal saudável"
                  : "Verifique os recursos principais"}
              </strong>
            </div>
            <small>Teste feito com a conta conectada agora.</small>
          </div>

          <div className="integration-diagnostic-grid">
            {diagnostics.checks.map((item) => (
              <article
                className={
                  "integration-diagnostic-item " + (item.ok ? "ok" : "blocked")
                }
                key={item.key}
              >
                <span>
                  {item.title} {item.optional ? "· opcional" : "· principal"}
                </span>
                <strong
                  className={"status-chip " + (item.ok ? "good" : "neutral")}
                >
                  {item.ok
                    ? "Disponível"
                    : item.state === "NOT_TESTED"
                      ? "Sem amostra"
                      : item.state === "RESTRICTED"
                        ? "Acesso restrito"
                        : item.state === "RECONNECT"
                          ? "Reconectar"
                          : item.state === "RATE_LIMITED"
                            ? "Limite temporário"
                            : "Indisponível"}
                </strong>
                <small>{item.guidance}</small>
                <small>
                  {item.grant}
                  {item.status ? ` · HTTP ${item.status}` : ""}
                </small>
              </article>
            ))}
          </div>
          <div className="integration-note">
            <strong>Autorização desta conta:</strong>{" "}
            {diagnostics.oauth.storedScope.join(", ") || "escopo não informado"}
            .
            {!diagnostics.oauth.offlineAccess &&
              " Acesso offline não consta no token; confira a renovação autorizada no DevCenter."}
            <p>{diagnostics.oauth.note}</p>
            <p>{diagnostics.limits}</p>
            <p>
              Recursos opcionais indisponíveis não tornam o login inválido. O
              operador configura a aplicação; cada cliente autoriza sua própria
              conta.
            </p>
          </div>
        </section>
      )}
    </section>
  );
}
