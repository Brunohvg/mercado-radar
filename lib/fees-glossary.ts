// Explicações em português simples para o que o Mercado Livre cobra e para impostos de quem vende no CPF.
// Orientação geral, sem números que mudam sem aviso (percentuais de tarifa variam por categoria).

import type { BillingKind } from "@/lib/billing-check";

export const BILLING_HELP: Record<BillingKind, string> = {
  saleFee:
    "Comissão do Mercado Livre em cada venda. A porcentagem depende da categoria e do tipo de anúncio (Clássico é menor; Premium é maior e dá parcelamento sem juros ao comprador). Em produtos baratos ainda há um valor fixo por unidade. Já sai do dinheiro de cada venda.",
  shipping:
    "Sua parte no frete pelo Mercado Envios. Acima de R$ 79 o frete é grátis para o comprador e você paga uma parte; abaixo disso, normalmente quem paga é o comprador. Cobranças extras de envio aparecem quando o pacote vai mais longe ou tem peso e medidas diferentes do anunciado: confira as medidas do pacote no anúncio.",
  ads: "O que você gastou com anúncios patrocinados (Mercado Ads), por clique. Bonificação de publicidade é crédito que o próprio Mercado Livre dá e que abate esse gasto.",
  other:
    "Cobranças que o Mercado Livre identifica só por código no resumo, como tarifas de devolução ou serviços. O detalhe de cada uma está em Faturamento, no Mercado Livre.",
};

export const BILLING_BASICS = [
  "A fatura é o extrato do mês: junta tudo o que o Mercado Livre cobrou. Quase tudo já foi descontado do dinheiro de cada venda; a fatura só cobra à parte o que não foi descontado.",
  "Bonificação e estorno são dinheiro que volta: tarifa devolvida em venda cancelada ou devolvida, desconto de campanha ou crédito de publicidade.",
  "O lucro do Radar usa as tarifas de cada venda. A conferência com a fatura mostra se o que o Mercado Livre cobrou no fim bateu com esse cálculo.",
];

export const CPF_TAX_GUIDE: Array<{ title: string; text: string }> = [
  {
    title: "Vender no CPF",
    text: "Vender de vez em quando no CPF é comum. Comprar para revender com frequência, porém, é atividade de comércio, e o caminho indicado é se formalizar. No CPF não há imposto descontado em cada venda, mas o que você recebe entra na sua declaração de Imposto de Renda, e um contador diz como declarar.",
  },
  {
    title: "MEI: imposto fixo por mês",
    text: "No MEI você paga um valor fixo por mês (o DAS), que não depende de quanto vendeu. Para comércio, ele é a contribuição ao INSS (5% do salário mínimo) mais R$ 1 de ICMS. Você ganha CNPJ, aposentadoria e auxílios do INSS, e a sua atividade precisa estar na lista de ocupações permitidas.",
  },
  {
    title: "Teto do MEI",
    text: "O MEI pode faturar até R$ 81 mil por ano. No ano em que você abre, o teto é de R$ 6.750 por mês de atividade, contando o mês de abertura como mês cheio. Conta tudo o que você vende, dentro e fora do Mercado Livre.",
  },
  {
    title: "Se passar do teto",
    text: "Até 20% acima (até R$ 97.200), você paga um DAS complementar sobre o que passou e vira microempresa no ano seguinte. Mais de 20% acima, a mudança vale desde o início do ano, com impostos de microempresa sobre tudo: nesse caso, procure um contador logo.",
  },
  {
    title: "Nota fiscal",
    text: "Na venda para pessoa física, o MEI é dispensado de emitir nota na maioria dos casos. Na venda para empresa (CNPJ), precisa emitir.",
  },
  {
    title: "No Radar",
    text: "Em Configurações, deixe o imposto sobre a venda em 0% se vende no CPF ou é MEI, porque o DAS é fixo e não sai de cada venda. Se virar microempresa no Simples Nacional, coloque a sua alíquota efetiva (no comércio, começa em 4%).",
  },
];

export const TAX_DISCLAIMER = "Orientação geral para você se organizar, não é consultoria contábil. Antes de decidir, confirme com um contador.";
