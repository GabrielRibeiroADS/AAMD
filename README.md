# AAMD — All Admins Must Die

**[Baixar o AAMD para Windows ou Linux](https://github.com/GabrielRibeiroADS/bot-ia/releases/latest)** · [Guia de instalação e uso](AAMD.md)

O AAMD reconhece frases na sua live do YouTube e publica mensagens no chat conforme as regras que você configurar.
Versão 0.5.0 (Tauri 2). Para começar, use o modo de simulação.
Inclui verificacao de preparacao, teste de audio, simulador por texto na interface, Whisper persistente,
cancelamento de sessoes/downloads, recuperacao de OAuth e exportacao sem credenciais.

Agora inclui **configuracao guiada na primeira abertura**, preservando configuracoes existentes.
O guia passa por audio, modelo, regras, Google e conferencia; termina em simulacao, sem iniciar o bot.
O empacotamento Linux e separado do Windows, com bibliotecas locais e integracao com o cofre de senhas.
O pacote Linux x64 foi gerado, mas ainda precisa ser validado na distribuicao de destino: veja [LINUX.md](LINUX.md).

## Para quem recebe o aplicativo pronto

Instale/abra o pacote do seu sistema e siga a Configuracao guiada. Nao instale Node, Rust ou ferramentas de desenvolvimento.
Escolha a entrada de audio, baixe um modelo pelo app, revise as regras e entre com Google quando quiser enviar no chat.
Os instaladores não incluem credenciais. Para publicar no chat, siga **Como usar → Como configurar suas credenciais Google do zero**.
Use o canal que deve publicar as mensagens e mantenha uma live com chat ativa nesse canal.

O responsavel pelo app ainda precisa permitir o acesso dessa conta no projeto Google. O app nao cria projetos
Cloud nem libera cotas automaticamente. Para uso privado, nao e necessario publicar em uma loja de aplicativos.

Este projeto cria um bot que:

1. escuta/transcreve o audio da live
2. detecta palavras ou frases configuradas
3. dispara mensagens automaticamente no chat da live do YouTube

O bot tem quatro fontes:

- `stdin`: voce digita frases no painel (em simulacao) ou no terminal, sem audio real
- `ffmpeg-whispercpp`: captura audio e transcreve localmente com `whisper.cpp`
- `ffmpeg-whispercpp-live`: captura audio em fluxo continuo para reduzir latencia
- `ffmpeg-openai`: captura audio e transcreve com a API da OpenAI

## O que ja esta pronto

- autenticacao OAuth com a conta do YouTube
- descoberta automatica da live ativa e do `liveChatId`
- envio de mensagens no chat
- regras com varias palavras-chave
- normalizacao de texto para reduzir erro com maiusculas/acentos
- cooldown por regra e cooldown global para evitar spam
- modo offline/local com `whisper.cpp`
- modo seguro `dry-run`
- painel local no navegador para iniciar/parar o bot, editar regras e ver logs

## Requisitos de desenvolvimento

- Node.js 20+ (recomendado: 24+)
- uma live ativa no canal autenticado
- credenciais OAuth Desktop App do Google
- No desenvolvimento: `ffmpeg` e `whisper-server`/`whisper-cli`, localizados pelo PATH ou configuracao
- No instalador Windows: FFmpeg e Whisper ja incluidos; escolha e baixe o modelo pela interface
- chave da OpenAI apenas se quiser usar `ffmpeg-openai`

## Arquivos principais

- `config/rules.json`: regras de gatilho
- `.env`: configuracao do bot
- `credentials/google-oauth-client.json`: credenciais OAuth do Google
- `app-ui/`: interface local do painel

## Setup rapido

1. Instale as dependencias:

```bash
npm install
```

2. Crie seu `.env` a partir do exemplo:

```bash
copy .env.example .env
```

3. Ajuste `config/rules.json` com suas frases e mensagens.

4. Crie no Google Cloud um OAuth Client do tipo `Desktop app` e salve o JSON em:

```text
credentials/google-oauth-client.json
```

## Teste sem audio real

Esse modo e o melhor para validar as regras antes de mandar no chat.

1. Deixe `DRY_RUN=true` no `.env`
2. Rode:

```bash
npm run start:stdin
```

3. Digite frases no terminal, por exemplo:

```text
galera deixa o like na live
agora vou falar da plataforma
```

O bot vai mostrar no terminal qual regra bateu e qual mensagem seria enviada.

## Painel local

Se voce quiser operar o bot sem ficar digitando comandos toda vez, rode:

```bash
npm run app
```

Depois abra:

```text
http://127.0.0.1:3030
```

No Windows, voce tambem pode dar dois cliques em:

```text
start-control-panel.bat
```

No painel local voce consegue:

- iniciar e parar o bot
- listar dispositivos de audio
- editar configuracoes comuns do `.env` pela aba `Simples`
- abrir a aba `Avancado` apenas quando precisar calibrar opcoes tecnicas
- editar as regras do `config/rules.json`
- acompanhar logs e transcricoes
- limpar o token OAuth para trocar de conta
- abrir o tutorial integrado pelo botao `Como usar`
- acompanhar quantos chunks silenciosos foram ignorados antes da transcricao
- escolher o modo de correspondencia de cada regra, incluindo `Comando`

### Login Google sem pedir uma chave ao usuario

Os pacotes Tauri são distribuídos sem conta ou projeto Google. Mantenha as credenciais, tokens e regras pessoais fora do Git.

Na versao atual de desenvolvimento, o responsavel pelo app ainda precisa criar essa credencial uma vez e salvar o JSON em `credentials/google-oauth-client.json`. O botao `Como usar` mostra esse passo a passo dentro da interface. Nao e necessario, nem recomendado, criar uma API key diferente para cada usuario.

## App desktop

A versao desktop principal agora usa Tauri 2, com WebView2 nativo e um backend local empacotado. Ela consome menos memoria que a casca Electron e nao exige Node instalado para o usuario do instalador.

Para desenvolvimento:

```bash
npm run tauri:dev
```

Para gerar o instalador NSIS:

```bash
npm run tauri:build
```

Manual tecnico e roteiro de build:

- [TAURI.md](/D:/Codigos/bot-ia/TAURI.md)

A interface permite escolher, baixar e verificar automaticamente `Large v3 Turbo Q5`, `Large v3 Q5` ou `Large v3 completo`. O login Google tambem pode ser feito antes de iniciar o bot pelo cartao `Conta Google`.

### Atalho desktop

O Electron e suas dependencias foram removidos. O comando abaixo e o atalho para Tauri:

Depois de instalar a dependencia, voce pode abrir o software com:

```bash
npm run desktop
```

No Windows, tambem pode usar:

```text
start-desktop.bat
```

Essa versao abre o mesmo painel dentro de uma janela nativa, sem depender do navegador aberto manualmente.

O Tauri inicia seu proprio backend em uma porta local livre. Ao fechar a janela, solicita a parada do bot e dos processos de audio.

## Casca Qt6

A implementacao anterior em `Qt6 Widgets` continua preservada como legado em:

[desktop-qt/README.md](/D:/Codigos/bot-ia/desktop-qt/README.md)

Ela usa o backend Node atual como referencia e abre um app nativo para:

- iniciar e parar o bot
- acompanhar logs e transcricoes
- ver status do backend
- trocar conta Google
- abrir o painel web avancado quando necessario
- editar configuracoes e regras direto na interface Qt

Manual de uso da versao Qt:

- [desktop-qt/MANUAL.md](/D:/Codigos/bot-ia/desktop-qt/MANUAL.md)

Build rapido no Windows:

```powershell
cmake -S desktop-qt -B desktop-qt/build -DCMAKE_PREFIX_PATH="C:/Qt/SEU_KIT"
cmake --build desktop-qt/build --config Release
```

## Audio real no Windows

Para "ouvir" a live de verdade, o caminho principal deste MVP agora e usar `ffmpeg + whisper.cpp`.

### 1. Instale o ffmpeg

Confirme depois com:

```bash
ffmpeg -version
```

### 2. Configure a captura de audio

O ideal e usar um cabo virtual como `VB-CABLE` e rotear para ele o audio que o bot deve escutar.

Exemplos:

- audio do OBS
- audio do navegador onde a live esta aberta
- retorno/monitor do streamer

### 3. Instale o whisper.cpp

Voce pode usar o binario `whisper-cli` ja compilado ou compilar localmente.

No Windows, um caminho comum e:

```text
D:\apps\whisper.cpp\build\bin\Release\whisper-cli.exe
```

### 4. Baixe um modelo

Para o seu PC (`i5-12400F`, `16 GB RAM`, `GTX 1660`), eu recomendo comecar por:

- `ggml-large-v3-turbo-q5_0.bin`: recomendado para lives, com boa qualidade e menor latencia
- `ggml-small.bin`: mais preciso, mas mais pesado

Coloque o modelo em:

```text
models\ggml-large-v3-turbo-q5_0.bin
```

### 5. Liste os dispositivos de audio disponiveis

```bash
npm run list-audio-devices
```

Copie exatamente o nome do dispositivo e coloque no `.env`:

```env
TRANSCRIPT_SOURCE=ffmpeg-whispercpp
DRY_RUN=false
AUDIO_DEVICE_NAME=CABLE Output (VB-Audio Virtual Cable)
WHISPER_CLI_PATH=whisper-cli
WHISPER_MODEL_PATH=models/ggml-large-v3-turbo-q5_0.bin
WHISPER_THREADS=8
WHISPER_LANGUAGE=pt
WHISPER_USE_GPU=false
```

Se o `whisper-cli` nao estiver no PATH, informe o caminho completo:

```env
WHISPER_CLI_PATH=D:/apps/whisper.cpp/build/bin/Release/whisper-cli.exe
```

O caminho inicial mais simples e deixar `WHISPER_USE_GPU=false`. Depois, se voce compilar o `whisper.cpp` com CUDA, pode mudar para `true`.

### 6. Rode o bot

```bash
npm run start:live
```

Para testar a fonte de menor latencia:

```bash
npm run start:live:lowlatency
```

Ou, no painel local, selecione:

```text
Whisper Local Baixa Latencia
```

Se quiser facilitar para outro usuario no Windows, voce tambem pode iniciar com:

```bat
start-bot.bat
```

Esse arquivo:

- abre na pasta correta do projeto
- checa `Node.js`, `npm` e `ffmpeg`
- valida o `whisper-cli`, o modelo e o JSON OAuth
- roda `npm install` automaticamente se `node_modules` ainda nao existir
- inicia o bot com `npm run start:live`

Na primeira execucao, o bot vai:

- abrir um fluxo OAuth local em `http://127.0.0.1:8787/oauth2callback`
- mostrar uma URL no terminal
- voce entra, autoriza a conta do canal e o token fica salvo em `credentials/google-token.json`

## Modo pago opcional

Se algum dia voce quiser comparar com API externa, o projeto ainda aceita:

```bash
npm run start:live:openai
```

Esse modo depende de `OPENAI_API_KEY`.

## Exemplo de regras

```json
{
  "rules": [
    {
      "id": "pedir-like",
      "triggers": ["like", "like na live"],
      "matchMode": "contains",
      "message": "Galera, deixa o like na live para fortalecer!"
    },
    {
      "id": "promo-plataforma",
      "triggers": ["plataforma", "curso", "comunidade"],
      "matchMode": "command",
      "message": "Conheca a plataforma: https://seulink.com",
      "cooldownMs": 180000
    }
  ]
}
```

Com `COMMAND_PREFIXES=bot, comando`, uma regra em modo `command` passa a responder melhor a frases como:

```text
bot plataforma
comando curso
```

Modos disponiveis por regra:

- `contains`: dispara se o gatilho aparecer em qualquer ponto da frase
- `startsWith`: dispara se a frase comecar com o gatilho
- `exact`: dispara so se a frase for exatamente o gatilho
- `command`: exige um prefixo configurado em `COMMAND_PREFIXES` e depois o gatilho

## Limites deste MVP

- a transcricao depende da qualidade do audio
- o YouTube pode limitar envios frequentes no chat
- para audio do sistema no Windows, normalmente voce vai precisar de um cabo virtual ou uma rota de monitoramento
- o `whisper.cpp` precisa estar instalado e com modelo baixado localmente
- o bot detecta frases por comparacao textual simples; para NLP mais avancado daria para evoluir depois

## Proximos passos uteis

- adicionar lista negra de frases para evitar falso positivo
- suportar respostas aleatorias por regra
- evoluir o filtro de silencio para VAD mais esperto
- trocar a transcricao em chunks por streaming de menor latencia
