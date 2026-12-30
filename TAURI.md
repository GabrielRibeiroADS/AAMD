# Live Trigger Desk com Tauri 2

A versao Tauri e a interface desktop principal do projeto. Ela usa o WebView2 do Windows e inicia o backend Node como um processo auxiliar oculto, preservando o motor de audio, regras e YouTube que ja estava validado.

A versao 0.4.0 adiciona um guia de primeira abertura e uma configuracao de build Linux separada.
No Linux, o Tauri usa WebKitGTK. O instalador nativo Linux ainda precisa de validacao: consulte [LINUX.md](LINUX.md).

## O que fica empacotado

- executavel nativo Tauri/Rust
- runtime Node usado apenas pelo motor local
- interface HTML/CSS/JavaScript
- dependencias de producao do backend
- FFmpeg, Whisper Server/CLI, DLLs e avisos de licenca da compilacao local
- configuracao OAuth Desktop do aplicativo, quando fornecida pelo responsavel pelo build

O Electron foi removido das dependencias. Os modelos Whisper nao acompanham o instalador: o usuario escolhe e baixa somente o que deseja pela interface. A compilacao FFmpeg completa pode aumentar bastante o instalador; isso e separado do consumo de memoria da interface.

## Desenvolvimento no Windows

Requisitos:

- Node.js 20.11 ou mais recente (testado com 24)
- Rust MSVC instalado pelo `rustup`
- Microsoft Edge WebView2 Runtime
- Visual Studio Build Tools com `Desktop development with C++`
- `ffmpeg`, `whisper-server` e `whisper-cli` da mesma compilacao para transcricao local

Instale as dependencias e abra o app:

```powershell
npm install
npm run tauri:dev
```

Se o terminal aberto antes da instalacao do Rust nao reconhecer `cargo`, feche e abra o terminal novamente.

## Gerar o instalador

```powershell
npm run tauri:build
```

O instalador NSIS e gerado em:

```text
src-tauri/target/release/bundle/nsis/
```

O script `scripts/prepare-tauri-backend.mjs` prepara automaticamente o runtime e os recursos usados pelo instalador.

As dependencias de producao seguem o `package-lock.json` com `npm ci --omit=dev`. Somente `rules.example.json`
e copiado: o `.env`, regras pessoais, modelos, gravacoes e tokens ficam fora do pacote. Uma credencial OAuth
so e incluida se for do tipo Desktop (`installed`), nunca um segredo de cliente Web.

Os executaveis de audio sao encontrados pelos caminhos do `.env` ou PATH. `BUILD_FFMPEG_PATH` permite
escolher uma compilacao FFmpeg menor durante o build. As DLLs e licencas originais devem acompanha-los.
`npm run setup:audio` cria uma copia local em `tools/` para desenvolvimento; nao instala nem remove ferramentas do sistema.

O Whisper inclui tambem as DLLs redistribuiveis MSVC x64/CRT/OpenMP da instalacao do Visual Studio.
`BUILD_MSVC_REDIST_X64` pode apontar para `VC/Redist/MSVC/<versao>/x64` no build. Nao se copiam DLLs de System32.
Essas copias locais precisam ser atualizadas em novos builds; consulte os
[termos e instrucoes de redistribuicao da Microsoft](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files).

Antes de distribuicao publica, revise as licencas dos binarios incluidos e forneca o codigo-fonte correspondente
quando exigido. O build local FFmpeg usado nos testes e GPL v3; os avisos ficam em `backend/tools/`.

As obrigacoes dos componentes tambem devem ser consideradas ao enviar uma copia privada para outra pessoa.

## Motor persistente e parada

`WHISPER_ENGINE=server` e o padrao. Carrega um modelo por sessao, expoe inferencia somente em loopback,
com caminho aleatorio por processo, e processa um trecho por vez. O painel mostra tempo de carregamento,
tempo de inferencia e atraso no modo live. `cli` continua como compatibilidade, com recarga por trecho.

Parar aborta a captura/inferencia, descarta a fila de chat e ignora eventos da sessao antiga. Nao pode desfazer
uma requisicao que o YouTube ja recebeu. Falhas fatais interrompem a sessao com erro visivel.
Retries de mensagens ocorrem somente diante de rate-limit explicito, ate tres tentativas; timeout ambiguo nao e repetido.

## Modelos Whisper disponiveis

- `Large v3 Turbo Q5`: recomendado para lives e menor latencia, cerca de 574 MB
- `Large v3 Q5`: maior fidelidade, cerca de 1,08 GB
- `Large v3 completo`: maior consumo de memoria e disco, cerca de 3,1 GB

O download vem do repositorio oficial `ggerganov/whisper.cpp` no Hugging Face. Antes da instalacao, o arquivo e validado com SHA-256. A transcricao ocorre localmente e nao gera cobranca por uso.

## OAuth integrado

O usuario final usa o cartao `Conta Google` e clica em `Entrar com Google`. O fluxo usa navegador externo, callback local, PKCE S256 e validacao de `state`. O token fica na pasta de dados do usuario e nunca e enviado para o frontend.

A porta padrao e automatica (`YOUTUBE_OAUTH_PORT=0`). Login pode ser cancelado. Autorizacao salva so aparece
como conectada apos uma verificacao bem-sucedida do canal. Em caso de erro, use Verificar conta ou Reconectar Google.
Tokens no Windows usam DPAPI CurrentUser; nao sao portaveis entre usuarios/maquinas. Tokens antigos em texto
simples sao migrados ao serem carregados. Desconectar remove a copia local; para revogar o acesso do aplicativo
no Google, use as permissoes da sua conta Google.

No Linux, novos tokens usam Secret Service (por exemplo, GNOME Keyring). O arquivo local guarda apenas uma
referencia ao cofre; nao ha fallback automatico para texto simples. O pacote inclui `secret-tool`, mas o cofre
deve estar disponivel/desbloqueado na sessao grafica. A migracao de tokens antigos so substitui o arquivo
depois de salvar no cofre. Desconectar remove tambem a entrada correspondente no cofre.

Dados do instalador: `%APPDATA%\\com.livetriggerdesk.desktop`. Desenvolvimento: pasta do repositorio.
Exportar configuracao nao inclui tokens, segredos ou o conteudo do `.env`; exportar logs pode incluir transcricoes.

Para distribuir publicamente, o responsavel pelo app ainda deve, uma unica vez:

1. manter um projeto Google Cloud do aplicativo
2. ativar a YouTube Data API v3
3. criar um OAuth Client do tipo `Desktop app`
4. configurar tela de consentimento, dominio e politica de privacidade
5. solicitar a verificacao dos escopos do YouTube
6. executar `npm run tauri:build` com `credentials/google-oauth-client.json` configurado

Enquanto o projeto OAuth estiver em modo de teste, apenas contas adicionadas como usuarios de teste conseguirao autorizar.

Para o caso de compartilhar com poucas pessoas conhecidas, confirme se o projeto se enquadra em uma
[excecao de verificacao do Google](https://support.google.com/cloud/answer/13464323?hl=en).
Publicar o status como In Production e obter verificacao sao coisas diferentes; um app nao verificado pode
continuar mostrando avisos e ter limite de usuarios. Em Testing, a autorizacao dos escopos do YouTube,
inclusive o refresh token, expira apos sete dias. Veja [audiencia e status do OAuth](https://support.google.com/cloud/answer/15549945?hl=en).
Nao foi alterada a configuracao do projeto Google automaticamente nesta entrega.

## Limites desta entrega

- O instalador local nao tem assinatura de codigo nem atualizacao automatica. Atualize manualmente executando o novo instalador; as configuracoes ficam na pasta de dados separada.
- Publicacao/verificacao OAuth, certificado de assinatura e hospedagem de atualizacoes dependem de contas e decisoes do responsavel pelo app.
- Testes automaticos usam contas/tokens ficticios. O usuario confirmou o fluxo basico na sua live (fala, envio, cooldown e parada); testes prolongados, outras contas, cota e captura do OBS precisam de validacao nos respectivos cenarios.
- Whisper local nao tem cobranca de transcricao. OpenAI tem cobranca separada. OAuth nao remove os limites da YouTube Data API nem ativa pagamento automatico ao ultrapassar a cota.
