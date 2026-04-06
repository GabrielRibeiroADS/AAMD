# MVP Bot de Gatilhos para Live no YouTube

Este projeto cria um bot que:

1. escuta/transcreve o audio da live
2. detecta palavras ou frases configuradas
3. dispara mensagens automaticamente no chat da live do YouTube

O MVP tem dois modos:

- `stdin`: voce digita frases no terminal para testar os gatilhos sem audio real
- `ffmpeg-whispercpp`: captura audio e transcreve localmente com `whisper.cpp`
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

## Requisitos

- Node.js 20+ (recomendado: 24+)
- uma live ativa no canal autenticado
- credenciais OAuth Desktop App do Google
- `ffmpeg` instalado no PATH, se for usar audio real
- `whisper.cpp` + um modelo local, se for usar o modo gratuito/offline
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
- editar configuracoes comuns do `.env`
- editar as regras do `config/rules.json`
- acompanhar logs e transcricoes
- limpar o token OAuth para trocar de conta
- acompanhar quantos chunks silenciosos foram ignorados antes da transcricao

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

- `ggml-base.bin`: melhor equilibrio entre velocidade e qualidade
- `ggml-small.bin`: mais preciso, mas mais pesado

Coloque o modelo em:

```text
models\ggml-base.bin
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
WHISPER_MODEL_PATH=models/ggml-base.bin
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
      "message": "Galera, deixa o like na live para fortalecer!"
    },
    {
      "id": "promo-plataforma",
      "triggers": ["plataforma", "curso", "comunidade"],
      "message": "Conheca a plataforma: https://seulink.com",
      "cooldownMs": 180000
    }
  ]
}
```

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
