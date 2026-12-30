# AAMD — All Admins Must Die

Abra o AAMD e siga o guia. O modo inicial é de simulação. A versão 0.5 usa uma pasta de dados própria, separada do Live Trigger Desk. Reinstalar no mesmo perfil preserva os dados locais do AAMD.

Para enviar ao YouTube, abra **Como usar → Como configurar suas credenciais Google do zero**. Cada instalação nova exige que o usuário forneça o JSON Desktop do projeto e autorize o canal. A cota é do projeto usado. Não compartilhe tokens.

Para transcrição gratuita, escolha Whisper local e baixe o modelo. Para usar a API paga, abra **Configurações → Avançado → OpenAI**. O campo de senha mantém a chave só na sessão. O teste consulta o modelo, sem áudio. O envio de áudio para transcrição pode gerar cobrança mesmo em simulação.

## Gerar o instalador no Mac

Use macOS 14 ou superior com Xcode e ferramentas de linha de comando, Node 24 oficial, Rust, Git e CMake disponíveis. Extraia os fontes em uma pasta nova. No Terminal nessa pasta execute `npm run build:macos`. O script baixa e compila FFmpeg e Whisper e gera o pacote para a arquitetura do Mac usado. A saída esperada fica em `src-tauri/target/release/bundle/dmg`. Para distribuir fora do ambiente de desenvolvimento, prepare assinatura Developer ID e notarização da Apple.

No primeiro uso confira a permissão de microfone, teste a entrada por três segundos, valide uma simulação e confira o login do canal. A compilação e os testes nativos do Mac ainda estão pendentes.
