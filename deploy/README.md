# Innovae Digital — Firebase

Aplicação de orçamento, gestão de usuários e acompanhamento de clientes.

## Banco e autenticação

- Cloud Firestore para orçamentos, materiais e perfis de usuários.
- Firebase Authentication (e-mail/senha) para autenticação.
- Firebase Admin SDK somente no backend (Vercel ou servidor Node local).
- O Firestore permanece fechado para acesso direto pelo navegador; o backend usa Admin SDK.
- O usuário principal é `davidpt62@gmail.com` (David P. Tomé), com perfil `owner` sincronizado automaticamente na primeira consulta, desde que essa conta exista no Firebase Authentication. A rotina de listagem remove o acesso legado `david@innovae.com` e seu perfil residual, conforme solicitado pelo proprietário.

## Configuração na Vercel

Configure as variáveis de ambiente abaixo em **Settings → Environment Variables**:

- `FIREBASE_SERVICE_ACCOUNT_JSON`: conteúdo integral do JSON da conta de serviço Firebase Admin SDK. Nunca coloque esse JSON no GitHub ou no frontend.
- `OWNER_EMAIL`: `davidpt62@gmail.com` (opcional; esse é o padrão no código).
- `INFINITEPAY_API_KEY`: chave secreta do Checkout Integrado InfinitePay; somente no servidor.
- `INFINITEPAY_HANDLE`: InfiniteTag sem `$`; para esta conta, `innovae-digital`.
- `APP_BASE_URL`: domínio público do site, sem barra final (opcional na Vercel quando o host encaminhado estiver disponível).

Depois faça um novo deploy. A variável deve estar disponível no ambiente Production.

## Configuração local (opcional)

1. Copie `.env.example` para `.env`.
2. Substitua `FIREBASE_SERVICE_ACCOUNT_JSON` pelo JSON real da conta de serviço, em uma única linha JSON válida.
3. Execute `npm install` e `npm start`.
4. Acesse `http://localhost:3000`.

Nunca envie `.env`, a chave privada ou o JSON da conta de serviço para o GitHub.

## Primeiro acesso

A conta `davidpt62@gmail.com` deve existir no Firebase Authentication com o método E-mail/senha ativado. O perfil do proprietário é provisionado automaticamente no primeiro carregamento da lista de usuários. A tela de login mostra o nome e a função; o e-mail é usado internamente como identificador de autenticação.

## Cadastro de colaboradores

Somente o proprietário autenticado pode criar e remover usuários. Os novos usuários recebem a função `operator`, e as senhas são gerenciadas exclusivamente pelo Firebase Authentication. O backend não armazena senhas.

## Coleções Firestore

- `users/{uid}`: perfil, e-mail, nome, função e estado do usuário.
- `quotes/{quoteId}`: orçamentos e dados de acompanhamento.
- `settings/materials`: lista de materiais.

As coleções são criadas automaticamente na primeira gravação.

## Publicação

Envie o conteúdo desta pasta para o repositório GitHub conectado à Vercel. A Vercel detectará `package.json` e instalará as dependências.

## Observações de segurança

- Não altere as regras do Firestore para liberar leitura/escrita pública. O backend utiliza Firebase Admin SDK, que ignora as regras do cliente e valida tokens de autenticação.
- A rota pública de consulta de orçamento por ID existe para os links dos clientes. Os demais endpoints de gestão exigem autenticação.
- Fotos de referência são comprimidas no navegador para limitar o tamanho dos documentos Firestore.
- Este projeto começa sem orçamentos, usuários internos adicionais ou materiais personalizados. A conta proprietária existente no Firebase Authentication é mantida.


## Pagamento e confirmação automática InfinitePay

- O link público do orçamento apresenta o valor final com desconto e um botão para abrir o Checkout Integrado da InfinitePay.
- O Checkout Integrado é hospedado pela InfinitePay. O cliente escolhe Pix ou cartão e vê o QR Code/Pix Copia e Cola dentro do checkout; a API não devolve o código Pix para ser copiado diretamente no site.
- O backend cria uma cobrança individual com `order_nsu`, `single_payment` e o valor calculado no Firestore (em centavos). O valor não é aceito do navegador.
- A InfinitePay envia o webhook para `/api/payment-webhook`. Como o webhook não possui assinatura, o servidor nunca confia apenas no evento: confirma os dados em `POST /payment_check`, conferindo `order_nsu`, `transaction_nsu`, `slug` e o valor da cobrança antes de marcar o orçamento como pago.
- O cliente retorna para o link do orçamento; enquanto aguarda, a página consulta o status periodicamente. Quando a confirmação segura chega ao Firestore, a página exibe a animação de pagamento confirmado.
- A confirmação automática depende da API Key e da InfiniteTag corretas e do endpoint público HTTPS. A API InfinitePay não oferece sandbox; para teste, faça primeiro uma cobrança real de baixo valor (mínimo informado pela InfinitePay) e depois estorne pelo aplicativo, se necessário.

## Monitoramento de uso do Firestore

O painel do proprietário consulta métricas oficiais do Cloud Monitoring para armazenamento de dados/índices e operações de leitura, gravação e exclusão, usando os tipos de métrica do recurso `firestore.googleapis.com/Database` (`document/read_ops_count`, `document/write_ops_count` e `document/delete_ops_count`). Os limites de referência exibidos são as cotas gratuitas do Firestore Standard: 1 GiB armazenado, 50.000 leituras/dia, 20.000 gravações/dia e 20.000 exclusões/dia. A cota de transferência de saída é 10 GiB/mês, mas não é exibida neste painel. As cotas são referências do nível gratuito, não limites universais do produto; a aplicação pode ficar sujeita às condições do plano e da conta. A franquia de saída de rede (10 GiB/mês no nível gratuito) não está incluída no painel. O indicador de armazenamento é o espaço de dados e índices do Firestore, não memória RAM de um servidor. As métricas do Cloud Monitoring podem atrasar alguns minutos.

Para corrigir `Permission denied` e habilitar o monitoramento no Google Cloud:

1. Abra o projeto `innovaesystem` no Google Cloud Console e confirme o ID do projeto no seletor superior.
2. Acesse **APIs e serviços → Biblioteca**, pesquise **Cloud Monitoring API** e clique em **Ativar** (`monitoring.googleapis.com`). Se já estiver ativa, não é necessário fazer nada nesta etapa.
3. Acesse **IAM e administrador → IAM** e clique em **Conceder acesso**.
4. No campo **Novos principais**, cole o e-mail exato da conta de serviço mostrado no painel, na linha **Conta que precisa da permissão Monitoring Viewer**. Esse e-mail vem do campo `client_email` do JSON armazenado em `FIREBASE_SERVICE_ACCOUNT_JSON` na Vercel.
5. Em **Selecionar um papel**, escolha **Monitoring → Monitoring Viewer** (`roles/monitoring.viewer`). É uma permissão somente de leitura, necessária para consultar séries temporais do Cloud Monitoring.
6. Clique em **Salvar**. Aguarde alguns minutos e atualize o painel da Innovae como proprietário.
7. Se o e-mail da conta de serviço não aparecer no painel, abra Vercel → Project → Settings → Environment Variables e confirme que `FIREBASE_SERVICE_ACCOUNT_JSON` existe no ambiente Production e contém o JSON da conta de serviço do projeto `innovaesystem`. Não cole o JSON no GitHub, no chat ou em arquivos públicos.

Atalhos: [Biblioteca de APIs do Google Cloud](https://console.cloud.google.com/apis/library/monitoring.googleapis.com?project=innovaesystem) · [IAM do projeto innovaesystem](https://console.cloud.google.com/iam-admin/iam?project=innovaesystem).

A concessão do papel IAM e a ativação da API são alterações feitas no Google Cloud Console; não podem ser concluídas apenas substituindo os arquivos do site. Depois da autorização, as métricas podem levar alguns minutos para aparecer.

Se a API ainda não estiver habilitada, a conta não tiver o papel necessário ou o Google ainda não tiver publicado as amostras, o painel exibirá que as métricas estão aguardando configuração/disponibilidade, em vez de inventar valores.


## Atualização da lista de orçamentos entre dispositivos

- Após autenticar, o painel consulta novamente os orçamentos no Firestore (não depende da consulta inicial anterior ao token de sessão).
- A seção Links para clientes inclui o botão **Atualizar lista**.
- A lista também é atualizada quando o usuário retorna à aba no celular ou computador.
- A consulta de listagem continua protegida por Firebase Authentication; todos os dispositivos devem entrar com uma conta autorizada no mesmo projeto.

## Instagram oficial

O link oficial utilizado no site institucional e na página pública do orçamento é `https://www.instagram.com/innovae__digital/?hl=pt-br`.

## Rotas explícitas de pagamento na Vercel

Para evitar que o roteamento catch-all deixe de resolver o checkout em alguns deploys, o projeto também declara funções explícitas:
- `POST /api/payment/create` — cria/reutiliza o checkout;
- `POST /api/payment/confirm` — valida o retorno do checkout;
- `POST /api/payment-webhook` — recebe o webhook da InfinitePay;
- `GET /api/health` — diagnóstico de disponibilidade do backend.

A rota catch-all permanece para as demais operações do painel. Após publicar, valide `https://SEU-DOMINIO/api/health`; uma resposta JSON confirma que a função da Vercel foi encontrada. O endpoint de health também acessa o Firestore e pode retornar um erro JSON caso a credencial de serviço esteja inválida.
