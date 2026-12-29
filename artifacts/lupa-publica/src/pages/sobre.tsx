/**
 * @file pages/sobre.tsx
 * @description O que é o LUPA, quem faz, princípios e estado atual — sem promessas que não se sustentam.
 */
import { ContentPage, ContentSection, NextActions, TermList } from "@/components/lupa/ContentPage";

export default function Sobre() {
  return (
    <ContentPage
      eyebrow="Sobre"
      title="O que é o LUPA Digital"
      description="Um projeto do NIASci/UnDF para que encontrar uma oportunidade, entender se ela serve para você e saber como seguir seja mais simples."
    >
      <ContentSection id="autoria" title="Quem criou">
        <p>
          O LUPA Digital foi idealizado e criado por <strong>Jasmine De Sá Araujo</strong>, autora do projeto, no âmbito do NIASci/UnDF.
        </p>
      </ContentSection>

      <ContentSection id="missao" title="Para que existe">
        <p>
          Editais decidem quem acessa bolsas, financiamento de pesquisa, vagas e programas públicos. Eles costumam ser longos, técnicos e espalhados por vários
          sites. O LUPA ajuda a ler esses documentos em linguagem simples, mostrando de onde veio cada informação, e organiza o trabalho de quem quer participar.
        </p>
        <p>
          O LUPA Digital nasceu no NIASci/UnDF, mas é aberto para <strong>todas as pessoas</strong> — estudantes, docentes, pesquisadores, servidores, quem presta concursos ou seleções e qualquer cidadão. O catálogo automatizado começa pela FAPDF, e a análise em{" "}
          <a href="/testar" className="font-semibold text-lens underline">Analisar um edital</a> funciona com qualquer edital público.
        </p>
      </ContentSection>

      <ContentSection id="principios" title="Como trabalhamos">
        <TermList
          items={[
            { t: "O documento oficial manda", d: "Toda data, valor ou requisito mostra o trecho de origem. O que não está no texto aparece como “não encontrado”." },
            { t: "Sem resultado inventado", d: "Quando a IA falha, a tela diz que o resultado é parcial ou de contingência, em vez de fingir que deu certo." },
            { t: "Linguagem simples", d: "Explicamos sem mudar o sentido. Termos difíceis têm glossário." },
            { t: "Seus dados, sob seu controle", d: "Perfil opcional, cópia e exclusão dos dados em Configurações, links compartilhados revogáveis." },
            { t: "Decisão é sua", d: "Recomendações e conferências apoiam; não aprovam nem inscrevem ninguém." },
            { t: "Acessível para mais gente", d: "Meta técnica WCAG 2.2 AA, funcionamento no celular e por teclado." },
          ]}
        />
      </ContentSection>

      <ContentSection id="estado" title="Em que ponto estamos" tone="tint">
        <p>
          O LUPA está em desenvolvimento contínuo. A análise de editais funciona em produção; catálogo, recomendações e “Quero participar” seguem sendo expandidos para mais fontes e perfis. Integrações diretas com Hermes e eLattes ainda não estão ativas.
        </p>
      </ContentSection>

      <NextActions />
    </ContentPage>
  );
}
