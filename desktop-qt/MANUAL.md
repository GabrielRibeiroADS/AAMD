# Manual do Live Trigger Desk (Qt)

Este manual explica o que faz cada area do app Qt, quando mexer em cada opcao e quais valores sao bons para comecar.

Importante:

- a interface Qt e uma casca nativa para o bot atual
- as configuracoes continuam sendo salvas no `.env` e no `config/rules.json`
- se o bot estiver rodando, algumas alteracoes so entram de verdade depois de parar e iniciar o bot de novo

## Visao geral

O app tem 2 abas:

- `Monitor`: acompanhar o estado do bot, transcricoes, logs e dispositivos de audio
- `Configuracao`: editar motor, audio, Whisper, OAuth e regras de disparo

## Barra superior

### Iniciar bot

Liga o bot com a configuracao salva atualmente.

Use quando:

- ja escolheu dispositivo, modelo e regras
- quer comecar a escutar/transcrever e disparar no chat

### Parar bot

Desliga o bot.

Use quando:

- quiser trocar configuracoes importantes
- quiser parar de transcrever
- quiser trocar de conta ou testar outro dispositivo

### Abrir login Google

Abre a URL de autorizacao do Google.

Esse botao so fica util quando o backend pedir autenticacao.

Use quando:

- for a primeira vez usando a conta
- o token tiver expirado
- voce acabou de trocar a conta Google

### Trocar conta Google

Apaga o token OAuth salvo e forca um novo login depois.

Na pratica, use quando:

- entrou com a conta errada
- quer trocar de canal
- vai passar o app para outra pessoa usar

### Abrir painel web

Abre o painel web avancado no navegador.

Hoje a interface Qt ja cobre o basico e boa parte do uso diario. O painel web ainda e util se voce quiser:

- comparar logs no navegador
- mexer no fluxo antigo
- validar se o backend esta respondendo fora do app Qt

## Aba Monitor

### Status atual

Mostra o resumo do que o bot esta usando agora.

#### Backend

Endereco local do backend Node que o app Qt sobe por tras.

Se aparecer `offline`, a casca Qt nao conseguiu falar com o motor do bot.

#### Bot

Estado atual:

- `Parado`: o bot nao esta escutando
- `Iniciando`: backend montando audio, OAuth e engine
- `Rodando`: pronto para transcrever e disparar
- `Erro`: algo falhou durante a inicializacao ou execucao

#### Fonte

Modo de transcricao ativo.

Os principais sao:

- `ffmpeg-whispercpp`: modo local normal, mais simples e estavel
- `ffmpeg-whispercpp-live`: modo local de baixa latencia
- `stdin`: teste por texto, sem audio real
- `ffmpeg-openai`: transcricao por API externa

#### Modo

Mostra se o bot esta:

- `Dry-run`: detecta gatilho, mas nao manda mensagem no chat
- `Enviando no chat`: manda de verdade no chat do YouTube

#### Dispositivo

Nome do microfone/dispositivo de audio em uso.

#### Modelo

Caminho do modelo Whisper carregado, por exemplo `ggml-small.bin`.

#### Regras

Quantidade de regras ativas/carregadas.

#### Metricas

Mostra tres contadores:

- `transcricoes`: quantas transcricoes ja foram processadas
- `gatilhos`: quantos disparos de regra aconteceram
- `silencios`: quantos trechos foram ignorados por parecerem silencio

### Transcricoes recentes

Mostra as ultimas frases reconhecidas.

Isso ajuda a entender:

- se o Whisper esta entendendo bem
- se o problema esta na transcricao ou na regra
- se a latencia esta boa

### Logs

Mostra o que o backend esta fazendo.

Ali voce costuma ver:

- inicializacao do bot
- descoberta da live do YouTube
- transcricoes recebidas
- regra que bateu
- mensagem enviada
- erros e avisos

### Dispositivos de audio

Lista os dispositivos detectados.

#### Atualizar dispositivos

Refaz a listagem.

Use quando:

- plugou outro microfone
- instalou cabo virtual
- quer conferir o nome exato do dispositivo

#### Dica do duplo clique

Se voce der dois cliques em um dispositivo, o app joga esse nome para o campo `Dispositivo de audio` na aba `Configuracao`.

## Aba Configuracao

## Configuracao principal

### Recarregar config

Ler novamente os arquivos salvos (`.env` e `config/rules.json`) e preencher a tela.

Use quando:

- voce alterou algum arquivo manualmente fora do app
- quer descartar alteracoes feitas na tela e voltar ao salvo

### Salvar config

Salva tudo que esta na tela.

Se o bot estiver rodando, o app pode avisar que voce deve reiniciar para aplicar completamente.

### Campos bloqueados

Alguns campos so funcionam em fontes especificas. Quando a condicao nao estiver atendida, o app deixa o campo bloqueado para evitar configuracoes que nao teriam efeito.

Exemplos:

- `Janela live`, `Passo live`, `Audio minimo live`, `Buffer maximo live` e `Janela anti-duplicata` so liberam em `Whisper Local Baixa Latencia`
- `Segmento`, `Poll do audio` e `Idade minima do chunk` liberam em modos de audio por chunks, como `Whisper Local` e `OpenAI`
- `Whisper CLI`, `Modelo Whisper`, `Threads`, `Idioma`, `Usar GPU` e `Prompt` liberam apenas nas fontes locais do Whisper
- campos de captura de audio ficam bloqueados em `Teste por texto`, porque esse modo nao escuta microfone/dispositivo

Se ficar em duvida, passe o mouse no campo bloqueado para ver o motivo.

## Grupo: Motor e comportamento

### Fonte de transcricao

Escolhe como o bot vai obter texto.

#### Whisper Local

`ffmpeg-whispercpp`

Como funciona:

- captura audio
- grava/processa em blocos
- chama `whisper-cli`

Quando usar:

- se quer simplicidade
- se quer mais estabilidade
- se a latencia atual ja esta aceitavel

#### Whisper Local Baixa Latencia

`ffmpeg-whispercpp-live`

Como funciona:

- processa janelas menores de audio
- tenta reagir mais rapido
- usa parametros extras da parte `live`

Quando usar:

- se quer resposta mais rapida no chat
- se o PC aguenta um pouco mais de trabalho

Trade-off:

- tende a ser mais sensivel a calibracao
- se exagerar nos valores, pode repetir ou cortar fala

#### Teste por texto

`stdin`

Nao usa audio real. Serve para digitar frases manualmente.

Bom para:

- testar regras
- validar mensagens
- depurar cooldowns

#### OpenAI

`ffmpeg-openai`

Usa API externa para transcrever.

So faz sentido se voce quiser comparar com um servico pago.

### Dry-run

Se marcado:

- o bot detecta a frase
- mostra nos logs o que faria
- mas nao envia no chat

Use isso para testar sem risco.

### Logs detalhados

Aumenta o nivel de detalhe dos logs.

Bom para:

- depurar erros
- entender por que algo nao disparou

Evite deixar sempre ligado sem necessidade.

### Prefixos do modo comando

Lista de prefixos usados pelas regras com modo `Comando`.

Exemplo:

```text
bot, comando
```

Com isso, uma regra com gatilho `plataforma` em modo `Comando` casa melhor com:

- `bot plataforma`
- `comando plataforma`

### Cooldown global (seg)

Tempo minimo entre disparos no bot como um todo.

Exemplo:

- `20` = 20 segundos

Observacao:

- o app desktop mostra este campo em segundos
- o bot ainda salva internamente em milissegundos para manter compatibilidade

Se estiver muito baixo:

- o bot pode responder demais

Se estiver muito alto:

- pode perder oportunidades de disparo legitimas

### Dedupe de mensagem (seg)

Evita repetir a mesma mensagem em um intervalo curto.

Exemplo:

- `120` = 2 minutos

Isso ajuda a evitar spam visual no chat.

### Multiplos gatilhos

Se marcado, mais de uma regra pode disparar no mesmo trecho transcrito.

Se desmarcado:

- normalmente o bot para no primeiro match elegivel

Recomendacao:

- deixe desligado na maioria dos casos
- ligue so se voce realmente quer mais de uma resposta em cima da mesma fala

### Historico de chunks

Quantidade de trechos recentes usados para compor contexto.

Maior:

- ajuda quando a frase cai quebrada em blocos
- pode aumentar chance de match em contexto espalhado

Menor:

- comportamento mais estrito
- menos chance de misturar falas antigas

Valor bom para comecar:

- `3`

## Grupo: Captura de audio

### Formato de entrada

Define o backend de captura do `ffmpeg`.

#### Windows dshow

Use no Windows.

#### Linux pulse

Use em Linux com PulseAudio/PipeWire.

#### Linux alsa

Use em Linux quando for capturar diretamente via ALSA.

#### macOS avfoundation

Use no macOS.

### Dispositivo de audio

Nome do microfone ou da entrada a ser capturada.

Exemplos:

- microfone do headset
- cabo virtual
- monitor do OBS

Se esse campo estiver errado:

- o bot nao vai ouvir nada util

### Segmento (segundos)

Tamanho do bloco de audio usado no modo `Whisper Local` normal.

Maior:

- mais contexto por transcricao
- mais latencia

Menor:

- mais rapido
- mais chance de cortar frase

Faixa boa:

- `4` a `6`

No modo `Whisper Local Baixa Latencia`, esse campo perde importancia frente aos parametros `live`.

### Poll do audio (ms)

De quanto em quanto tempo o bot verifica se ha novo bloco de audio pronto.

Menor:

- reage mais rapido
- aumenta uso de CPU e trabalho de verificacao

Maior:

- mais leve
- mais lento para perceber novo audio

Valor inicial bom:

- `1200`

### Idade minima do chunk (ms)

Quanto tempo o bot espera antes de tentar ler/processar um chunk gravado.

Serve para evitar ler arquivo ainda "fresco demais".

Menor:

- menos latencia
- mais risco de pegar chunk ainda sendo escrito

Maior:

- mais seguro
- mais lento

Valor inicial bom:

- `1500`

### Pular silencio

Se marcado, o bot tenta descartar trechos silenciosos antes da transcricao.

Vantagem:

- menos trabalho inutil
- menos ruido
- menos falso positivo

Desvantagem:

- se calibrar errado, pode ignorar falas baixas

Recomendacao:

- deixar ligado

### Limite RMS

Limite da energia media do audio para decidir se parece silencio.

Resumo pratico:

- aumentar = ignorar mais trechos fracos/ruidos baixos
- diminuir = aceitar falas mais baixas

Se o bot estiver ignorando sua voz baixa:

- tente diminuir um pouco

Se estiver transcrevendo ruido/ambiente:

- tente aumentar um pouco

Valor inicial bom:

- `0.0035`

### Limite de pico

Limite do pico instantaneo do audio para ajudar a decidir se o trecho e silencio.

Resumo pratico:

- aumentar = filtro mais exigente
- diminuir = filtro mais permissivo

Valor inicial bom:

- `0.0200`

### Janela live (ms)

So importa de verdade no modo `Whisper Local Baixa Latencia`.

Define quanto audio recente entra em cada tentativa de transcricao.

Maior:

- mais contexto
- menos chance de cortar frase
- mais latencia

Menor:

- mais rapido
- mais risco de pegar frase incompleta

Valor inicial bom:

- `1800`

### Passo live (ms)

Tambem do modo de baixa latencia.

Define de quanto em quanto tempo uma nova tentativa de transcricao e feita.

Menor:

- mais responsivo
- mais carga
- mais chance de repeticao

Maior:

- mais leve
- mais atraso

Valor inicial bom:

- `700`

### Audio minimo live (ms)

Quantidade minima de audio util antes de tentar transcrever no modo live.

Se estiver muito baixo:

- o bot pode tentar transcrever cedo demais

Se estiver muito alto:

- a resposta fica mais lenta

Valor inicial bom:

- `900`

### Buffer maximo live (ms)

Quantidade maxima de audio mantida em memoria para o modo live.

Maior:

- mais contexto
- pode aumentar repeticao e custo local

Menor:

- menos memoria e menos contexto

Valor inicial bom:

- `5000`

### Janela anti-duplicata (ms)

Evita repetir a mesma transcricao logo em seguida no modo live.

Se estiver muito baixa:

- pode repetir frases parecidas

Se estiver muito alta:

- pode esconder repeticoes legitimas da fala

Valor inicial bom:

- `2500`

## Grupo: Whisper

### Whisper CLI

Caminho do executavel `whisper-cli`.

Exemplo:

```text
D:/whisper.cpp/build/bin/Release/whisper-cli.exe
```

### Modelo Whisper

Caminho do modelo local.

Exemplo:

```text
D:/whisper.cpp/ggml-small.bin
```

### Threads

Numero de threads de CPU usadas pelo Whisper.

Mais threads:

- pode acelerar
- pode pesar mais no PC

Valor inicial bom:

- `8` no seu caso

### Idioma

Idioma esperado da fala.

Exemplo:

- `pt`

Deixar certo ajuda a transcricao.

### Usar GPU

Tenta usar aceleracao quando houver suporte.

Se voce nao compilou/configurou isso no Whisper, pode deixar desligado.

### Prompt

Lista de palavras/frases que ajudam o modelo a "esperar" certos termos.

Bom para:

- nomes proprios
- termos da live
- palavras de gatilho

Exemplo:

```text
like, like na live, plataforma, curso, comunidade
```

## Grupo: YouTube / OAuth

### OAuth JSON

Caminho do arquivo `google-oauth-client.json`.

### Token OAuth

Caminho do token salvo depois do login.

### Porta OAuth

Porta local usada no fluxo de autorizacao.

Valor padrao:

- `8787`

## Regras de disparo

Cada linha representa uma regra.

### Ativa

Liga/desliga a regra sem apagar.

### ID

Nome interno da regra.

Use algo curto e unico, por exemplo:

- `pedir-like`
- `promo-plataforma`

### Modo

O dropdown `Modo` define como o gatilho sera comparado com a frase transcrita.

#### Contem

Dispara se o gatilho aparecer em qualquer parte da frase.

Exemplo:

- gatilho: `like`
- frase: `galera deixa o like na live`

Resultado:

- dispara

Quando usar:

- modo mais flexivel
- melhor para gatilhos soltos

Risco:

- mais falso positivo

#### Comeca com

Dispara se a frase comecar com o gatilho.

Exemplo:

- gatilho: `plataforma`
- frase: `plataforma da comunidade`

Resultado:

- dispara

Exemplo que nao dispara:

- frase: `agora vou falar da plataforma`

Quando usar:

- quando voce quer frases mais estruturadas

#### Exato

So dispara se a frase reconhecida for exatamente o gatilho.

Exemplo:

- gatilho: `like`
- frase: `like`

Resultado:

- dispara

Exemplo que nao dispara:

- frase: `galera deixa o like`

Quando usar:

- comandos bem curtos
- testes controlados

Risco:

- o mais dificil de acertar com fala natural

#### Comando

Usa os `Prefixos do modo comando`.

Exemplo:

- prefixos: `bot, comando`
- gatilho: `plataforma`

Frases que tendem a disparar:

- `bot plataforma`
- `comando plataforma`

Quando usar:

- para reduzir falso positivo
- quando voce quer "dar uma ordem" ao bot

Recomendacao:

- e o melhor modo quando voce quer controle

### Gatilhos

Lista de palavras ou frases que ativam a regra.

Pode separar por:

- virgula
- quebra de linha

Exemplo:

```text
like, like na live
```

### Mensagem

Texto que sera enviado no chat quando a regra disparar.

### Cooldown

Cooldown proprio da regra, em segundos na interface desktop.

Exemplo:

- `180` = 3 minutos

Se deixar em branco:

- a regra usa o cooldown padrao do bot
- por padrao isso costuma ser equivalente a `90` segundos

## Presets recomendados

### Preset estavel

Bom para comecar:

- Fonte de transcricao: `Whisper Local`
- Segmento: `5` ou `6`
- Poll do audio: `1200`
- Idade minima do chunk: `1500`
- Pular silencio: ligado
- Limite RMS: `0.0035`
- Limite de pico: `0.0200`
- Modo das regras: `Comando` para regras importantes

### Preset rapido

Bom para resposta mais rapida:

- Fonte de transcricao: `Whisper Local Baixa Latencia`
- Janela live: `1800`
- Passo live: `700`
- Audio minimo live: `900`
- Buffer maximo live: `5000`
- Janela anti-duplicata: `2500`
- Pular silencio: ligado

### Preset mais conservador contra falso positivo

- Prefixos do modo comando: `bot, comando`
- Regras em modo: `Comando`
- Pular silencio: ligado
- aumentar um pouco o `Limite RMS` se houver muito ruido

## Quando mexer em cada coisa

### O bot demora para responder

Tente:

- usar `Whisper Local Baixa Latencia`
- diminuir `Passo live`
- diminuir um pouco `Janela live`

### O bot corta a frase e entende mal

Tente:

- aumentar `Janela live`
- aumentar `Audio minimo live`
- voltar para `Whisper Local` normal

### O bot esta ouvindo ruido demais

Tente:

- manter `Pular silencio` ligado
- aumentar um pouco `Limite RMS`
- aumentar um pouco `Limite de pico`
- usar um dispositivo de audio melhor

### O bot nao entende voz baixa

Tente:

- diminuir um pouco `Limite RMS`
- diminuir um pouco `Limite de pico`
- falar mais perto do microfone
- usar um modo de regra mais tolerante

### O bot dispara coisa sem voce querer

Tente:

- usar `Modo = Comando`
- usar prefixos como `bot`
- aumentar cooldown da regra
- evitar gatilhos muito curtos e ambiguos

## Recomendacao pratica

Se voce nao quiser pensar demais no inicio:

1. use `Whisper Local Baixa Latencia`
2. deixe os valores live no padrao atual
3. deixe `Pular silencio` ligado
4. use regras em `Comando` para os disparos mais importantes
5. salve
6. teste falando frases completas

## Resumo rapido

Se quiser saber o minimo sobre os campos que mais confundem:

- `Poll do audio`: com que frequencia o bot checa se ha audio novo
- `Pular silencio`: ignora trechos sem fala antes de transcrever
- `Limite RMS`: quao "forte" o audio medio precisa estar para nao ser tratado como silencio
- `Janela live`: quanto audio entra em cada tentativa de transcricao rapida
- `Passo live`: de quanto em quanto tempo o modo rapido tenta transcrever de novo
- `Modo = Comando`: exige um prefixo tipo `bot` antes do gatilho
