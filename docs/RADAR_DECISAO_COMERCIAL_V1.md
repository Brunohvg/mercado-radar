# Radar: decisão comercial V1

Base isolada: `1d42bee` (candidato de auditoria #12, em cima de #11). Não faz merge em main/homolog, não muda schema, OAuth, permissões do Chrome, dependências, planos ou política de publicação. Não lança anúncios, campanhas nem a extensão na loja do Chrome.

Escopo: entrada visível na página inicial, atalhos de decisão dentro do anúncio no painel lateral, continuidade autenticada do contexto público em Onde comprar, e critérios conservadores de cotação no fluxo já existente. O preço observado na extensão não é importado como venda ou cotação confirmada. A versão 0.16.0 usa o painel existente e mantém suas ferramentas avançadas; os acessos diretos não substituem os motores financeiros.

Para homologar: abrir busca e anúncio, comparar, simular lucro, abrir Onde comprar com a referência e retornar a um estudo já salvo. Registre cotação incompatível, lote acima do capital, preço sem frete e cotação completa; confirme que o Radar não incentiva compra nem rascunho enquanto as condições falham. Depois instalar o pacote 0.16.0 e validar com uma conta real autorizada, sem publicar nem editar Ads.

## Decisões de segurança comercial

- Cotação explicitamente incompatível continua no histórico, mas não recebe estimativa de margem, destaque de compra ou ação para montar anúncio. Preço preliminar ou frete em aberto mantêm a confirmação pendente.
- Sem giro conhecido, simula-se apenas o menor lote. Com giro conhecido, conserva-se o limite de caixa/giro. Não inferir demanda mensal de concorrente a partir de contador acumulado.
- Mercado Ads: esta versão não ativa grupos, não coloca produto em campanha e não eleva verba. A API bloqueia essas três ações, inclusive de versões antigas da UI. Continua a pausa individual com confirmação e verificação da conta. Recomendações são para revisão; o orçamento do Mercado Ads é uma média, não um limite diário garantido.
- MCP, assinatura, publicação na Chrome Web Store e deploy permanecem fora desta entrega.

## Validação local

A suíte unitária, o typecheck e o build foram executados. As suítes Chromium usam dados sintéticos e preservam os caminhos de conta, calculadora, comparação e acesso à cotação. Rodar o workflow completo da branch e confirmar a versão implantada antes de lançar. Nenhum dado de conta real foi usado nos testes.
