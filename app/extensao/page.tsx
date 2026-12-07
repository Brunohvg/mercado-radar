import { SectionTabs } from "@/components/section-tabs";
import { AppNavigation } from "@/components/app-navigation";

export default function ExtensionPage() {
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <SectionTabs section="configuracoes" current="/extensao" />
        <section className="extension-install-page">
          <header className="page-header clean-page-header">
            <div>

              <h1>Decida antes de comprar estoque</h1>
              <p>Abra um anúncio no Mercado Livre. A extensão do Radar ajuda você a comparar produtos, calcular quanto sobra e continuar a cotação da mesma referência.</p>
            </div>
            <span className="status-chip attention extension-install-beta">
              Beta 0.16.0
            </span>
          </header>

          <div className="extension-value-grid" aria-label="O que a extensão entrega">
            <article><span>01 · Mercado</span><h2>Compare ofertas</h2><p>Veja a faixa dos comparáveis sem confundir catálogo, kit e unitário.</p></article>
            <article><span>02 · Margem</span><h2>Calcule quanto sobra</h2><p>Troque a estimativa pelo custo da sua operação. Sem login, você pode informar as tarifas manualmente.</p></article>
            <article><span>03 · Compra</span><h2>Continue no produto certo</h2><p>Leve a referência ao Radar para registrar fornecedor, lote, frete e prazo.</p></article>
          </div>

          <section className="clean-panel extension-install-hero">
            <div className="extension-install-copy">

              <h2>Instale no Chrome ou Chromium</h2>
              <p>
                Escolha o instalador para seu sistema. Ele prepara os arquivos da extensão em uma pasta local, sem modificar o sistema ou exigir acesso administrativo. No navegador, confirme a instalação em modo de desenvolvedor.
              </p>

              <div className="extension-install-actions">
                <a
                  className="primary extension-install-primary"
                  href="/api/extension/dev-installer-cmd"
                  download
                >
                  Instalar extensão no Windows
                </a>

                <a
                  className="secondary extension-install-secondary"
                  href="/api/extension/linux-installer"
                  download
                >
                  Instalar extensão no Linux
                </a>

                <details>
                  <summary>Problemas com o instalador Windows?</summary>
                  <p>Baixe novamente o instalador para receber a versão do ambiente atual. Se necessário, use o arquivo PowerShell diretamente.</p>
                  <a href="/api/extension/dev-installer" download>Baixar instalador PowerShell (.ps1)</a>
                  <p>Abra o PowerShell na pasta Downloads e execute <code>powershell -NoProfile -ExecutionPolicy Bypass -File .\MercadoRadar-Instalar.ps1</code>. A opção de execução vale apenas para esse processo.</p>
                </details>
              </div>

              <small>
                Instalação sem acesso administrativo. A publicação na Chrome Web Store ainda está pendente.
              </small>
            </div>

            <ol className="extension-install-steps" aria-label="Passo a passo">
              <li>
                <span aria-hidden="true">1</span>
                <strong>Execute o instalador</strong>
                <small>
                  No Windows, execute MercadoRadar-Instalar.cmd. No Linux,
                  abra o terminal na pasta de downloads e rode
                  <code>bash MercadoRadar-Instalar-Linux.sh</code>.
                </small>
              </li>
              <li>
                <span aria-hidden="true">2</span>
                <strong>Abra as extensões no navegador</strong>
                <small>
                  Abra <code>chrome://extensions</code> no Chrome ou Chromium e
                  ative o Modo do desenvolvedor.
                </small>
              </li>
              <li>
                <span aria-hidden="true">3</span>
                <strong>Carregue a pasta gerada</strong>
                <small>
                  Clique em “Carregar sem compactação” e selecione somente a
                  pasta aberta pelo instalador. No Linux, fica em
                  <code>~/.local/share/MercadoRadar/ExtensionBeta</code> para
                  homologação ou <code>ExtensionDev</code> na produção.
                  Se estiver atualizando a extensão já instalada na mesma pasta, clique em Recarregar no Chrome. Não selecione Downloads nem o instalador.
                </small>
              </li>
            </ol>
          </section>
        </section>
      </section>
    </main>
  );
}
