# Innovae Digital — Immersive Experience V7

Atualização da experiência institucional da Innovae Digital com navegação flutuante em glassmorphism, abertura cinematográfica que monta a logomarca original e cena gráfica procedural com perspectiva 3D.

## Identidade visual

- Paleta exclusiva: amarelo `#FFF200`, branco e preto. Tons intermediários são apenas variações neutras de preto/branco.
- Logomarca original preservada; a abertura usa recortes animados do mesmo arquivo, sem redesenhar ou deformar o símbolo.
- Nicho visual: design gráfico, identidade visual, social media, impressos, PDV e comunicação visual.
- Não foi criada página pública de portfólio.

## Experiência visual

- Página de visualização do cliente alinhada ao mesmo sistema visual da página inicial: navegação flutuante com glassmorphism, hero editorial, mockups 3D de peças gráficas e parallax pelo cursor.
- Orçamento, status do projeto e pagamento permanecem funcionais e preservam o layout documental para leitura.

- Barra superior flutuante em caixa translúcida com blur e redução suave ao rolar.
- Abertura cinematográfica com montagem da logomarca em fragmentos, órbitas e varredura de luz amarela.
- Cena Canvas 2D com projeção em perspectiva de cartazes, provas impressas, folhas em camadas, partículas, filamentos e escultura de infinito.
- Elementos gráficos 3D em CSS com resposta ao cursor, transições e movimento de rolagem.
- Revelação de seções com profundidade e blur controlado.
- Respeito a `prefers-reduced-motion`; animação da cena pausa quando a aba fica oculta.
- Sem dependência adicional de Three.js/WebGL ou novo pacote npm.

## Arquivos incluídos

- `index.html` — página principal, painel administrativo e interface do sistema.
- `briefing.html` — formulário de briefing.
- `cliente.html` — página pública de orçamento/pagamento.
- `api/` — rotas Vercel, incluindo autenticação/API e pagamentos.
- `lib/firebase-api.js` — integração Firebase Admin e regras de acesso da API.
- `server.js` — servidor Express para execução local.
- `[...path].js` — handler compatível com roteamento serverless.
- `package.json` e `package-lock.json` — dependências do projeto.
- `vercel.json` — configuração de deploy.
- `.env.example` — nomes das variáveis necessárias, sem credenciais.
- `service-worker.js`, `manifest.webmanifest`, `app-icon.svg` — suporte PWA/cache.
- `logo-innovae.png`, `logo-innovae.webp` e variações originais — arquivos da marca.

## Atualização no GitHub/Vercel

1. Faça backup do repositório atual.
2. Extraia este ZIP preservando a estrutura de pastas.
3. Envie todos os arquivos e pastas para a raiz do repositório, substituindo os arquivos correspondentes.
4. Não envie `.env`, chaves privadas, tokens ou JSON de conta de serviço.
5. Confira as variáveis em Vercel → Settings → Environment Variables.
6. Faça commit e aguarde o deploy.

## Variáveis de ambiente

Use `.env.example` como referência. Os valores reais devem permanecer apenas nas variáveis de ambiente da Vercel: `FIREBASE_SERVICE_ACCOUNT_JSON`, `OWNER_EMAIL`, `FIREBASE_PROJECT_ID`, `INFINITEPAY_API_KEY`, `INFINITEPAY_HANDLE` e `APP_BASE_URL`.

## Testes pós-deploy

- Abertura e navegação no desktop e celular.
- Página de briefing e envio pelo WhatsApp.
- Login e autenticação Firebase.
- Cadastro e gerenciamento de usuários/orçamentos.
- Link público do orçamento e visualização no celular.
- Checkout InfinitePay, retorno e atualização do status.
- Painel de métricas/armazenamento e recursos administrativos.

A camada visual foi atualizada sem substituir os módulos de backend, autenticação, banco de dados e pagamento recebidos no arquivo de origem.
