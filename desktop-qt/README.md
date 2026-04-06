# Live Trigger Desk Qt

Esta pasta contem a casca nativa em `Qt6 Widgets` para o bot atual.

## O que esta versao faz

- sobe o backend Node atual em segundo plano
- no Windows, tenta subir esse backend sem console visivel
- mostra status, logs e transcricoes recentes
- permite iniciar e parar o bot
- permite editar configuracoes e regras direto na UI Qt
- permite trocar conta Google
- abre o painel web avancado quando voce quiser mexer em configuracoes mais detalhadas

## Manual de uso

Para uma explicacao detalhada de cada campo e modo da interface:

- [MANUAL.md](/D:/Codigos/bot-ia/desktop-qt/MANUAL.md)

## Requisitos

- Qt 6 com os modulos `Widgets` e `Network`
- CMake
- compilador C++ configurado no seu kit Qt
- Node.js disponivel no PATH

## Build no Windows

Se o Qt nao estiver no PATH, passe o prefixo manualmente:

```powershell
cmake -S desktop-qt -B desktop-qt/build -DCMAKE_PREFIX_PATH="C:/Qt/6.8.3/msvc2022_64"
cmake --build desktop-qt/build --config Release
```

Depois rode o executavel gerado em algo como:

```text
desktop-qt/build/Release/LiveTriggerDeskQt.exe
```

## Dica

Se a sua instalacao do Qt estiver em outro caminho, troque apenas o valor de `CMAKE_PREFIX_PATH`.
