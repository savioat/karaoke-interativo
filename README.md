# Karaokê Interativo

Software multiplataforma de karaokê com músicas do YouTube, microfone do computador, microfone via smartphone na rede local (WebRTC), mixer automático, sistema confiável de notas e mini campeonatos.

## Requisitos
- **Node.js 20+** (testado em Linux, Windows e macOS).
- Conexão com a internet para buscar e baixar músicas do YouTube sob demanda.
- Computador e smartphones na mesma rede Wi-Fi.

## Inicialização rápida

- **Linux / macOS:** execute `./start.sh` (ou `node scripts/launch.mjs`).
- **Windows:** clique duas vezes em `start.bat` (ou execute `node scripts/launch.mjs`).

Na primeira execução, o inicializador instala dependências ausentes, gera o certificado HTTPS local automático, compila o projeto e abre o navegador em `https://localhost:8443`.

## Conectar smartphones na rede local
1. Clique em **Conectar Celular (QR Code)** no topo da tela do computador.
2. Escaneie o QR Code na mesma rede Wi-Fi.
3. Aceite o aviso de certificado local HTTPS uma única vez para o navegador liberar o microfone.
4. Cadastre ou selecione seu perfil (com WhatsApp), conecte o microfone (segure para cantar estilo WhatsApp ou trave ligado no Modo Canto), adicione músicas na fila, receba alertas de sua vez e acompanhe o ranking.

## Catálogo compartilhado no Git (`catalog/songs/`)
- Quando o sistema reproduz uma música pela primeira vez, ele analisa tonalidade/escala, BPM, ganho de normalização (LUFS) e mapa de energia (DSP).
- O resultado é gravado em `catalog/songs/<videoId>.json` (arquivos JSON pequenos, sem mídia).
- Nas próximas execuções, o sistema reutiliza a análise pronta sem reprocessar.
- Se alguém pesquisar outra versão de uma música já catalogada, a interface sugere usar a versão testada do histórico.
- Os arquivos de áudio/vídeo baixados ficam em `.runtime/cache/` (ignorado pelo Git).

## Funcionalidades da Fase 1 (MVP)
- **Perfis de usuários com WhatsApp e Admin:** Cadastro com nome, WhatsApp validado e consentimento para futuro envio de sons e prints. Perfis **Admin** podem iniciar, pausar, reiniciar, finalizar para nota e pular músicas direto pelo smartphone.
- **Pesquisa YouTube anônima (`yt-dlp`):** Sem conta pessoal ou cookies, reduzindo risco de bloqueio de conta.
- **Mixer de áudio, modo automático e anti-microfonia:** Mixa vídeo + microfone do notebook + microfone do smartphone (WebRTC) com auto-ducking automático e cadeia anti-microfonia (filtros HPF/Notch/LPF, limiter e noise gate) no retorno do notebook.
- **Áudio e Sync:** Normalização automática de volume (LUFS), ajuste de tom (`-6` a `+6` semitons) e calibração de atraso (adiantar/atrasar vídeo, atraso de áudio e compensação de latência do microfone).
- **Fila com rotação justa e organização por Admin:** Intercala cantores automaticamente, permite atribuir ou trocar quem vai cantar no palco e na fila, e deixa usuários Admin subirem, descerem ou colocarem qualquer música no topo (no computador ou smartphone).
- **Sistema de notas confiável:** Avalia afinação na escala (40%), estabilidade vocal (25%), sincronia/presença (20%) e dinâmica (15%), respeitando o ajuste de tom.
- **Sugestão de músicas:** Recomenda faixas com base no histórico do perfil e no catálogo compartilhado.
- **Mini campeonatos:** Suporte a Pontos Corridos e Mata-Mata com pontuação automática para participantes no campeonato ativo e placar ao vivo no computador e no celular.

## Roadmap futuro
- **Fase 2 (Melhorias pós-MVP):** Ajuste de andamento (Tempo), controle de voz guia, modo dueto (2+ microfones), música ambiente entre faixas e cache local offline.
- **Fase 3 (Melhorias futuras):** Remoção vocal por IA, efeitos no microfone (reverb/compressor/gate), modo tela dupla, pular intro/final, reações ao vivo pelo celular, nota da plateia, feedback visual de afinação em tempo real, favoritos e tom salvo por perfil, roleta/desafio, gravação de performances, envio via WhatsApp e medalhas/estatísticas.

## Scripts úteis
- `npm run dev` — inicia o servidor backend em modo desenvolvimento.
- `npm run dev:client` — inicia o frontend Vite com hot reload.
- `npm run build` — compila frontend e backend para produção.
- `npm run typecheck` — valida tipos TypeScript do servidor e do cliente.
- `npm test` — executa a suíte de testes automatizados (Vitest).
