import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Search,
  Smartphone,
} from 'lucide-react';
import { api } from '../services/api';

interface TocHeading {
  level: number;
  text: string;
  slug: string;
}

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Tokeniza links markdown [label](url), URLs puras, codigo inline `...`, negrito **...** e italico *...*
  const tokenRegex =
    /(\[([^\]]+)\]\(([^)]+)\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(https?:\/\/[^\s)]+)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[1]) {
      const label = match[2];
      const href = match[3];
      const isHash = href.startsWith('#');
      const isExternal = href.startsWith('http://') || href.startsWith('https://');
      nodes.push(
        <a
          key={`l-${keyIdx++}`}
          href={href}
          target={isExternal ? '_blank' : undefined}
          rel={isExternal ? 'noopener noreferrer' : undefined}
          className="inline-flex items-center gap-0.5 font-medium text-cyan-300 underline decoration-cyan-500/40 underline-offset-2 hover:text-cyan-200"
          onClick={
            isHash
              ? (e) => {
                  e.preventDefault();
                  const targetId = decodeURIComponent(href.slice(1));
                  document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth' });
                }
              : undefined
          }
        >
          {label}
          {isExternal && <ExternalLink className="h-3 w-3" aria-hidden="true" />}
        </a>,
      );
    } else if (match[4]) {
      nodes.push(
        <code
          key={`c-${keyIdx++}`}
          className="rounded-md border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[0.88em] text-fuchsia-300"
        >
          {match[5]}
        </code>,
      );
    } else if (match[6]) {
      nodes.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-white">
          {match[7]}
        </strong>,
      );
    } else if (match[8]) {
      nodes.push(
        <em key={`i-${keyIdx++}`} className="italic text-slate-200">
          {match[9]}
        </em>,
      );
    } else if (match[10]) {
      const url = match[10];
      nodes.push(
        <a
          key={`u-${keyIdx++}`}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 break-all font-medium text-cyan-300 underline decoration-cyan-500/40 underline-offset-2 hover:text-cyan-200"
        >
          {url}
          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
        </a>,
      );
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
      <div className="flex items-center justify-between border-b border-slate-800/80 bg-slate-900/70 px-3 py-1.5 text-[11px] text-slate-400">
        <span className="font-mono uppercase">{lang || 'texto'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

type MdBlock =
  | { type: 'heading'; level: number; text: string; slug: string }
  | { type: 'hr' }
  | { type: 'code'; lang: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'p'; text: string };

function parseMarkdown(markdown: string): { blocks: MdBlock[]; headings: TocHeading[] } {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  const headings: TocHeading[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Ignora badges de imagem shields.io no topo para manter visual limpo
    if (/^!\[[^\]]*\]\(https:\/\/img\.shields\.io/.test(trimmed)) {
      i++;
      continue;
    }

    // Bloco de codigo ```
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Linha horizontal ---
    if (/^-{3,}$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Titulos #, ##, ###, ####
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      const slug = slugifyHeading(text);
      blocks.push({ type: 'heading', level, text, slug });
      if (level === 2 || level === 3) {
        headings.push({ level, text, slug });
      }
      i++;
      continue;
    }

    // Tabela GFM
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:-]+\|/.test(lines[i + 1].trim())) {
      const splitRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.trim());
      const headers = splitRow(trimmed);
      i += 2; // Pula cabecalho e separador
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Lista nao ordenada
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && (/^\s*[-*]\s+/.test(lines[i]) || /^\s{2,}\d+\.\s+/.test(lines[i]))) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, '').trim());
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Lista ordenada
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, '').trim());
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragrafo
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('|') &&
      !/^-{3,}$/.test(lines[i].trim()) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'p', text: paraLines.join(' ') });
  }

  return { blocks, headings };
}

export function TutorialPage() {
  const [markdown, setMarkdown] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    api
      .getReadmeDoc()
      .then((res) => setMarkdown(res.markdown))
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, []);

  const parsed = useMemo(() => parseMarkdown(markdown), [markdown]);

  // Rola automaticamente para a ancora (ex.: /tutorial#audiorelay) apos carregar o README
  useEffect(() => {
    if (loading || !markdown) return;
    const hash = decodeURIComponent(window.location.hash.replace(/^#/, ''));
    if (!hash) return;
    const target =
      document.getElementById(hash) ??
      document.querySelector(`[id*="${CSS.escape(hash.toLowerCase())}"]`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [loading, markdown]);

  const scrollToAudioRelay = () => {
    const el =
      document.getElementById('audiorelay') ??
      document.querySelector('[id*="audiorelay"]');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const filteredHeadings = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return parsed.headings;
    return parsed.headings.filter((h) => h.text.toLowerCase().includes(q));
  }, [filter, parsed.headings]);

  const fromMobile = new URLSearchParams(window.location.search).get('from') === 'mobile';

  return (
    <div className="min-h-dvh bg-slate-950 pb-14 text-slate-100">
      {/* Header fixo */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <a
              href={fromMobile ? '/mobile' : '/'}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Voltar ao Karaokê
            </a>
            <div className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-fuchsia-400" aria-hidden="true" />
              <div>
                <h1 className="text-sm font-bold text-white sm:text-base">
                  Tutorial Completo & Guia de Uso
                </h1>
                <p className="text-[11px] text-slate-400">
                  Documentação sincronizada com o README.md do projeto
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={scrollToAudioRelay}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <Smartphone className="h-4 w-4" aria-hidden="true" />
            Guia AudioRelay (Linux / Windows / macOS)
          </button>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-6 px-4 pt-6 lg:grid-cols-12">
        {/* Navegacao lateral (Sumario) */}
        <aside className="lg:col-span-4 xl:col-span-3">
          <div className="sticky top-20 space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4 backdrop-blur">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Filtrar seções do tutorial"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filtrar tópicos..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pr-3 pl-8 text-xs text-white placeholder:text-slate-500 focus:border-fuchsia-500 focus:outline-none"
              />
            </div>

            <nav aria-label="Sumário do tutorial" className="max-h-[68dvh] space-y-1 overflow-y-auto pr-1 text-xs">
              {filteredHeadings.map((h) => (
                <a
                  key={h.slug}
                  href={`#${h.slug}`}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(h.slug)?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className={`block rounded-lg px-2.5 py-1.5 transition hover:bg-slate-800 hover:text-white ${
                    h.level === 2
                      ? 'font-semibold text-slate-200'
                      : 'pl-5 text-[11px] text-slate-400'
                  } ${h.slug.includes('audiorelay') ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : ''}`}
                >
                  {h.text}
                </a>
              ))}
            </nav>
          </div>
        </aside>

        {/* Conteudo principal do README */}
        <main className="lg:col-span-8 xl:col-span-9">
          <article className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl sm:p-8">
            {loading && <p className="text-sm text-slate-400">Carregando tutorial...</p>}
            {error && (
              <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/15 p-4 text-sm text-red-200">
                Erro ao carregar documentação: {error}
              </div>
            )}

            {!loading &&
              !error &&
              parsed.blocks.map((block, idx) => {
                if (block.type === 'hr') {
                  return <hr key={idx} className="my-6 border-slate-800" />;
                }
                if (block.type === 'code') {
                  return <CodeBlock key={idx} code={block.code} lang={block.lang} />;
                }
                if (block.type === 'heading') {
                  const isAudioRelaySection = block.slug.includes('audiorelay');
                  const classes =
                    block.level === 1
                      ? 'mb-4 text-3xl font-extrabold tracking-tight text-white'
                      : block.level === 2
                        ? 'mt-8 mb-3 scroll-mt-24 border-b border-slate-800 pb-2 text-xl font-bold text-white'
                        : block.level === 3
                          ? `mt-6 mb-2 scroll-mt-24 text-lg font-bold ${
                              isAudioRelaySection ? 'text-emerald-300' : 'text-fuchsia-300'
                            }`
                          : 'mt-4 mb-1.5 scroll-mt-24 text-sm font-bold text-cyan-300';

                  const Tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4';
                  return (
                    <React.Fragment key={idx}>
                      {isAudioRelaySection && <div id="audiorelay" className="scroll-mt-24" />}
                      <Tag id={block.slug} className={classes}>
                        {renderInline(block.text)}
                      </Tag>
                    </React.Fragment>
                  );
                }
                if (block.type === 'table') {
                  return (
                    <div key={idx} className="my-4 overflow-x-auto rounded-xl border border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-800 bg-slate-950 text-slate-300">
                          <tr>
                            {block.headers.map((h, ci) => (
                              <th key={ci} className="px-3 py-2 font-semibold">
                                {renderInline(h)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70 bg-slate-900/50">
                          {block.rows.map((row, ri) => (
                            <tr key={ri}>
                              {row.map((cell, ci) => (
                                <td key={ci} className="px-3 py-2 text-slate-300">
                                  {renderInline(cell)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                }
                if (block.type === 'ul') {
                  return (
                    <ul key={idx} className="my-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-300">
                      {block.items.map((item, ii) => (
                        <li key={ii}>{renderInline(item)}</li>
                      ))}
                    </ul>
                  );
                }
                if (block.type === 'ol') {
                  return (
                    <ol key={idx} className="my-3 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-slate-300">
                      {block.items.map((item, ii) => (
                        <li key={ii}>{renderInline(item)}</li>
                      ))}
                    </ol>
                  );
                }
                return (
                  <p key={idx} className="my-3 text-sm leading-relaxed text-slate-300">
                    {renderInline(block.text)}
                  </p>
                );
              })}
          </article>
        </main>
      </div>
    </div>
  );
}
