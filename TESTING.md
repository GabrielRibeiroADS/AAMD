# Como testar esta versao

## Abrir no seu computador

Em um PowerShell na pasta do projeto:

```powershell
cd D:\Codigos\bot-ia
npm install
npm run desktop
```

`desktop` agora abre o Tauri; nao usa Electron. Se `cargo` nao for reconhecido, reabra o terminal.
Sem compilar a interface nativa, voce tambem pode usar `npm run app` e abrir a URL local exibida no terminal.

O instalador Windows desta versao fica em `src-tauri/target/release/bundle/nsis/Live Trigger Desk_0.4.0_x64-setup.exe`.
O usuario do instalador nao precisa instalar Node, Rust, FFmpeg ou Whisper; WebView2 e necessario.
O modelo de voz e baixado separadamente. O instalador ainda nao e assinado.

### Instalar ou atualizar

1. Pare o bot e feche o aplicativo antes de executar o instalador 0.4.0.
2. Se voce ja usava a versao instalada, atualize no mesmo usuario do Windows. Os dados ficam separados dos arquivos do programa em `%APPDATA%\com.livetriggerdesk.desktop`.
3. Se voce usava somente `npm run desktop`, a primeira instalacao nao importa automaticamente a configuracao do repositorio. Escolha o microfone, configure as regras/modelo e entre com Google no aplicativo instalado.

Um modelo ja baixado pode ser reutilizado informando seu caminho na aba Avancado; nao e preciso baixa-lo novamente.
As configuracoes de desenvolvimento na pasta do projeto permanecem intactas. Nao desinstale nem apague sua pasta de dados para atualizar.

### Novo guia de configuracao

Na primeira abertura de uma instalacao nova, o guia aparece automaticamente. Quem ja tem configuracoes
pode reabri-lo pelo botao **Configuracao guiada**; atualizacoes nao apagam seus ajustes para exibir o guia.

1. Escolha a entrada e use o teste de tres segundos se quiser confirmar o som.
2. Selecione um modelo do catalogo e aguarde o download, ou mantenha o seu arquivo personalizado.
3. Revise as regras e mensagens. Valores avancados, IDs e cooldowns existentes sao preservados.
4. Entre com Google ou continue sem conta para fazer uma simulacao.
5. Clique em **Salvar e verificar preparacao** e **Concluir, sem iniciar**.

O bot continua parado, em So simular. Clique em Iniciar Bot para testar. Para envio real, pare, conecte o
Google, escolha Enviar no chat e confirme. O guia nao publica mensagens nem baixa modelos sem um clique.

### Linux

O arquivo `.exe` acima e apenas para Windows. Consulte [LINUX.md](LINUX.md) para encontrar os pacotes
AppImage/DEB gerados e valida-los na distribuicao do computador da live. Testes Node no WSL nao equivalem
a testar um instalador Linux na maquina de destino.

### Se aparecer "Tempo esgotado aguardando o backend local"

Esse erro acontece depois da compilacao, enquanto o Tauri espera o servidor local abrir.
A correcao de 12/09/2026 evita carregar todas as APIs Google nessa etapa: o modulo YouTube
so e carregado ao conectar a conta. O prazo de inicializacao agora e de 60 segundos,
e uma porta ocupada gera um erro explicito em vez de mudar silenciosamente de endereco.

Execute `npm run desktop` novamente para recompilar e usar o codigo corrigido. Nao precisa
reinstalar Rust/Node, excluir o cache de compilacao ou apagar suas configuracoes.
Se falhar novamente, confira o diagnostico (na pasta do projeto):

```powershell
Get-Content .\runtime\tauri-backend.log -Tail 40
```

O log agora registra o executavel Node, os caminhos locais e a URL quando o servidor fica pronto.
Essa correcao esta incluida no instalador 0.3.1. O instalador 0.3.0 de 10/09 foi mantido como versao anterior.

## 1. Testar sem conta e sem audio

1. Na aba Simples escolha **Teste por texto** e **So simular**.
2. Crie uma regra com gatilho `teste` e mensagem `Funcionou!`.
3. Clique em **Verificar preparacao** e depois em **Iniciar Bot**. Ambos salvam suas alteracoes.
4. Digite `teste` no campo de teste e clique em **Testar frase**.
5. Confira a transcricao, o contador de gatilhos e o log `[dry-run] enviaria ao chat: Funcionou!`.
6. Clique em **Parar Bot**. O campo de envio de frases deve ficar desabilitado.

Nao e feita nenhuma chamada ao Google ou a OpenAI nesse fluxo.

## 2. Testar audio e desempenho

1. Com o bot parado, escolha Whisper Local, mantenha So simular e liste os dispositivos.
2. Escolha o microfone ou o retorno/cabo virtual correto da live.
3. Clique em **Testar audio por 3 segundos** e fale. O teste captura somente localmente, sem salvar audio.
4. Selecione/baixe o modelo pelo catalogo. Um modelo que voce ja configurou manualmente continua preservado.
5. Verifique a preparacao e inicie. O primeiro carregamento pode demorar; **Cancelar inicio** continua disponivel.
6. Fale os gatilhos e acompanhe as transcricoes. Na aba Avancado, o motor deve ser **Persistente**.
7. Teste Parar/Iniciar algumas vezes. Nao devem aparecer transcricoes de uma sessao anterior.

Para um teste repetivel sem microfone, forneca um WAV PCM 16 kHz mono:

```powershell
npm run test:whisper -- --audio=D:/whisper.cpp/samples/jfk.wav --model=D:/whisper.cpp/ggml-base.bin
```

O script imprime o mesmo PID e um unico tempo de carregamento nas duas inferencias. Os caminhos acima sao
dos arquivos encontrados nesta maquina; em outro computador, substitua-os pelos seus. O teste nao mede
qualidade em portugues nem garante tempo real com Large v3. Modelos maiores usam mais RAM e processamento.

## 3. Google e live real — validacao manual

1. Pare o bot. Veja **Como usar** para configurar uma credencial OAuth Desktop, caso ainda esteja ausente.
2. Clique em **Entrar com Google**, escolha a conta do canal e autorize no navegador.
3. Confirme que o app mostra o nome correto do canal. Autorizacao salva sem verificacao nao significa conexao valida.
4. Abra uma live de teste com chat e so entao escolha **Enviar no chat**. O app pede confirmacao para os envios reais.
5. Confira um gatilho, os cooldowns e a parada. Uma mensagem ja recebida pelo YouTube nao pode ser desfeita.
6. Em caso de acesso revogado/expirado, pare o bot e use Verificar conta/Reconectar Google.

Whisper local nao cobra por transcricao. A opcao OpenAI cobra separadamente. Estourar cota do YouTube
interrompe os envios; nao e um mecanismo de cobranca automatica para continuar funcionando.
Veja os [limites oficiais do YouTube](https://developers.google.com/youtube/v3/determine_quota_cost).

## Verificacoes de desenvolvimento

```powershell
npm run check
npm test
npm run tauri:build
npm run test:package
```

Os testes cobrem parada, reinicio, erros de captura/chat, serializacao de inferencias, buffer de audio,
configuracoes, simulacao HTTP, callback PKCE/state, cancelamento OAuth, armazenamento DPAPI e downloads.
O teste DPAPI precisa do perfil normal do usuario Windows carregado; ambientes isolados podem bloquea-lo.
O teste do pacote tambem deve rodar no perfil normal, pois cria um backend separado com conexao local.

Em uma verificacao anterior, o dispositivo salvo diferia do listado pelo Windows. Use Listar dispositivos
para escolher a entrada atual antes do teste de voz; os nomes podem mudar ao trocar ou reconectar o headset.

O usuario confirmou o teste basico em sua live: fala "like", envio da mensagem, cooldown e parada.
Isso nao substitui testes prolongados nem verificacoes de outras contas/dispositivos.

Pendente para publicacao: assinatura de codigo, requisitos de verificacao OAuth e
disponibilizacao das fontes/licencas dos binarios de terceiros. Atualizacao automatica nao foi configurada.

## Validacao realizada nesta entrega (10/09/2026)

- 21 testes automatizados aprovados e 43 arquivos JavaScript com sintaxe verificada.
- Abas, simulador, parada, erro de validacao, tutorial e exportacao conferidos no navegador com Playwright.
- Backend do pacote testado com configuracao temporaria e PATH sem as ferramentas de desenvolvimento.
- Whisper do pacote: duas inferencias com o mesmo PID; modelo Base carregado em 1,3 s e inferencias em 1,065 s / 0,937 s no audio de exemplo.
- Tokens ficticios protegidos/desprotegidos com DPAPI no perfil normal do Windows.

Esses tempos sao um teste local com o modelo Base, nao uma promessa de desempenho do Large v3.
Nao foram capturados sons do seu microfone, feitas autorizacoes reais no Google nem publicadas mensagens na sua live.

## Regressao de inicializacao (12/09/2026)

- 25 testes automatizados aprovados e 44 arquivos JavaScript com sintaxe verificada.
- Novos testes conferem carregamento sem SDK Google antecipado, log da URL, encerramento por stdin e diagnostico de porta ocupada.
- Inicializacao do cliente OAuth/YouTube verificada com credencial ficticia, sem chamadas ao Google.
- Janela Tauri conferida pelo comando `npm run desktop -- --no-watch`, com o bot parado. O log registrou o servidor pronto em 115 ms apos entrar na rotina de inicializacao (nao inclui compilacao nem carregamento do WebView).

## Instalador 0.3.1 (12/09/2026)

- Build NSIS concluido com a correcao de inicializacao, versao 0.3.1 confirmada no executavel e no instalador.
- 25 testes aprovados, 44 arquivos JavaScript verificados e teste isolado do pacote aprovado (ferramentas, simulacao e encerramento).
- Arquivos da interface e da correcao conferidos contra os recursos empacotados. Configuracoes, tokens e modelos pessoais nao foram incluidos.
- Tamanho: 91.082.516 bytes (91,08 MB). Sem assinatura digital. O instalador 0.3.0 foi preservado.
- SHA-256: `97D5E7378B7B35A46FBFC36E947FDA31C2F41447CAFBE90975E239DB7401BA51`.

O instalador foi gerado, mas nao foi executado automaticamente nesta etapa. Siga as instrucoes de instalacao acima.

## Guia e preparacao Linux — 0.4.0 (13/09/2026)

- 33 testes aprovados no Windows e em Ubuntu 24.04/WSL; 49 arquivos JavaScript com sintaxe verificada.
- Guia conferido no navegador: primeira abertura, etapas, edicao de regra, pular Google, conferencia,
  conclusao sem iniciar, reabertura sem repetir o guia e simulacao de `like` com a mensagem configurada.
- Recuperacao de entrada ausente no cofre Linux e falha de cofre testadas com provedor ficticio, sem
  salvar tokens reais. A integracao com o cofre de um desktop Linux ainda precisa ser validada.
- A limpeza dos testes de inicializacao encerra o processo antes de remover sua pasta temporaria,
  evitando travamento no Windows quando uma verificacao anterior falha ou demora.
- A receita Docker gera recursos Linux separados e nao inclui credenciais de usuario, modelos ou regras
  pessoais. A compilacao Linux foi bloqueada por um erro de inicializacao do Docker existente; nao houve
  reset nem remocao de containers/volumes. Detalhes e proximos passos em [LINUX.md](LINUX.md).

Nenhuma mensagem real foi publicada, nenhuma conta Google foi autenticada e o instalador nao foi
executado automaticamente durante esta verificacao. A sua configuracao de desenvolvimento foi preservada.

### Instalador Windows 0.4.0

- Build NSIS concluido; versao 0.4.0 confirmada no instalador.
- Teste do pacote final aprovado: FFmpeg/Whisper incluidos, backend isolado em teste por texto e
  So simular, um gatilho processado e encerramento via stdin com codigo zero.
- Os 37 arquivos de `src` e `app-ui` correspondem aos recursos preparados para o build, incluindo o
  guia e a correcao para uma entrada ausente no cofre Linux. Os 49 arquivos JavaScript passaram na verificacao de sintaxe.
- Sem Electron, configuracoes, regras, modelos ou tokens pessoais no pacote. A credencial OAuth Desktop
  do aplicativo e um recurso de distribuicao separado dos tokens de autorizacao de cada usuario.
- Tamanho: 91.065.938 bytes (91,07 MB). Sem assinatura digital. O instalador 0.3.1 foi preservado.
- SHA-256: `69BCA05E76F399BCF40F6FD84CDA6E2F0462BD440A789722FBFF9BD2C84F916E`.

Arquivo: `src-tauri/target/release/bundle/nsis/Live Trigger Desk_0.4.0_x64-setup.exe`.
O teste do pacote nao substitui instalar e abrir o programa no computador de destino; o instalador nao
foi executado automaticamente. Este arquivo e apenas para Windows; veja os pacotes Linux abaixo.

## Pacotes Linux 0.4.0 (25/09/2026)

- Docker Desktop voltou a responder apos preservar os sockets temporarios bloqueados; houve recorrencia
  apos encerramentos posteriores. Os caminhos dos backups e a limitacao estao em [LINUX.md](LINUX.md).
- Build em Ubuntu 22.04 no Docker: 49 arquivos JavaScript verificados e 34 testes automatizados aprovados.
  O teste do pacote passou com FFmpeg e Whisper incluidos, gatilho em So simular e encerramento do backend.
- DEB x64 gerado, metadados lidos do arquivo comprimido e indice conferido: versao 0.4.0, Node, backend,
  ferramentas de audio e permissoes de execucao. AppImage x64 gerado e identificado como ELF.
- Recursos preparados de ambos os formatos contem o guia, a credencial OAuth Desktop e as ferramentas
  Linux; nao contem `.env`, tokens, regras pessoais ou o modelo Large v3.
- DEB: 166.819.272 bytes; SHA-256 `69BA420F9550277C6F96A4A4DEB925881C45473FE11D14FD28EDE4312E8ABF0A`.
- AppImage: 198.404.600 bytes; SHA-256 `506F67E8A118E8AA50409E3968362755CC033A3204483D5D3B24B38213B55CFB`.

Ainda falta instalar e abrir no desktop Linux de destino e validar janela, audio, cofre real e Google com
a conta do canal. Os pacotes nao foram instalados automaticamente, e nenhuma mensagem real foi enviada.
