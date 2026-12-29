# Karaokê Interativo

![Versão](https://img.shields.io/badge/vers%C3%A3o-1.2.0-fuchsia.svg)
![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)
![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)
![Multiplataforma](https://img.shields.io/badge/SO-Linux%20%7C%20Windows%20%7C%20macOS-slate.svg)

Software multiplataforma de karaokê em rede local para cantar com músicas do YouTube usando o microfone do computador ou smartphones conectados via navegador.

Todas as **3 fases planejadas (MVP, Fase 2 e Fase 3)** estão implementadas: mixer automático, ajuste de tom e andamento, controle de voz guia, remoção vocal por IA/DSP, efeitos no microfone, modo dueto, tela dupla para TV, reações ao vivo, nota da plateia, barra visual de afinação, favoritos com tom salvo, roleta de desafios, gravação local de apresentações, medalhas/estatísticas, cache offline, catálogo compartilhado no Git e mini campeonatos.

---

## Índice

- [Principais recursos](#principais-recursos)
- [Requisitos](#requisitos)
- [Instalação e inicialização rápida](#instalação-e-inicialização-rápida)
- [Guia de uso detalhado](#guia-de-uso-detalhado)
  - [1. Perfis, WhatsApp, Admin, Medalhas e Gravações](#1-perfis-whatsapp-admin-medalhas-e-gravações)
  - [2. Pesquisa no YouTube, histórico, favoritos e Cache Offline](#2-pesquisa-no-youtube-histórico-favoritos-e-cache-offline)
  - [3. Conectar smartphones por QR Code (HTTPS local)](#3-conectar-smartphones-por-qr-code-https-local)
  - [4. Smartphone: Microfone estilo WhatsApp, Reações e Nota da Plateia](#4-smartphone-microfone-estilo-whatsapp-reações-e-nota-da-plateia)
  - [5. Usar o AudioRelay (Android como microfone nativo em Linux, Windows e macOS)](#5-usar-o-audiorelay-android-como-microfone-nativo-em-linux-windows-e-macos)
  - [6. Mixer, Efeitos no Mic, Tom, Tempo, Voz Guia, Sync e Anti-Microfonia](#6-mixer-efeitos-no-mic-tom-tempo-voz-guia-sync-e-anti-microfonia)
  - [7. Remoção Vocal (IA / DSP) e Pular Introdução](#7-remoção-vocal-ia--dsp-e-pular-introdução)
  - [8. Modo Tela Dupla (TV + Painel do Anfitrião)](#8-modo-tela-dupla-tv--painel-do-anfitrião)
  - [9. Modo Dueto (2+ microfones) e Roleta / Modo Desafio](#9-modo-dueto-2-microfones-e-roleta--modo-desafio)
  - [10. Uso com caixa Bluetooth com microfone próprio](#10-uso-com-caixa-bluetooth-com-microfone-próprio)
  - [11. Fila justa, troca de cantor e controle Admin](#11-fila-justa-troca-de-cantor-e-controle-admin)
  - [12. Mini campeonatos e Sistema de Notas Confiável](#12-mini-campeonatos-e-sistema-de-notas-confiável)
- [Arquitetura do projeto](#arquitetura-do-projeto)
- [Comandos de desenvolvimento](#comandos-de-desenvolvimento)
- [Solução de problemas](#solução-de-problemas)
- [Privacidade, direitos autorais e aviso legal](#privacidade-direitos-autorais-e-aviso-legal)
- [Roadmap entregue](#roadmap-entregue)
- [Licença](#licença)

---

## Principais recursos

### Áudio, voz e vídeo
- **Ajuste de Tom (Pitch Shift):** Transpõe de `-6` a `+6` semitons sem mudar a velocidade (via `AudioWorklet`).
- **Ajuste de Andamento (Tempo):** Altera a velocidade de `75%` a `125%` preservando o tom original.
- **Controle de Voz Guia (Mid/Side):** Atenua ou reforça a voz central da faixa em tempo real.
- **Remoção Vocal (IA / DSP):** Transforma vídeos comuns do YouTube em faixas instrumentais (usa **Demucs IA** quando instalado no ambiente e fallback rápido **FFmpeg DSP** em qualquer máquina).
- **Efeitos no Microfone:** Reverb de palco sintetizado, equalizador de 3 bandas (Grave/Médio/Agudo), compressor vocal, gate de ruído e presets (**Limpo**, **Palco / Show**, **Estúdio Quente**).
- **Mixer Automático, Normalização LUFS e Anti-Microfonia:** *Auto-ducking* inteligente quando há voz ativa, nivelamento de volume entre vídeos e cadeia anti-microfonia no retorno do notebook.
- **Modo Dueto (2+ microfones):** Capta e pontua dois cantores simultaneamente com nota da dupla e notas individuais.
- **Calibração de Sync:** Ajuste de atraso da música, avanço/atraso de vídeo (`-100ms`/`+100ms`), bip de teste e compensação de latência do microfone.

### Festa, TV e controle
- **Modo Tela Dupla (`/tv`):** Exibe na TV vídeo, barra de afinação, reações, próximo cantor, QR Code e placar gigante; mantém controles no notebook (`/`).
- **QR Code + HTTPS local automático:** Conecta smartphones na rede Wi-Fi sem configuração manual.
- **Pular Introdução / Encerrar Cedo:** Avança trechos silenciosos iniciais com base no mapa de energia DSP ou encerra cedo já calculando a nota.
- **Música Ambiente entre faixas (Filler Music):** Som lounge sintetizado localmente com *fade-in* nos intervalos e *fade-out* ao dar Play.
- **Cache Local (Modo Offline):** Pré-baixa músicas para tocar sem internet, exibe selo **Offline OK** e ativa busca offline automática.
- **Fila justa e Controle Admin:** Intercala cantores automaticamente e permite que Admins controlem o palco, troquem cantores e reordenem a fila pelo computador ou smartphone.

### Engajamento, perfis e campeonatos
- **Perfis com WhatsApp, Favoritos e Tom Salvo:** Guarda favoritos e aplica automaticamente o tom e o andamento salvos daquele cantor.
- **Reações ao vivo e Nota da Plateia:** Convidados enviam emojis com som na tela da TV e votam de 1 a 5 estrelas (combinável na nota final: 75% técnica + 25% plateia).
- **Barra de afinação em tempo real:** Mostra a nota cantada, o desvio em cents e a precisão ao vivo.
- **Roleta / Modo Desafio:** Sorteia músicas aleatórias do catálogo com modificadores surpresa (tom/velocidade).
- **Gravação de performances:** Salva o áudio da apresentação localmente no histórico do perfil com player embutido e atalho de resumo para WhatsApp.
- **Medalhas e Estatísticas:** Exibe 8 conquistas desbloqueáveis, gráfico SVG de evolução das notas e artistas favoritos.
- **Mini campeonatos:** Suporte a **Pontos Corridos** e **Mata-Mata** com pontuação automática.

---

## Requisitos

- **Node.js 20 ou superior** (Linux, Windows ou macOS).
- **Navegador moderno** (Chrome, Edge, Firefox ou Safari).
- **Conexão com a internet** para buscar/baixar novas músicas do YouTube (músicas salvas em cache funcionam offline).
- **Mesma rede Wi-Fi** para o computador e smartphones (prefira Wi-Fi 5 GHz).
- *(Opcional)* **Demucs** (`pip install demucs`) caso queira usar separação vocal neural em vez do fallback rápido FFmpeg DSP.

---

## Instalação e inicialização rápida

1. Clone o repositório:
   ```bash
   git clone https://github.com/savioat/karaoke-interativo.git
   cd karaoke-interativo
   ```

2. Inicie com o script do seu sistema operacional:
   - **Linux / macOS:** `./start.sh`
   - **Windows:** clique duas vezes em `start.bat`
   - **Qualquer SO:** `node scripts/launch.mjs`

Na primeira execução, o inicializador instala dependências, prepara `ffmpeg`/`yt-dlp`, gera o certificado HTTPS local, compila o projeto e abre `https://localhost:8443`.

### Variáveis de ambiente opcionais

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `8443` | Porta do servidor local. |
| `DISABLE_HTTPS` | `0` | Defina `1` para rodar em HTTP simples (observação: navegadores móveis exigem HTTPS para liberar o microfone). |

---

## Guia de uso detalhado

### 1. Perfis, WhatsApp, Admin, Medalhas e Gravações
1. Em **Perfis de Cantores**, clique em **Novo Perfil**, informe nome e WhatsApp (DDD + número) e escolha ícone e cor.
2. O **primeiro perfil criado nasce como Admin**. Clique no ícone de **escudo** em qualquer perfil para ativar ou remover permissão Admin.
3. Clique no ícone de **medalha** no card de qualquer perfil para abrir **Estatísticas, Medalhas, Favoritos e Gravações**, ver o gráfico de evolução de notas, ouvir gravações salvas ou abrir o resumo da nota no WhatsApp.

### 2. Pesquisa no YouTube, histórico, favoritos e Cache Offline
1. Digite o nome da música/artista ou cole um link do YouTube e clique em **Buscar**.
2. Se já existir outra versão catalogada da mesma música, clique em **Usar versão do histórico**.
3. Clique no ícone de **coração** na busca ou em **Salvar Tom** na barra do palco para salvar a música junto com o tom e andamento preferidos do cantor.
4. Na aba **Histórico**, clique em **Offline** para baixar previamente a música para o disco (selo **Offline OK**) ou marque a caixa **Offline** na busca para pesquisar apenas músicas já salvas no computador.

### 3. Conectar smartphones por QR Code (HTTPS local)
1. No topo da tela do computador, clique em **Conectar Celular (QR Code)**.
2. Escaneie o QR Code na mesma rede Wi-Fi (ou abra `https://<IP-LOCAL>:8443/mobile`).
3. Na primeira visita, aceite o aviso de certificado local HTTPS (**Avançado → Prosseguir**) para liberar o microfone.

### 4. Smartphone: Microfone estilo WhatsApp, Reações e Nota da Plateia
1. Na aba **Microfone**, toque em **Conectar Microfone** para deixar o canal WebRTC pronto em *standby*.
2. Toque em **Conectar Microfone**: ele já fica **ligado sem precisar segurar**. Toque no botão para silenciar nas pausas e toque de novo para religar. Se preferir, **mantenha o botão pressionado** para transmitir só enquanto segura (estilo áudio do WhatsApp). Mantenha a tela do celular ligada enquanto canta — se a tela bloquear, o sistema corta o microfone.
3. Use o preset **Modo Canto** (mantém a supressão de ruído desligada para o celular não cortar notas longas) ou **Voz Pura (Cru)**.
4. Quando houver música no palco, use os botões de **Reações ao vivo na TV** (`👏`, `🔥`, `🎉`, `❤️`, `🎤`, `😂`) e dê de **1 a 5 estrelas** em **Nota da Plateia**.

### 5. Usar o AudioRelay (Android como microfone nativo em Linux, Windows e macOS)

Se você preferir usar um aplicativo nativo no Android (com latência ultrabaixa via Wi-Fi ou USB Tethering e sem risco de o navegador móvel suspender o microfone), o **Karaokê Interativo** possui integração direta com o **AudioRelay** por meio do seletor de microfone no Mixer.

#### Passo 1 — Instalar o AudioRelay no Android e no computador
1. No **Android**, instale o **AudioRelay** pela Google Play Store (ou em https://audiorelay.net).
2. No **computador**, baixe e instale o cliente desktop oficial em https://audiorelay.net (disponível para **Linux**, **Windows** e **macOS**).
3. Conecte celular e computador na **mesma rede Wi-Fi** (prefira 5 GHz). Para latência ainda menor e zero quedas, conecte por **cabo USB** e ative **Tethering USB (Vínculo USB)** nas configurações de rede do Android.

#### Passo 2 — Configurar o microfone virtual (por sistema operacional)

- **Linux (Ubuntu, Fedora, Arch, Debian — PipeWire / PulseAudio):**
  1. Execute os dois comandos abaixo no terminal para criar um microfone virtual reconhecido imediatamente pelos navegadores:
     ```bash
     pactl load-module module-null-sink sink_name=audiorelay-virtual-mic-sink sink_properties=device.description=AudioRelay-Sink
     pactl load-module module-remap-source master=audiorelay-virtual-mic-sink.monitor source_name=audiorelay-virtual-mic source_properties=device.description=AudioRelay-Virtual-Mic
     ```
  2. Abra o **AudioRelay** no computador, vá na aba **Player** e escolha **AudioRelay-Sink** como dispositivo de saída (*Audio device*).
  3. O microfone **AudioRelay-Virtual-Mic** aparecerá automaticamente no seletor do Karaokê Interativo.

- **Windows (10 e 11 — usando VB-CABLE):**
  1. Baixe e instale o driver virtual gratuito **VB-CABLE** em https://vb-audio.com/Cable/ (reinicie o PC se solicitado).
  2. Abra o **AudioRelay** no computador, vá na aba **Player** e selecione **CABLE Input (VB-Audio Virtual Cable)** como dispositivo de saída.
  3. O áudio aparecerá como microfone **CABLE Output** no Windows e no seletor do Karaokê Interativo.

- **macOS (Apple Silicon e Intel — usando BlackHole):**
  1. Instale o driver virtual gratuito **BlackHole 2ch** (`brew install blackhole-2ch` ou https://existential.audio/blackhole/).
  2. Abra o **AudioRelay** no Mac, vá na aba **Player** e selecione **BlackHole 2ch** como saída de áudio.
  3. O áudio aparecerá como entrada **BlackHole 2ch** no seletor do Karaokê Interativo.

#### Passo 3 — Iniciar a transmissão do microfone no celular
1. Abra o **AudioRelay** no Android e vá na aba **Server (Servidor)**.
2. Toque em **Microphone (Microfone)** como fonte de áudio.
3. **Dica para karaokê:** nas configurações do AudioRelay no Android, prefira o modo de captura **Default / Raw** em vez de *Voice communication* para evitar que o celular corte notas musicais longas.
4. No **AudioRelay do computador** (aba **Player**), clique no seu smartphone listado para conectar.

#### Passo 4 — Selecionar o AudioRelay dentro do Karaokê Interativo
1. No computador, vá ao painel **Mixer de Áudio, Tom & Sync**.
2. No card **Mic PC / AudioRelay**, clique em **Ativar** (para o navegador listar os nomes dos dispositivos) e escolha **AudioRelay-Virtual-Mic** (Linux), **CABLE Output** (Windows) ou **BlackHole 2ch** (macOS) no menu suspenso.
3. O sistema detecta o dispositivo virtual automaticamente, exibe o selo **AudioRelay / Virtual** e ativa o modo de captura limpo para canto.
4. Marque **Sair nas caixas** se quiser ouvir a voz ao vivo com Reverb, Equalizador e Compressor nas caixas do computador (mantenha o celular afastado das caixas para evitar eco).

### 6. Mixer, Efeitos no Mic, Tom, Tempo, Voz Guia, Sync e Anti-Microfonia
- **Mixer Automático:** reduz suavemente a música (`-3,2 dB`) enquanto detecta voz ativa.
- **Normalizar Volume:** nivela automaticamente o ganho dos vídeos do YouTube em torno de `-14 LUFS`.
- **Som Ambiente:** liga ou desliga a música lounge gerada localmente nos intervalos entre apresentações.
- **Ajuste de Tom (`-6` a `+6` st)**, **Andamento (`75%` a `125%`)** e **Controle de Voz Guia (`0%` a `100%`)** operam em tempo real de forma independente.
- **Efeitos no Microfone:** expanda o painel de efeitos para escolher presets (**Limpo**, **Palco / Show**, **Estúdio Quente**) ou ajustar Reverb, EQ Grave/Médio/Agudo, Compressor, Gate de Ruído e Sons de Reações.
- **Anti-Microfonia:** mantenha ativado ao usar o microfone do notebook. Se usar os alto-falantes internos do próprio notebook, deixe **Sair nas caixas ao vivo** desmarcado no canal **Mic Notebook** (ele pontua normalmente sem risco de microfonia).

### 7. Remoção Vocal (IA / DSP) e Pular Introdução
- **Remover Voz:** se o vídeo escolhido no YouTube tiver voz original, clique em **Remover Voz** na barra do palco. O servidor gera uma faixa instrumental (usando Demucs IA se instalado ou fallback FFmpeg DSP em poucos segundos) e alterna o player sem perder a posição da música.
- **Pular Intro / Encerrar & Nota:** clique em **Pular Intro** para saltar automaticamente introduções silenciosas detectadas na análise DSP, ou em **Encerrar & Nota** para encerrar finais vazios e calcular a nota imediatamente.

### 8. Modo Tela Dupla (TV + Painel do Anfitrião)
1. Arraste uma nova janela do navegador para a TV/segundo monitor ou clique em **Tela TV** no topo da interface do computador (abre `/tv`).
2. Na janela da TV, clique no ícone de tela cheia no canto inferior direito.
3. A TV exibe o vídeo sincronizado (mudo, para o som sair limpo apenas pelo mixer do notebook), a barra de afinação em tempo real, reações da plateia, próximo cantor, QR Code e placar final.

### 9. Modo Dueto (2+ microfones) e Roleta / Modo Desafio
- **Modo Dueto:** selecione um segundo cantor no seletor **Dueto** (na busca, no palco ou no smartphone). Com 2 smartphones (ou notebook + smartphone), cada cantor é avaliado em seu próprio canal, gerando **Nota da Dupla** + notas individuais no ranking.
- **Roleta / Modo Desafio:** clique em **Roleta** no topo do computador, escolha se deseja incluir modificadores surpresa (tom/velocidade), gire e clique em **Aceitar Desafio**.

### 10. Uso com caixa Bluetooth com microfone próprio
Como o Bluetooth A2DP é unidirecional (envia áudio para a caixa, mas não traz o microfone embutido da caixa de volta ao notebook):
1. **Captação ambiente (sem cabos):** ligue o **Mic Notebook** (ou um smartphone perto do cantor) com **Sair nas caixas ao vivo DESMARCADO** — a voz sai pela caixa Bluetooth e o microfone local capta apenas para pontuar, sem microfonia.
2. **Saída de linha (`LINE OUT`):** conecte a saída de linha da caixa/mesa à entrada de áudio/interface USB do notebook com retorno desmarcado.
3. **Microfone USB/Smartphone no PC (maior precisão):** a voz entra isolada no notebook antes de sair na caixa Bluetooth (ajuste o slider de **Sync** se notar atraso do Bluetooth).

### 11. Fila justa, troca de cantor e controle Admin
- A fila aplica **rotação justa** automaticamente.
- Troque quem canta no palco ou na fila a qualquer momento pelo seletor **Cantor**.
- Admins podem **Subir**, **Descer**, **Colocar no topo**, **Remover**, **Iniciar/Pausar**, **Reiniciar**, **Dar Nota** e **Pular** pelo computador ou smartphone.

### 12. Mini campeonatos e Sistema de Notas Confiável
- Crie torneios de **Pontos Corridos** ou **Mata-Mata** em **Mini Campeonato**. Enquanto houver campeonato ativo, toda apresentação concluída por um participante pontua automaticamente na tabela.
- O detector de pitch **YIN** avalia: **Afinação na Escala (40%)**, **Estabilidade Vocal (25%)**, **Sincronia & Presença (20%)** e **Dinâmica & Controle (15%)**. Quando **Plateia** estiver marcado e houver votos, a nota final combina 75% nota técnica + 25% média da plateia.

---

## Arquitetura do projeto

```text
karaoke-interativo/
├── catalog/songs/        # Catálogo compartilhado no Git (metadados públicos + análise DSP em JSON)
├── client/               # Frontend React + Vite + Tailwind CSS + Web Audio API + WebRTC
│   ├── public/worklets/  # AudioWorklet de Pitch Shift em tempo real
│   └── src/
│       ├── audio/        # Mixer Web Audio, Reverb/EQ/Comp, Anti-Microfonia, Som Ambiente, Gravação e YIN
│       ├── components/   # Perfis, Busca/Offline/Favoritos, Mixer/FX, Campeonatos, Roleta, Medalhas, Pitch
│       ├── pages/        # HostApp (/), MobileApp (/mobile) e TvStageApp (/tv)
│       └── services/     # Cliente REST e WebSocket/WebRTC
├── server/src/           # Backend Express + WebSocket + HTTPS local + SQLite (sql.js)
│   ├── config/           # Caminhos de runtime (.runtime/) e catálogo (catalog/)
│   └── services/         # TLS automático, SQLite, Catálogo, Fila justa/Dueto, YouTube, DSP, IA Vocal, Recomendações
├── shared/               # Tipos TypeScript e normalização (músicas e WhatsApp)
├── scripts/launch.mjs    # Inicializador multiplataforma automático
├── tests/                # Suíte de testes automatizados (Vitest)
├── start.sh / start.bat  # Atalhos para Linux/macOS e Windows
└── LICENSE               # Licença MIT
```

---

## Comandos de desenvolvimento

```bash
npm run dev         # Servidor backend com watch (tsx)
npm run dev:client  # Frontend Vite com hot reload
npm run build       # Compila frontend (Vite) e backend (TypeScript)
npm run typecheck   # Verifica tipos TypeScript do servidor e do cliente
npm test            # Executa a suíte de testes automatizados (Vitest)
npm start           # Inicia o servidor compilado em produção
npm run launch      # Executa o inicializador completo com abertura do navegador
```

---

## Solução de problemas

- **Sem som ao conectar celular ou dar Play:** clique em qualquer ponto da página do computador ou no botão **Liberar Áudio do Navegador** no mixer.
- **Microfone bloqueado no celular:** confirme que o endereço começa com `https://` e que o certificado local foi aceito.
- **Celular cortando notas sustentadas:** use o preset **Modo Canto** ou **Voz Pura (Cru)** na aba **Microfone** do celular.
- **Microfonia no notebook:** mantenha **Anti-Microfonia: ON** e deixe **Sair nas caixas ao vivo** desmarcado no **Mic Notebook** ao usar os alto-falantes internos.
- **Erro no YouTube:** exclua `.runtime/bin/yt-dlp` (ou `.exe`) e reinicie o servidor para baixar a versão mais recente do `yt-dlp`.

---

## Privacidade, direitos autorais e aviso legal

### Privacidade e dados pessoais
- **Armazenamento 100% local:** perfis, números de WhatsApp, favoritos, histórico de notas, campeonatos e **gravações de áudio** ficam armazenados exclusivamente na sua máquina em `.runtime/` (`karaoke.sqlite`, `recordings/`, `stems/`, `cache/`, `certs/`).
- **Fora do Git:** `.runtime/` e extensões sensíveis (`*.sqlite`, `*.db`, `*.mp4`, `*.mp3`, `*.webm`, `*.ogg`, `*.m4a`, `*.key`, `*.crt`, `*.pem`) estão bloqueados no `.gitignore`.
- **Sem telemetria e sem login Google:** não há envio de dados a terceiros, e o `yt-dlp` opera em modo anônimo (`--no-cookies`).

### Direitos autorais e uso responsável
- **Nenhuma mídia protegida é distribuída:** o repositório não hospeda nem distribui áudio, vídeo ou letras protegidas. Os arquivos em `catalog/songs/` guardam apenas metadados públicos (ID/link, título, artista) e métricas matemáticas DSP.
- **Uso pessoal e doméstico:** destinado a entretenimento familiar e recreativo. O operador é responsável por cumprir os Termos de Serviço do YouTube e leis locais de direitos autorais (para uso comercial/público, obtenha as licenças aplicáveis, como ECAD no Brasil).
- **Utilitários externos:** `ffmpeg`, `yt-dlp` e (opcionalmente) `demucs` são obtidos separadamente no ambiente do usuário e executados como processos independentes sob suas respectivas licenças.

---

## Roadmap entregue

- **Fase 1 (Concluída — v1.0.0):** Perfis com WhatsApp e Admin, busca YouTube anônima, catálogo JSON no Git com sugestão de versão do histórico, normalização LUFS, ajuste de tom, Sync, microfone notebook + smartphone WebRTC (estilo WhatsApp + Modo Canto), anti-microfonia, mixer automático, fila justa com reordenação Admin, alertas de vez, notas confiáveis, sugestões por histórico e mini campeonatos.
- **Fase 2 (Concluída — v1.1.0):** Ajuste de andamento (Tempo preservando tom), controle de voz guia (Mid/Side), modo dueto (2+ microfones com notas individuais e em dupla), música ambiente automática entre faixas e cache local (Modo Offline).
- **Fase 3 (Concluída — v1.2.0):** Remoção vocal (Demucs IA + fallback FFmpeg DSP), efeitos no microfone (reverb, EQ 3 bandas, compressor e gate), modo tela dupla (`/tv`), pular introdução / encerrar cedo, reações ao vivo com som, nota da plateia, barra visual de afinação em tempo real, favoritos com tom salvo por perfil, roleta / modo desafio, gravação local de performances com atalho WhatsApp e medalhas/estatísticas com gráfico de evolução.

---

## Licença

Este projeto é distribuído sob a licença **MIT**. Consulte [LICENSE](LICENSE).
