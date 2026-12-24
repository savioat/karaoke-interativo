# Catálogo Compartilhado de Músicas (Git)

Esta pasta armazena os metadados e análises acústicas (DSP) das músicas já tocadas no Karaokê Interativo.

## O que é salvo aqui
- Link e ID do YouTube (`videoId`, `url`).
- Título, artista e chave normalizada para detectar versões repetidas.
- Análise acústica em JSON (tonalidade/escala, BPM, ganho de normalização LUFS e mapa de energia).

## Por que este diretório fica no Git
- Evita reprocessar músicas já catalogadas em novas sessões ou em outros computadores.
- Permite sugerir automaticamente uma versão já testada quando alguém escolhe outro link da mesma música.
- Mantém apenas arquivos JSON pequenos (sem mídia ou arquivos com direitos autorais).
