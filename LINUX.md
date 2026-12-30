# Linux — build e validacao

## Estado da entrega 0.4.0

O codigo agora separa recursos Windows/Linux, prepara executaveis ELF e bibliotecas de audio,
lista entradas PulseAudio/PipeWire e guarda novas autorizacoes Google no cofre da sessao Linux.
Os 33 testes anteriores passaram em Ubuntu 24.04/WSL e Windows. Com a verificacao do icone, os 34 testes
passaram em Ubuntu 22.04 no Docker; o novo teste tambem passou no Windows.
Os testes do cofre usam um provedor ficticio: ainda nao comprovam o funcionamento do cofre de um desktop real.

**Os pacotes Linux foram gerados, mas ainda nao foram validados no desktop Linux de destino.**
O build no Docker foi concluido em 25/09/2026 e o backend empacotado passou no teste por texto em So simular.
Audio, janela grafica, cofre real e login Google nao foram testados no computador da live.
O bloqueio inicial do Docker foi contornado; sua recorrencia esta registrada abaixo.
Nao foi feito reset do Docker nem removido container/volume. As dependencias de compilacao ficam na imagem
Docker, sem instalar compiladores no Windows ou na distribuicao Ubuntu do WSL.
Um Node Linux portatil foi extraido em `output/linux-node` apenas para os testes, sem mudar o PATH.

A distribuicao e a arquitetura do computador da live ainda precisam ser confirmadas.

## Recuperacao do Docker nesta maquina (13/09/2026)

O Docker Desktop 4.65.0 falhava antes de iniciar o motor em dois sockets antigos que o Windows nao conseguia
acessar: `Docker/run/dockerInference` e `docker-secrets-engine/engine.sock`. Ao recuperar o primeiro, o log
revelou o segundo. E a mesma sequencia descrita neste [relato no repositorio do Docker](https://github.com/docker/desktop-feedback/issues/554).

Com os processos parados, somente pastas verificadas como contendo sockets vazios foram renomeadas para
backup, e o Docker criou os sockets novos. O encerramento normal da tentativa que falhou nao respondeu;
foi necessario usar `docker desktop stop --force` para encerrar essa tentativa antes da segunda recuperacao.
Nenhuma configuracao, credencial, imagem, container ou volume foi apagado, e nao houve atualizacao/reinstalacao.

Backups preservados em `C:\Users\Usuario\AppData\Local`:

- `Docker\run.codex-backup-20260913` (os dois sockets originais).
- `Docker\run.codex-backup-20260913-02` (socket da primeira tentativa).
- `docker-secrets-engine.codex-backup-20260913` (apenas `engine.sock`).

Depois da recuperacao, `docker info` respondeu com motor 29.2.1 em modo Linux, 2 containers existentes
(nenhum em execucao) e 4 imagens, antes do build do bot. O contexto e `desktop-linux`, com acesso local por
named pipe. Os backups nao sao discos de dados do Docker e nao precisam ser excluidos para o app funcionar.

Esta foi uma correcao pontual do ambiente; o script do bot nao faz reset nem limpeza automatica do Docker.

Em 25/09/2026, o mesmo defeito reapareceu apos um encerramento anterior do Docker e novamente apos a
interrupcao de um build. Os sockets foram preservados tambem nos backups
`Docker\run.codex-backup-20260925`, `Docker\run.codex-backup-20260925-02`,
`docker-secrets-engine.codex-backup-20260925` e `docker-secrets-engine.codex-backup-20260925-02`.
O Docker voltou a responder apos cada recuperacao, mas renomear sockets presos e apenas um contorno, nao
uma correcao permanente do Docker Desktop. Evite interromper o build ou desligar o Docker a forca.

## Pacotes gerados em 25/09/2026

- DEB: `release/linux/deb/Live Trigger Desk_0.4.0_amd64.deb` (166.819.272 bytes).
  SHA-256: `69BA420F9550277C6F96A4A4DEB925881C45473FE11D14FD28EDE4312E8ABF0A`.
- AppImage: `release/linux/appimage/Live Trigger Desk_0.4.0_amd64.AppImage` (198.404.600 bytes).
  SHA-256: `506F67E8A118E8AA50409E3968362755CC033A3204483D5D3B24B38213B55CFB`.

O DEB informa versao 0.4.0, arquitetura amd64, WebKitGTK 4.1 e GTK 3 como dependencias, alem de recomendar
GNOME Keyring. Seu indice inclui Node e os programas de audio com permissao de execucao. A estrutura do
AppImage inclui os mesmos recursos; o arquivo final foi identificado como executavel ELF x86-64.
Nos dois formatos, o backend inclui a credencial OAuth Desktop do aplicativo, mas nao inclui `.env`, token
Google do usuario, regras pessoais ou modelo de voz. O teste do pacote executou apenas a simulacao isolada.
Envie apenas o arquivo `.deb` ou `.AppImage` adequado, nao as pastas intermediarias presentes nesses diretorios.
Um modelo grande, como Large v3, sera baixado separadamente pelo usuario.

## Gerar pelo Windows, sem instalar compiladores Linux no sistema

Com o Docker Desktop funcionando em modo de containers Linux:

```powershell
cd D:\Codigos\bot-ia
npm run build:linux
```

O script usa um contexto temporario com uma lista permitida de arquivos. Nao envia o repositorio para um
servidor remoto, nao publica releases e nao inclui `.env`, tokens, regras pessoais, modelos, Qt ou executaveis
Windows. Somente os campos da credencial OAuth **Desktop** sao copiados quando o responsavel ja a forneceu.

O build roda em Ubuntu 22.04, instala dependencias **dentro da imagem Docker**, compila Whisper e Tauri e
executa os testes e a verificacao do pacote. A primeira execucao pode baixar varios GB. A imagem/cache fica
local para acelerar as proximas compilacoes. O contexto temporario e removido ao encerrar o script.

Saidas esperadas, apos um build bem-sucedido:

```text
release/linux/deb/       instalador Debian/Ubuntu x64
release/linux/appimage/  AppImage x64
release/linux/build-info/ versoes dos componentes do build
```

Nao envie apenas o executavel Tauri separado: o app depende dos recursos incluidos no pacote.
O comando atual gera Linux x64, nao ARM. O instalador `.exe` do Windows nao e um pacote Linux.
O Whisper compilado nesta receita usa instrucoes AVX2/FMA, F16C, BMI2 e SSE4.2; computadores x64 muito
antigos podem precisar de uma compilacao diferente. Confirmar apenas `x86_64` nao comprova esses recursos.

## Compatibilidade

Use a versao mais antiga do sistema que pretende suportar como base de compilacao. A receita escolhe
Ubuntu 22.04 (glibc 2.35), mas isso nao garante funcionamento em toda distribuicao. A interface depende de
WebKitGTK 4.1; AppImage tambem tem limites de bibliotecas/arquitetura e pode exigir suporte a FUSE.
Veja [AppImage no Tauri](https://v2.tauri.app/distribute/appimage/) e
[pacotes Debian no Tauri](https://v2.tauri.app/distribute/debian/).

FFmpeg, Whisper, `pactl`, `secret-tool` e as bibliotecas nao pertencentes a glibc sao copiados para recursos
privados. Cada ferramenta usa suas proprias bibliotecas, sem mudar o ambiente global da sessao.
Licencas de pacotes do sistema sao coletadas via `dpkg-query`; por isso o empacotamento automatico usa
Debian/Ubuntu como ambiente de build. A glibc e o carregador permanecem os do sistema de destino.

Captura padrao: PulseAudio, incluindo PipeWire com servidor compativel com Pulse. A opcao `default` usa
a entrada padrao; fontes terminadas em `.monitor` capturam o som da saida correspondente. ALSA continua
disponivel no modo Avancado. O teste de audio informa quando a listagem falha ou a captura fica silenciosa.

Google: e necessario um navegador e um servico Secret Service desbloqueado na sessao grafica, como GNOME
Keyring ou outro compativel. O pacote DEB recomenda GNOME Keyring; o app nao muda o cofre nem as permissoes
do sistema. Em Linux sem cofre, o login nao salva o token em texto simples e apresenta orientacao.

Dados instalados ficam no diretorio de dados do usuario, normalmente
`~/.local/share/com.livetriggerdesk.desktop` (respeitando XDG_DATA_HOME).
Nao copie o token Windows/DPAPI: faca o login com Google no Linux.

## Teste de aceite antes de entregar

No desktop real do computador da live:

1. Instale o DEB pela central de aplicativos ou abra o AppImage com permissao de execucao.
2. Confirme a primeira abertura do guia sem terminal e sem instalar Node/FFmpeg/Whisper separadamente.
3. Selecione a entrada certa, teste audio e baixe um modelo. Confira memoria e atraso com a live/OBS abertos.
4. Crie uma regra e faca a simulacao; parar deve encerrar os processos de captura/transcricao.
5. Conecte o Google, confira o canal, feche/reabra o app e verifique a conta salva no cofre.
6. Teste uma live curta: um gatilho, cooldown e parada. So habilite envio real depois da simulacao.
7. Confira logs, desconexao, troca de dispositivo e encerramento da live.

O projeto Google deve permitir a conta que vai usar o app. Essa permissao e responsabilidade de quem
distribui o aplicativo, nao uma tarefa de criar chaves para cada usuario final.
Antes de compartilhar os binarios de terceiros, confira suas licencas e providencie fontes correspondentes
quando exigidas; os avisos vao no pacote e as versoes ficam em `build-info`.
