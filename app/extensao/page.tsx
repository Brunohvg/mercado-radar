import { SectionTabs } from "@/components/section-tabs";
import { AppNavigation } from "@/components/app-navigation";
import manifest from "@/extension/manifest.prod.json";

export default function ExtensionPage() {
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <SectionTabs section="configuracoes" current="/extensao" />
        <section className="extension-install-page">
          <header className="page-header clean-page-header">
            <div>
              <h1>Extensão Radar</h1>
              <p>Veja demanda e preços em um anúncio do Mercado Livre sem login. Conecte sua conta para consultar as tarifas oficiais do vendedor.</p>
            </div>
            <span className="status-chip attention extension-install-beta">
              Beta {manifest.version}
            </span>
          </header>

          <section className="clean-panel extension-install-hero">
            <div className="extension-install-copy">
              <span className="extension-install-kicker">Chrome no computador · versão {manifest.version}</span>
              <h2>Um ZIP para instalar ou atualizar</h2>
              <p>Não precisa rodar comandos nem ter acesso administrativo. O Chrome exige a instalação manual enquanto a extensão estiver fora da Chrome Web Store.</p>
              <div className="extension-install-actions">
                <a className="primary extension-install-primary" href="/api/extension/download" download>
                  Baixar extensão (.zip)
                </a>
              </div>
              <p><strong>Já usa o Radar?</strong> Extraia os arquivos sobre a mesma pasta que cadastrou no Chrome. Clique em <strong>Recarregar</strong> no cartão da extensão, sem remover nem instalar uma cópia.</p>

              <details>
                <summary>Instaladores alternativos</summary>
                <p>Use só se preferir manter o instalador anterior.</p>
                <div className="extension-install-actions">
                  <a className="secondary" href="/api/extension/dev-installer-cmd" download>Windows (.cmd)</a>
                  <a className="secondary" href="/api/extension/linux-installer" download>Linux (.sh)</a>
                </div>
              </details>
              <small>No celular, use o painel web do Radar. Esta extensão não é instalada pelo Chrome móvel.</small>
            </div>

            <ol className="extension-install-steps" aria-label="Passo a passo">
              <li>
                <span aria-hidden="true">1</span>
                <strong>Extraia o ZIP</strong>
                <small>Escolha uma pasta fixa. Abra essa pasta e confira que o arquivo <code>manifest.json</code> está nela.</small>
              </li>
              <li>
                <span aria-hidden="true">2</span>
                <strong>Carregue no Chrome</strong>
                <small>Abra <code>chrome://extensions</code>, ative o Modo do desenvolvedor e clique em “Carregar sem compactação”. Selecione a pasta, não o ZIP.</small>
              </li>
              <li>
                <span aria-hidden="true">3</span>
                <strong>Recarregue o Mercado Livre</strong>
                <small>Atualize as abas abertas do Mercado Livre. Em um anúncio, clique no ícone do Radar para abrir o painel lateral.</small>
              </li>
            </ol>
          </section>
        </section>
      </section>
    </main>
  );
}
