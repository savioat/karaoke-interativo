# Karaokê Interativo

![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)
![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)
![Multiplataforma](https://img.shields.io/badge/SO-Linux%20%7C%20Windows%20%7C%20macOS-slate.svg)

Software multiplataforma de karaokê em rede local para cantar com músicas do YouTube usando o microfone do computador ou smartphones conectados via navegador.

O projeto combina mixer de áudio em tempo real com modo automático, ajuste de tom sem alterar a velocidade, calibração de atraso, sistema de notas baseado em análise acústica (DSP), catálogo de metadados compartilhável no Git e organização de mini campeonatos.

---

## Índice

- [Principais recursos](#principais-recursos)
- [Requisitos](#requisitos)
- [Instalação e inicialização rápida](#instalação-e-inicialização-rápida)
- [Guia de uso detalhado](#guia-de-uso-detalhado)
  - [1. Perfis de usuários e permissão Admin](#1-perfis-de-usuários-e-permissão-admin)
  - [2. Pesquisa no YouTube, histórico e sugestões](#2-pesquisa-no-youtube-histórico-e-sugestões)
  - [3. Conectar smartphones por QR Code (HTTPS local)](#3-conectar-smartphones-por-qr-code-https-local)
  - [4. Usar o smartphone como microfone (estilo WhatsApp e Modo Canto)](#4-usar-o-smartphone-como-microfone-estilo-whatsapp-e-modo-canto)
  - [5. Mixer de áudio, ajuste de tom, Sync e Anti-Microfonia](#5-mixer-de-áudio-ajuste-de-tom-sync-e-anti-microfonia)
  - [6. Uso com caixa Bluetooth com microfone próprio](#6-uso-com-caixa-bluetooth-com-microfone-próprio)
  - [7. Fila justa, troca de cantor e controle Admin](#7-fila-justa-troca-de-cantor-e-controle-admin)
  - [8. Mini campeonatos (Pontos Corridos e Mata-Mata)](#8-mini-campeonatos-pontos-corridos-e-mata-mata)
  - [9. Como funciona o sistema de notas](#9-como-funciona-o-sistema-de-notas)
  - [10. Catálogo compartilhado no Git](#10-catálogo-compartilhado-no-git)
- [Arquitetura do projeto](#arquitetura-do-projeto)
- [Comandos de desenvolvimento](#comandos-de-desenvolvimento)
- [Solução de problemas](#solução-de-problemas)
- [Privacidade, direitos autorais e aviso legal](#privacidade-direitos-autorais-e-aviso-legal)
- [Roadmap](#roadmap)
- [Licença](#licença)

---

## Principais recursos

- **Perfis de cantores (com WhatsApp e Admin):** Cadastro local com nome, WhatsApp validado (preparado para envio futuro de prints/áudios) e opção de permissão **Admin**.
- **Pesquisa YouTube anônima:** Busca por nome ou link direto via `yt-dlp` sem usar conta ou cookies pessoais.
- **Catálogo compartilhado no Git (`catalog/songs/`):** Salva a análise acústica (tom, BPM, volume LUFS e mapa de energia) em arquivos JSON pequenos. Se outra pessoa pesquisar uma versão diferente da mesma música, o sistema sugere usar a versão já testada do histórico.
- **Microfone do computador + Smartphone na rede local:** Captação ao vivo via **WebRTC** com botão **Segurar para Cantar** (estilo WhatsApp, 0 ms para abrir), opção **Travar Ligado**, **Modo Canto** (não corta notas sustentadas) e auto-recuperação.
- **Mixer completo com Modo Automático:** Controla volume da música, microfone do notebook e microfones de smartphones, aplica *auto-ducking* quando o cantor canta, normaliza o volume entre vídeos (LUFS) e inclui proteção **Anti-Microfonia**.
- **Ajuste de Tom, Andamento (Tempo) e Voz Guia:** Transpõe a música de `-6` a `+6` semitons, altera a velocidade de `75%` a `125%` preservando o tom e regula a presença da voz central (Voz Guia Mid/Side) em tempo real.
- **Modo Dueto (2+ microfones):** Permite cantar em dupla com avaliação individual e nota da dupla (usando 2 smartphones ou notebook + smartphone), registrando notas para ambos os perfis.
- **Música ambiente entre faixas (Filler Music):** Toca som lounge suave sintetizado localmente nos intervalos entre apresentações, com fade-out automático ao iniciar uma música.
- **Cache local (Modo Offline):** Permite pré-baixar músicas do histórico para tocar sem internet, exibe selo **Offline OK** e ativa busca offline automática se a conexão cair.
- **Fila inteligente e controle remoto Admin:** Aplica rotação justa automaticamente e permite que Admins iniciem, pausem, reiniciem, finalizem para nota, pulem, troquem o cantor e reordenem a fila pelo computador ou smartphone.
- **Alertas de vez e ranking no celular:** Envia alerta visual, sonoro e com vibração no smartphone quando chega a vez do cantor e exibe o ranking ao vivo.
- **Sugestão de músicas:** Recomenda faixas com base no histórico do perfil, afinidade de artistas, ritmo e músicas populares da festa.
- **Mini campeonatos:** Organiza torneios em **Pontos Corridos** ou **Mata-Mata** com pontuação automática para participantes do campeonato ativo.

---

## Requisitos

- **Node.js 20 ou superior** (funciona em Linux, Windows e macOS).
- **Navegador moderno** (Chrome, Edge, Firefox ou Safari).
- **Conexão com a internet** para pesquisar e carregar músicas do YouTube sob demanda.
- **Mesma rede Wi-Fi** para o computador e os smartphones (prefira Wi-Fi 5 GHz para menor latência).

Não é necessário instalar `ffmpeg` nem `yt-dlp` manualmente: o projeto prepara os binários automaticamente na primeira execução.

---

## Instalação e inicialização rápida

1. Clone o repositório:
   ```bash
   git clone https://github.com/savioat/karaoke-interativo.git
   cd karaoke-interativo
   ```

2. Inicie com o script do seu sistema operacional:
   - **Linux / macOS:**
     ```bash
     ./start.sh
     ```
   - **Windows:** clique duas vezes em `start.bat` ou execute no terminal:
     ```bat
     start.bat
     ```
   - **Qualquer sistema via Node.js:**
     ```bash
     node scripts/launch.mjs
     ```

Na primeira execução, o inicializador executa automaticamente:
1. Instalação das dependências (`npm install`).
2. Preparação do `ffmpeg` local e download sob demanda do `yt-dlp`.
3. Compilação da interface e do servidor (`npm run build`).
4. Geração de um certificado HTTPS local autoassinado para o IP da sua rede Wi-Fi.
5. Abertura automática do navegador em `https://localhost:8443`.

### Variáveis de ambiente opcionais

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `8443` | Porta HTTP/HTTPS usada pelo servidor local. |
| `DISABLE_HTTPS` | `0` | Defina `1` para rodar em HTTP simples (atenção: navegadores móveis bloqueiam o microfone fora de HTTPS). |

---

## Guia de uso detalhado

### 1. Perfis de usuários e permissão Admin

1. Na seção **Perfis de Cantores**, clique em **Novo Perfil**.
2. Informe **Nome ou apelido** e **WhatsApp (DDD + número)**.
3. Escolha um ícone e uma cor.
4. O **primeiro perfil criado nasce automaticamente como Admin**.
5. Para promover ou remover a permissão Admin de qualquer perfil, clique no ícone de **escudo** no card do usuário no computador.

---

### 2. Pesquisa no YouTube, histórico e sugestões

1. Selecione quem vai cantar em **Perfis de Cantores**.
2. Em **Músicas do YouTube & Histórico**, digite o nome da música/artista ou cole um link direto do YouTube e clique em **Buscar**.
3. Mantenha a opção **+ karaokê** marcada para priorizar versões instrumentais com letra.
4. Se a música já existir no catálogo em outra versão, aparecerá um aviso amarelo com o botão **Usar versão do histórico**.
5. Use as abas **Histórico** (para repetir músicas já catalogadas) e **Sugestões** (recomendações personalizadas pelo histórico do perfil).

---

### 3. Conectar smartphones por QR Code (HTTPS local)

1. No topo da tela do computador, clique em **Conectar Celular (QR Code)**.
2. Confirme que o smartphone está na **mesma rede Wi-Fi** do computador.
3. Escaneie o QR Code com a câmera do celular (ou acesse manualmente o endereço `https://<IP-LOCAL>:8443/mobile`).
4. Na primeira vez, o navegador exibirá um aviso de certificado autoassinado. Clique em **Avançado → Prosseguir / Continuar** para liberar o HTTPS local (obrigatório para o navegador liberar o microfone).
5. Selecione seu perfil ou crie um novo pelo botão `+` no topo da tela mobile.

---

### 4. Usar o smartphone como microfone (estilo WhatsApp e Modo Canto)

1. No smartphone, abra a aba **Microfone** e toque em **Conectar Microfone**.
2. Aceite a permissão de microfone do navegador. A conexão WebRTC fica pronta em *standby*.
3. Escolha como cantar:
   - **Segurar para Cantar (estilo WhatsApp):** mantenha o dedo pressionado no botão circular enquanto canta e solte nas pausas instrumentais. A ativação ocorre em 0 ms e elimina ruído ambiente nos trechos sem voz.
   - **Travar Ligado:** toque em **Travar Ligado** para cantar a música inteira sem segurar o botão. Toque em **Destravar** (ou no botão principal) para silenciar.
4. Escolha o perfil de áudio na seção **Modo Canto & Lag**:
   - **Modo Canto (padrão):** desativa a supressão de ruído do celular para evitar que Android/iOS corte notas sustentadas, mantendo o cancelamento de eco.
   - **Voz Pura (Cru):** desativa todos os filtros do sistema operacional (indicado quando você está longe das caixas ou usando fone).

---

### 5. Mixer de áudio, ajuste de tom, Sync e Anti-Microfonia

No painel **Mixer de Áudio, Tom & Sync** do computador:

- **Mixer Automático:** quando ativado (`ON`), reduz suavemente o volume da música em cerca de `-3,2 dB` enquanto detecta voz no microfone, destacando o vocal sem cortes bruscos.
- **Normalizar Volume:** aplica automaticamente o ganho calculado na análise DSP para equilibrar músicas mais altas ou mais baixas do YouTube em torno de `-14 LUFS`.
- **Mic Notebook e Anti-Microfonia:**
  - Clique em **Ativar** no canal **Mic Notebook** para usar o microfone embutido ou USB do computador.
  - Mantenha **Anti-Microfonia: ON** (aplica filtro passa-alta em 140 Hz, corte em 3,1 kHz, passa-baixa em 5,8 kHz, limiter e *noise gate*).
  - **Dica contra apitos:** se usar o microfone embutido junto às caixas do próprio notebook, mantenha **Sair nas caixas ao vivo** desmarcado no Mic Notebook — ele continua captando e pontuando normalmente sem risco de microfonia.
- **Ajuste de Tom (Pitch Shift):** use `-1`, `+1` ou o controle deslizante (`-6` a `+6` semitons) para adaptar a música à sua voz sem alterar a velocidade. A avaliação de notas acompanha o tom escolhido automaticamente.
- **Sync & Latência:**
  - **Atraso áudio música (`0` a `500 ms`)** e botões **`-100ms` / `+100ms`**: alinham áudio e vídeo quando há atraso em TV HDMI ou caixa Bluetooth.
  - **Compensação mic (nota):** compensa o atraso de rede do microfone na pontuação.
  - **Bip de teste:** emite um pulso sonoro curto para auxiliar a calibração.

---

### 6. Uso com caixa Bluetooth com microfone próprio

O protocolo de áudio Bluetooth (A2DP) é unidirecional: ele envia a música do computador para a caixa, mas não envia o microfone acoplado à caixa de volta para o computador.

Para avaliar notas usando uma caixa Bluetooth, escolha uma das três opções:

1. **Captação ambiente (sem cabos — mais simples):** ligue o **Mic Notebook** (ou um smartphone próximo ao cantor) e deixe **Sair nas caixas ao vivo DESMARCADO**. A voz sai pela caixa Bluetooth e o microfone local capta o som ambiente apenas para calcular a nota, sem microfonia.
2. **Saída de linha por cabo:** se a caixa ou mesa tiver saída `LINE OUT` / `AUX OUT`, conecte à entrada de áudio/interface USB do computador e mantenha o retorno desmarcado no mixer.
3. **Microfone USB no computador ou smartphone (maior precisão):** a voz entra limpa no computador antes de sair pela caixa Bluetooth. Se perceber atraso do Bluetooth (~150–250 ms), ajuste o controle de **Sync**.

---

### 7. Fila justa, troca de cantor e controle Admin

- **Rotação justa automática:** se uma pessoa adicionar várias músicas seguidas, o sistema intercala os cantores automaticamente.
- **Trocar quem vai cantar:** use o seletor **Cantor** na barra do palco (música atual) ou em qualquer item da fila.
- **Reordenar a fila (Admin):**
  - No computador ou no smartphone (quando logado com perfil **Admin**), use os botões de cada item da fila para **Colocar no topo**, **Subir**, **Descer** ou **Remover**.
  - Na barra **Controle Admin do Palco** do smartphone, Admins podem **Iniciar/Pausar**, **Reiniciar**, **Dar Nota** e **Pular** a música atual.

---

### 8. Mini campeonatos (Pontos Corridos e Mata-Mata)

1. No computador, clique em **Novo Torneio** no painel **Mini Campeonato**.
2. Defina o nome, escolha **Pontos Corridos** (todos enfrentam todos) ou **Mata-Mata** (eliminatória automática por rodadas) e marque 2 ou mais participantes.
3. Enquanto o campeonato estiver ativo, **qualquer apresentação concluída por um participante pontua automaticamente** no próximo confronto pendente dele na tabela.
4. Você também pode clicar em **Atribuir no palco: [Nome]** em um confronto para definir quem canta a música atual.
5. Ao terminar a música (ou clicar em **Finalizar & Dar Nota**), a tabela do campeonato e o ranking geral atualizam em tempo real no computador e nos smartphones.

---

### 9. Como funciona o sistema de notas

Ao reproduzir uma música pela primeira vez, o servidor executa análise DSP local (`ffmpeg` + algoritmos em TypeScript) para extrair tonalidade/escala, BPM, ganho LUFS e mapa de trechos ativos.

Durante a apresentação, o detector de pitch **YIN** avalia a voz em tempo real em 4 critérios transparentes (nota final de `0` a `100` e conceito `S`, `A`, `B`, `C` ou `D`):

| Critério | Peso | O que avalia |
| --- | --- | --- |
| **Afinação na Escala** | 40% | Proximidade das notas cantadas em relação à tonalidade da música (já ajustada pelo Pitch Shift e independente de oitava). |
| **Estabilidade Vocal** | 25% | Firmeza ao sustentar notas sem oscilações erráticas (tolera vibrato natural). |
| **Sincronia & Presença** | 20% | Presença de voz alinhada às janelas ativas da música (com compensação de latência). |
| **Dinâmica & Controle** | 15% | Consistência de volume sem saturação (*clipping*). |

---

### 10. Catálogo compartilhado no Git

- Cada música analisada gera um arquivo pequeno em `catalog/songs/<videoId>.json` (tipicamente 5 a 8 KB).
- Esses arquivos guardam apenas metadados públicos (ID/link, título, artista, duração) e métricas matemáticas DSP.
- Você pode fazer `git add catalog/songs/` e `git commit` para compartilhar as músicas já calibradas com outros computadores ou amigos que clonarem o projeto.

---

## Arquitetura do projeto

```text
karaoke-interativo/
├── catalog/songs/        # Catálogo compartilhado no Git (metadados públicos + análise DSP em JSON)
├── client/               # Frontend React + Vite + Tailwind CSS + Web Audio API + WebRTC
│   ├── public/worklets/  # AudioWorklet de Pitch Shift em tempo real
│   └── src/
│       ├── audio/        # Mixer Web Audio, anti-microfonia e motor de notas YIN
│       ├── components/   # Perfis, Pesquisa/Histórico, Mixer/Sync, Mini Campeonatos, Modal
│       ├── pages/        # HostApp (Computador) e MobileApp (Smartphone /mobile)
│       └── services/     # Cliente REST e WebSocket/WebRTC
├── server/src/           # Backend Express + WebSocket + HTTPS local + SQLite (sql.js)
│   ├── config/           # Caminhos de runtime e catálogo
│   └── services/         # TLS automático, SQLite, Catálogo, Fila justa, YouTube, DSP, Recomendações
├── shared/               # Tipos TypeScript e normalização (músicas e WhatsApp)
├── scripts/launch.mjs    # Inicializador multiplataforma automático
├── tests/                # Suíte de testes automatizados (Vitest)
├── start.sh / start.bat  # Atalhos de 1 comando para Linux/macOS e Windows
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

- **Sem som ao conectar o celular ou dar Play:** clique em qualquer ponto da página do computador ou no botão **Liberar Áudio do Navegador** no mixer (navegadores exigem uma interação inicial para liberar áudio).
- **Microfone bloqueado no celular:** confirme que você acessou com `https://` (via QR Code) e aceitou o certificado local. Navegadores móveis bloqueiam `getUserMedia` em `http://`.
- **Celular cortando notas longas ao cantar:** na aba **Microfone** do celular, use o preset **Modo Canto** (mantém supressão de ruído desligada) ou **Voz Pura (Cru)**.
- **Microfonia ao ligar o microfone do notebook:** mantenha **Anti-Microfonia: ON** e deixe **Sair nas caixas ao vivo** desmarcado no canal **Mic Notebook** se estiver usando os alto-falantes internos do notebook.
- **Erro ao pesquisar ou baixar vídeo do YouTube:** exclua o binário em `.runtime/bin/yt-dlp` (ou `.exe` no Windows) e reinicie o servidor para baixar automaticamente a versão mais recente do `yt-dlp`.

---

## Privacidade, direitos autorais e aviso legal

### Privacidade e dados pessoais
- **Armazenamento 100% local:** perfis de usuários, números de WhatsApp, histórico de apresentações, notas e campeonatos ficam salvos apenas na sua máquina em `.runtime/karaoke.sqlite`.
- **Fora do Git:** o diretório `.runtime/` (incluindo banco SQLite, certificados TLS e cache temporário de mídia) e extensões sensíveis (`*.sqlite`, `*.mp4`, `*.mp3`, `*.key`, `*.crt`) estão bloqueados no `.gitignore`.
- **Sem telemetria:** o software não coleta métricas externas nem envia dados pessoais para servidores de terceiros.
- **Sem login do YouTube:** as buscas e downloads ocorrem em modo anônimo (`--no-cookies`), sem acesso à sua conta Google/YouTube.

### Direitos autorais e uso responsável
- **Nenhuma mídia protegida é distribuída:** este repositório não contém nem distribui arquivos de áudio, vídeo ou letras protegidas por direitos autorais. Os arquivos em `catalog/songs/` armazenam apenas identificadores/links públicos e parâmetros matemáticos de análise acústica.
- **Uso pessoal e doméstico:** este software foi desenvolvido para entretenimento pessoal, familiar e recreativo.
- **Responsabilidade do operador:** o usuário é responsável por cumprir os Termos de Serviço do YouTube e a legislação de direitos autorais do seu país. Para uso em bares, eventos públicos ou estabelecimentos comerciais, obtenha as autorizações de execução pública aplicáveis (como licenciamento junto ao ECAD no Brasil).
- **Ferramentas externas:** `ffmpeg` e `yt-dlp` não são incluídos no código-fonte deste repositório; são obtidos separadamente no ambiente do usuário e executados como utilitários externos sob suas respectivas licenças.

---

## Roadmap

- **Fase 1 (Concluída — MVP):** Perfis com WhatsApp e Admin, busca YouTube anônima, catálogo JSON no Git com detecção de versões repetidas, normalização LUFS, ajuste de tom, Sync, microfone notebook + smartphone WebRTC (estilo WhatsApp + Modo Canto), anti-microfonia, mixer automático, fila justa com reordenação Admin, alertas de vez, notas confiáveis, sugestões por histórico e mini campeonatos.
- **Fase 2 (Concluída — Melhorias pós-MVP):** Ajuste de andamento (Tempo preservando tom), controle de voz guia (Mid/Side), modo dueto (2+ microfones com notas individuais e em dupla), música ambiente automática entre faixas e cache local (Modo Offline).
- **Fase 3 (Melhorias futuras):** Remoção vocal por IA, efeitos no microfone (reverb/equalizador/compressor), modo tela dupla (TV + Painel do Anfitrião), pular introdução/final silencioso, reações ao vivo pelo celular, nota da plateia, feedback visual de afinação em tempo real, favoritos e tom salvo por perfil, roleta/modo desafio, gravação de performances, envio de prints/áudios via WhatsApp e medalhas/estatísticas.

---

## Licença

Este projeto é distribuído sob a licença **MIT**. Consulte o arquivo [LICENSE](LICENSE) para mais detalhes.
