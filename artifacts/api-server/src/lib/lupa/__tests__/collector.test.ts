/**
 * Coletor: classificação, limites, deduplicação, vínculo de retificações.
 * Usa FIXTURES CONTROLADAS (fictícias) — ver fixtures.ts.
 */
import { describe, expect, it } from "vitest";
import { MemoryStore, defaultSources } from "../store";
import { crawlSource, persistCrawl, runCollection } from "../collector/crawler";
import { classifyPage, extractFields, findEditalNumbers, inferStatus, parseHtml } from "../collector/parse";
import { isDocumentUrl, normalizeUrl } from "../collector/urls";
import { FIXTURE_PAGES, fixtureFetcher } from "./fixtures";

const BASE = "https://www.fap.df.gov.br";
const noSleep = async () => {};
const source = () => ({ ...defaultSources()[0], start_urls: [`${BASE}/editais/`] });

describe("URLs", () => {
  it("normaliza barra final, fragmento e rastreamento (evita ciclos e duplicatas)", () => {
    expect(normalizeUrl(`${BASE}/editais/edital-01-2026/?utm_source=x#topo`)).toBe(`${BASE}/editais/edital-01-2026`);
    expect(normalizeUrl("javascript:void(0)")).toBeNull();
  });

  it("reconhece PDFs diretos e URLs Liferay com UUID após .pdf", () => {
    expect(isDocumentUrl(`${BASE}/arquivos/edital-01-2026.pdf`)).toBe(true);
    expect(isDocumentUrl(`${BASE}/documents/10180/12345/edital-09-2026.pdf/a1b2c3d4-e5f6-7890-abcd-ef1234567890`)).toBe(true);
    expect(isDocumentUrl(`${BASE}/editais-fapdf-20261`)).toBe(false);
  });
});

describe("classificação", () => {
  it("página de categoria (vários editais) não é edital", () => {
    expect(classifyPage(parseHtml(`${BASE}/editais`, FIXTURE_PAGES[`${BASE}/editais`]))).toBe("categoria");
    expect(classifyPage(parseHtml(`${BASE}/editais/arquivo-2025`, FIXTURE_PAGES[`${BASE}/editais/arquivo-2025`]))).toBe("categoria");
  });
  it("página dedicada a um edital é oportunidade", () => {
    expect(classifyPage(parseHtml(`${BASE}/editais/edital-01-2026`, FIXTURE_PAGES[`${BASE}/editais/edital-01-2026`]))).toBe("oportunidade");
  });
  it("normaliza números de edital", () => {
    expect(findEditalNumbers("EDITAL N° 5/2026 e Chamada Pública nº 12-2025")).toEqual(["05/2026", "12/2025"]);
  });
});

describe("extração", () => {
  it("extrai campos com evidência e marca ausentes como pendentes", () => {
    const p = parseHtml(`${BASE}/editais/edital-01-2026`, FIXTURE_PAGES[`${BASE}/editais/edital-01-2026`]);
    const { fields, missing } = extractFields(p);
    expect(fields.objeto?.evidence).toMatch(/inteligência artificial/);
    expect(fields.objeto?.source_url).toBe(`${BASE}/editais/edital-01-2026`);
    expect(fields.areas?.value).toContain("aprendizado de máquina");
    expect(fields.elegibilidade?.[0].evidence).toMatch(/título de doutor/);
    expect(fields.valores?.[0].evidence).toMatch(/R\$ 150\.000/);
    expect(fields.restricoes?.[0].evidence).toMatch(/vedada/);
    expect(fields.datas?.some((d) => d.iso === "2099-06-30" && d.label === "inscrições")).toBe(true);
    expect(fields.documentos?.[0].evidence).toMatch(/currículo Lattes/);
    // Lista de links (anexos, "Voltar") não vira documento exigido
    expect(fields.documentos?.some((d) => /Voltar|Retificação/.test(d.evidence))).toBe(false);
    expect(fields.criterios_avaliacao?.[0].evidence).toMatch(/mérito científico/);
    expect(fields.canal_inscricao?.[0].evidence).toMatch(/sistema SEI/);
    expect(fields.contrapartidas?.[0].evidence).toMatch(/10%/);
    expect(missing).toEqual([]);
    expect(inferStatus(fields, p.text, new Date("2026-11-20"))).toBe("aberta");
  });
  it("informação insuficiente: campos ausentes listados, situação desconhecida", () => {
    const p = parseHtml(`${BASE}/editais/edital-02-2026`, FIXTURE_PAGES[`${BASE}/editais/edital-02-2026`]);
    const { fields, missing } = extractFields(p);
    expect(missing).toEqual(expect.arrayContaining(["elegibilidade", "valores", "datas"]));
    expect(inferStatus(fields, p.text)).toBe("desconhecida");
  });
});

describe("situação da chamada", () => {
  const f = { datas: [{ label: "inscrições", value: "", evidence: "", source_url: "", iso: "2099-01-01" }] };
  it("suspensão/cancelamento exigem frase sobre o edital", () => {
    expect(inferStatus(f, "O Edital nº 01/2026 foi suspenso por decisão judicial.")).toBe("suspensa");
    expect(inferStatus(f, "Fica tornado público o cancelamento do edital.")).toBe("cancelada");
  });
  it("palavra solta não muda a situação; retificação/prorrogação são eventos", () => {
    expect(inferStatus(f, "Pagamentos suspensos no feriado. Inscrições cancelam a anterior.")).toBe("aberta");
    expect(inferStatus(f, "1ª Retificação do edital. Prorrogação do prazo de inscrições.")).toBe("aberta");
  });
});

describe("editais em abas (formato da FAPDF em 2026)", () => {
  // Estrutura copiada de fap.df.gov.br/editais-fapdf-20261 em 24/12/2026; textos resumidos
  const tab = (id: string, title: string, body: string) =>
    `<button role="tab" aria-controls="${id}"><span> ${title} </span></button><div class="collapse" id="${id}" role="tabpanel"><div class="panel-body">${body}</div></div>`;
  const pdf = (slug: string, text: string) => `<p><a href="/documents/d/fap/${slug}">${text}</a></p>`;
  const HTML = `<html><body><main><h2>Editais FAPDF 2026</h2><div role="tablist">
    ${tab("a", "EDITAIS 01, 02 e 03 - PROGRAMA DE DIFUSÃO", `<div role="tablist">${tab("a1", "EDITAL 01/2026 – FAPDF PUBLICA", pdf("edital-n-01-2026-fapdf-publica-pdf", "EDITAL 01/2026 FAPDF PUBLICA") + pdf("extrato_de_retificacao_edital_01_2026-pdf-1", "Extrato da 1ª Retificação do Edital 01/2026"))}</div>`)}
    ${tab("b", "EDITAL 07/2026 - PROGRAMA FAPDF LEARNING", `<div role="tablist">${tab("b1", "EDITAL 07/2026 - PROGRAMA FAPDF LEARNING", pdf("edital-07-pdf", "Edital 07/2026"))}${tab("b2", "CHAMADA PÚBLICA 01/2026 - BIO LEARNING", pdf("chamada-01-pdf", "Chamada Pública 01/2026"))}</div>`)}
    ${tab("c", "EDITAL DE CHAMAMENTO PÚBLICO nº 10/2026 Convênio", pdf("chamamento-10-pdf", "Edital"))}
    ${tab("d", "CHAMADA CNPq/CAPES/FAPDF Nº 13/2026 - PROFIX", pdf("chamada-13-pdf", "Chamada"))}
  </div></main></body></html>`;
  const newStore = async () => {
    const store = new MemoryStore();
    await store.updateSource("fapdf", { start_urls: [`${BASE}/editais-fapdf-20261`] });
    return store;
  };
  const pages = { [`${BASE}/editais-fapdf-20261`]: HTML };

  it("cadastra cada aba uma vez, sem juntar edital e chamada de mesmo número nem baixar PDF como página", async () => {
    const store = await newStore();
    const { fetcher, calls } = fixtureFetcher(pages);
    const run = await runCollection(store, "fapdf", { fetcher, sleep: noSleep, trigger: "manual", triggeredBy: null });
    const all = await store.listOpportunities();
    expect(all.map((o) => o.title).sort()).toEqual([
      "CHAMADA CNPq/CAPES/FAPDF Nº 13/2026 - PROFIX",
      "CHAMADA PÚBLICA 01/2026 - BIO LEARNING",
      "EDITAL 01/2026 – FAPDF PUBLICA",
      "EDITAL 07/2026 - PROGRAMA FAPDF LEARNING",
      "EDITAL DE CHAMAMENTO PÚBLICO nº 10/2026 Convênio",
    ]);
    expect(calls.length).toBe(1);
    expect(run.status).toBe("succeeded");
    const bio = all.find((o) => o.title.includes("BIO"))!;
    expect(bio.edital_number).toBe("01/2026");
    expect(bio.documents.map((d) => d.kind)).toEqual(["edital"]); // a retificação do Edital 01 não é dela
    expect(all.find((o) => o.title.includes("PUBLICA"))!.documents.map((d) => d.kind).sort()).toEqual(["edital", "retificacao"]);
  });

  it("segunda coleta não duplica", async () => {
    const store = await newStore();
    for (let i = 0; i < 2; i++) await runCollection(store, "fapdf", { fetcher: fixtureFetcher(pages).fetcher, sleep: noSleep, trigger: "manual", triggeredBy: null });
    expect((await store.listOpportunities()).length).toBe(5);
    expect(store.versions.length).toBe(5);
  });
});

describe("coleta", () => {
  it("só cadastra editais individuais, sem categorias, sem sair do domínio, sem baixar PDFs", async () => {
    const store = new MemoryStore();
    const { fetcher, calls } = fixtureFetcher();
    const run = await runCollection(store, "fapdf", { fetcher, sleep: noSleep, trigger: "manual", triggeredBy: "admin-1" });
    const titles = (await store.listOpportunities()).map((o) => o.edital_number).sort();
    expect(titles).toEqual(["01/2026", "02/2026", "03/2026"]);
    expect(run.status).toBe("succeeded");
    expect(run.stats.categorias).toBeGreaterThanOrEqual(2);
    expect(calls.some((c) => c.includes("outro-site.example"))).toBe(false);
    expect(calls.some((c) => c.endsWith(".pdf") || c.endsWith(".docx"))).toBe(false);
    // utm_ removido: a mesma página não é visitada duas vezes
    expect(calls.filter((c) => c.includes("edital-01-2026") && !c.endsWith(".pdf")).length).toBe(1);
  });

  it("reexecução não duplica e não cria versão nova sem mudança", async () => {
    const store = new MemoryStore();
    const { fetcher } = fixtureFetcher();
    await runCollection(store, "fapdf", { fetcher, sleep: noSleep, trigger: "manual", triggeredBy: null });
    const second = await runCollection(store, "fapdf", { fetcher, sleep: noSleep, trigger: "manual", triggeredBy: null });
    expect((await store.listOpportunities()).length).toBe(3);
    expect(second.stats.criadas).toBe(0);
    expect(second.stats.inalteradas).toBe(3);
    expect(store.versions.length).toBe(3);
  });

  it("mudança no edital gera nova versão e volta para revisão", async () => {
    const store = new MemoryStore();
    const pages = { ...FIXTURE_PAGES };
    await runCollection(store, "fapdf", { fetcher: fixtureFetcher(pages).fetcher, sleep: noSleep, trigger: "manual", triggeredBy: null });
    const before = (await store.listOpportunities()).find((o) => o.edital_number === "01/2026")!;
    await store.reviewOpportunity(before.id, "revisado", "admin-1");
    pages[`${BASE}/editais/edital-01-2026`] = pages[`${BASE}/editais/edital-01-2026`].replace("R$ 150.000,00", "R$ 180.000,00");
    const run = await runCollection(store, "fapdf", { fetcher: fixtureFetcher(pages).fetcher, sleep: noSleep, trigger: "manual", triggeredBy: null });
    const after = (await store.getOpportunity(before.id))!;
    expect(run.stats.atualizadas).toBe(1);
    expect(after.version).toBe(2);
    expect(after.review_status).toBe("pendente");
  });

  it("retificações: vincula a da própria página e a solta que cita o mesmo número; ignora a genérica", async () => {
    const store = new MemoryStore();
    const run = await runCollection(store, "fapdf", { fetcher: fixtureFetcher().fetcher, sleep: noSleep, trigger: "manual", triggeredBy: null });
    const all = await store.listOpportunities();
    const e1 = all.find((o) => o.edital_number === "01/2026")!;
    const e2 = all.find((o) => o.edital_number === "02/2026")!;
    const e3 = all.find((o) => o.edital_number === "03/2026")!;
    expect(e1.documents.filter((d) => d.kind === "retificacao").map((d) => d.url)).toEqual([`${BASE}/arquivos/retificacao-01-edital-01-2026.pdf`]);
    expect(e1.documents.find((d) => d.url.endsWith(".docx"))?.kind).toBe("anexo");
    expect(e1.documents.find((d) => d.url.endsWith("edital-01-2026.pdf"))?.kind).toBe("edital");
    expect(e2.documents.filter((d) => d.kind === "retificacao").map((d) => d.url)).toEqual([`${BASE}/arquivos/retificacao-edital-02-2026.pdf`]);
    expect(e3.documents.some((d) => d.kind === "retificacao")).toBe(false);
    // "Retificação" genérica (sem número) e a palavra no menu/rodapé não viram vínculo
    expect(all.flatMap((o) => o.documents).some((d) => d.url.endsWith("retificacao-geral.pdf"))).toBe(false);
    expect(run.stats.retificacoes_sem_vinculo).toBe(1);
    // Evento separado da situação
    expect(e1.events.map((e) => e.kind)).toContain("retificacao");
    expect(e1.status).toBe("aberta");
    expect(e3.status).toBe("encerrada");
  });

  it("respeita limite de páginas e registra execução parcial", async () => {
    const store = new MemoryStore();
    await store.updateSource("fapdf", { max_pages: 2 });
    const run = await runCollection(store, "fapdf", { fetcher: fixtureFetcher().fetcher, sleep: noSleep, trigger: "manual", triggeredBy: null });
    expect(run.status).toBe("partial");
    expect(run.stats.paginas).toBe(2);
    expect(run.stats.limite_atingido).toBe(1);
  });

  it("respeita profundidade e intervalo entre requisições", async () => {
    const delays: number[] = [];
    const crawl = await crawlSource({ ...source(), max_depth: 0 }, { fetcher: fixtureFetcher().fetcher, sleep: async (ms) => void delays.push(ms) });
    expect(crawl.pagesFetched).toBe(1);
    const crawl2 = await crawlSource(source(), { fetcher: fixtureFetcher().fetcher, sleep: async (ms) => void delays.push(ms) });
    expect(delays.every((d) => d === source().request_delay_ms)).toBe(true);
    expect(crawl2.pagesFetched).toBeGreaterThan(1);
  });

  it("falhas ficam registradas e a execução não quebra", async () => {
    const store = new MemoryStore();
    const failing = async (url: string) => {
      if (url.endsWith("edital-02-2026")) throw new Error("timeout");
      return fixtureFetcher().fetcher(url);
    };
    const run = await runCollection(store, "fapdf", { fetcher: failing, sleep: noSleep, trigger: "manual", triggeredBy: null });
    expect(run.status).toBe("partial");
    expect(run.errors.some((e) => e.url.endsWith("edital-02-2026") && e.message === "timeout")).toBe(true);
    expect((await store.listOpportunities()).length).toBe(2);
  });

  it("impede execução concorrente da mesma fonte", async () => {
    const store = new MemoryStore();
    await store.startRun("fapdf", "manual", "admin-1");
    await expect(runCollection(store, "fapdf", { fetcher: fixtureFetcher().fetcher, sleep: noSleep, trigger: "hermes", triggeredBy: null })).rejects.toThrow(
      /em andamento/,
    );
  });

  it("persistCrawl é idempotente para a mesma coleta", async () => {
    const store = new MemoryStore();
    const crawl = await crawlSource(source(), { fetcher: fixtureFetcher().fetcher, sleep: noSleep });
    await persistCrawl(store, source(), crawl);
    const stats = await persistCrawl(store, source(), crawl);
    expect(stats.criadas).toBe(0);
    expect((await store.listOpportunities()).length).toBe(3);
  });

  it("ignora links de menu/rodapé na fila BFS e coleta editais listados via PDFs Liferay em página agregadora", async () => {
    const liferayEdital = `${BASE}/documents/10180/99/edital-09-2026.pdf/a1b2c3d4-e5f6-7890-abcd-ef1234567890`;
    const liferayRet = `${BASE}/documents/10180/99/retificacao-01-edital-09-2026.pdf/f0e1d2c3-b4a5-6789-0123-456789abcdef`;
    const pages: Record<string, string> = {
      [`${BASE}/editais-fapdf-20261`]: `<!doctype html><html><head><title>Editais 2026 — FAPDF</title></head><body>
        <header><h1>FAPDF</h1><nav><a href="${BASE}/institucional">Institucional</a><a href="${BASE}/noticias">Notícias</a></nav></header>
        <main>
          <h1>Editais FAPDF 2026</h1>
          <ul>
            <li><a href="${liferayEdital}">Edital nº 09/2026 – Apoio à Pesquisa UnDF</a></li>
            <li><a href="${liferayRet}">1ª Retificação do Edital nº 09/2026</a></li>
          </ul>
        </main>
        <footer><a href="${BASE}/ouvidoria">Ouvidoria</a></footer>
      </body></html>`,
    };
    const store = new MemoryStore();
    await store.updateSource("fapdf", { start_urls: [`${BASE}/editais-fapdf-20261`] });
    const { fetcher, calls } = fixtureFetcher(pages);
    const run = await runCollection(store, "fapdf", { fetcher, sleep: noSleep, trigger: "manual", triggeredBy: null });
    expect(calls).toEqual([`${BASE}/editais-fapdf-20261`]);
    expect(run.status).toBe("succeeded");
    const opps = await store.listOpportunities();
    expect(opps).toHaveLength(1);
    expect(opps[0].edital_number).toBe("09/2026");
    expect(opps[0].canonical_url).toBe(liferayEdital);
    expect(opps[0].documents.map((d) => d.kind).sort()).toEqual(["edital", "retificacao"]);
  });
});
