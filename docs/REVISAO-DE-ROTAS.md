# Rotas e telas do Radar

A comparação do conjunto de páginas publicado com as versões em `main` e `homolog` não apontou rotas de página duplicadas para eliminar. Endereços iguais podem renderizar código novo. Nomes como `/dashboard`, `/competitors` e `/opportunities` aparecem em testes isolados, não como rotas da aplicação.

| Jornada | Entrada oficial | O que deve continuar |
| --- | --- | --- |
| Criar anúncio | `/assistente-anuncios` | Rascunhos e referências da extensão abrem no fluxo principal |
| Assistente avançado | Mesmo endereço, com `modo=completo` ou contexto válido de concorrente/cotação | Referências e cotações antigas mantêm o preenchimento |
| Buscar ficha do catálogo | `/assistente-anuncios/catalogo` | Retorno preserva os dados permitidos; busca não é publicação |
| Calcular lucro | `/analisar` | Pontos de partida diferentes para anúncio existente ou produto novo/kit |
| Publicidade | `/publicidade` | Mesma URL em atualizações; não criar atalho para a tela anterior |
| Extensão | `/extensao` e `/extensao/conectar` | Instalação e conexão são ações diferentes; não remover a rota de conexão |
| Compras | `/reposicao`, `/estoque`, `/produtos`, `/fornecedores`, `/onde-comprar` | Fila de compra, capital em estoque, custos, cadastro e cotações têm funções diferentes |

Não transformar parâmetros desconhecidos em opções de modo. Se uma tela for efetivamente substituída no futuro, manter o endereço apontando para a substituta, migrar links internos e preservar rascunhos antes de remover a interface antiga. O retorno OAuth é um contrato de integração, não uma tela do menu.
