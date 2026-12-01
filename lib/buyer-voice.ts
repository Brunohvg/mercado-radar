// O que os compradores perguntam e reclamam de um anúncio, agrupado por tema.
// Puro e sem IA: palavras-chave em português, só conta o que está escrito e
// diz exatamente quantas perguntas ou opiniões caíram em cada tema.

export type VoiceInput = {
  questions: Array<{ text: string; answered: boolean; date?: string | null }>;
  reviews: Array<{ text: string; rate: number | null; date?: string | null }>;
};

export type VoiceTheme = {
  key: string;
  label: string;
  questions: number;
  complaints: number;
  examples: string[];
  fix: string;
};

export type BuyerVoice = {
  questionsRead: number;
  reviewsRead: number;
  negativeReviews: number;
  themes: VoiceTheme[];
};

const THEMES: Array<{ key: string; label: string; words: RegExp; fix: string }> = [
  { key: "voltage", label: "Voltagem e energia", words: /\b(voltagem|volts?|110|127|220|bivolt|tomada|pilha|bateria|carregador|watts?)\b/, fix: "Coloque a voltagem e a alimentação no título e na ficha técnica." },
  { key: "size", label: "Tamanho e medidas", words: /\b(tamanho|medida|medidas|mede|largura|altura|comprimento|diametro|grossura|espessura|cm|mm|metros?|polegadas?|numero|n[ºo°]?\s?\d+)\b/, fix: "Informe as medidas exatas na ficha e numa foto com régua ou referência." },
  { key: "quantity", label: "Quantidade na embalagem", words: /\b(quantas?|quantidade|unidades?|pecas?|vem quantos?|pacote|kit|caixa com|rolos?)\b/, fix: "Deixe claro no título quantas unidades vêm (ex.: \"Kit 100 unidades\") e mostre na primeira foto." },
  { key: "color", label: "Cor e modelo", words: /\b(cor|cores|colorido|modelo|estampa|tem em|outra cor|disponivel em)\b/, fix: "Liste as cores e modelos disponíveis; se houver variações, crie um anúncio para cada uma." },
  { key: "material", label: "Material e composição", words: /\b(material|feito de|aluminio|aco|inox|plastico|metal|algodao|poliester|tecido|madeira|composicao)\b/, fix: "Coloque o material na ficha técnica e na descrição." },
  { key: "compat", label: "Compatibilidade e uso", words: /\b(serve|serve para|compativel|funciona|da para|pode usar|usar em|aplicador|como usa|instrucoes?)\b/, fix: "Explique na descrição para que serve e com o que é compatível." },
  { key: "delivery", label: "Prazo e envio", words: /\b(prazo|entrega|chega|frete|envio|enviam|correios|retirar|demora|atras(o|ou|ada))\b/, fix: "Confira o prazo de postagem e se o anúncio está com o envio mais rápido que você consegue cumprir." },
  { key: "stock", label: "Estoque e pronta entrega", words: /\b(estoque|pronta entrega|disponivel|tem ainda|acabou|repor)\b/, fix: "Mantenha o estoque do anúncio igual ao que você tem de verdade." },
  { key: "invoice", label: "Nota fiscal e garantia", words: /\b(nota fiscal|nf|nfe|garantia|troca|devolu[cç](ao|oes))\b/, fix: "Diga na descrição se emite nota e qual é a garantia." },
  { key: "quality", label: "Qualidade e defeito", words: /\b(defeito|quebrad[oa]|quebrou|frágil|fragil|ruim|pessima|pessimo|fraco|fraca|soltou|veio errado|diferente da foto|nao funciona|nao serve|falso|falsificado|qualidade)\b/, fix: "Revise o fornecedor e o que a foto promete; reclamação de qualidade derruba a reputação." },
  { key: "package", label: "Embalagem e avaria", words: /\b(embalagem|amassad[oa]|avariad[oa]|veio aberto|mal embalado|faltando|faltou|incompleto)\b/, fix: "Reforce a embalagem e confira a quantidade antes de enviar." },
];

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const short = (s: string) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > 140 ? t.slice(0, 137) + "…" : t;
};

/** Opinião negativa: nota 1 a 3. Sem nota, não conta como reclamação. */
export const isNegative = (rate: number | null) => rate != null && rate <= 3;

export function buyerVoice(input: VoiceInput): BuyerVoice {
  const negative = input.reviews.filter((r) => isNegative(r.rate) && r.text.trim());
  const themes: VoiceTheme[] = THEMES.map((t) => {
    const qs = input.questions.filter((q) => t.words.test(strip(q.text)));
    const cs = negative.filter((r) => t.words.test(strip(r.text)));
    return {
      key: t.key,
      label: t.label,
      questions: qs.length,
      complaints: cs.length,
      examples: [...cs.map((r) => short(r.text)), ...qs.map((q) => short(q.text))].slice(0, 3),
      fix: t.fix,
    };
  })
    // Um tema só aparece com repetição: 2 perguntas ou 1 reclamação.
    .filter((t) => t.complaints >= 1 || t.questions >= 2)
    // Reclamação pesa mais que pergunta: afeta reputação e devolução.
    .sort((a, b) => b.complaints * 3 + b.questions - (a.complaints * 3 + a.questions));
  return { questionsRead: input.questions.length, reviewsRead: input.reviews.length, negativeReviews: negative.length, themes };
}
