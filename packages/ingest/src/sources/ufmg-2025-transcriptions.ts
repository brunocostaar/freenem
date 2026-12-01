import type { ExtractedQuestion, Letter } from '../index.js';

const BOOKLET = '2ff337dddb9ceec9b84acd8e1ab2354ad3da585e16f2a85a39ebb86c7261ec5c';

const transcriptions = new Map([
  [
    19,
    {
      statement: [
        String.raw`Considere a função afim $f:\mathbb{R}\rightarrow\mathbb{R}$, em que $f\left(\frac12\right)=\frac{17}{30}$ e $f(3)=\frac75$.`,
        String.raw`Sobre a função $f$, é **correto** afirmar que`,
      ].join('\n\n'),
      alternatives: [
        String.raw`o gráfico da função intercepta o eixo $x$ no ponto $\left(-\frac65,0\right)$.`,
        'o coeficiente angular é 5.',
        String.raw`$f(6)=\frac{14}{5}$.`,
        String.raw`o gráfico da função intercepta o eixo $y$ em $\left(0,-\frac25\right)$.`,
      ],
    },
  ],
  [
    20,
    {
      statement: [
        'Duas partículas partem da mesma origem simultaneamente, no instante $t=0$. A partícula 1 tem sua posição determinada pela função horária',
        '$$',
        String.raw`P_1(t)=\begin{cases}t^2+2t,&0\le t\le 3,\\-t^2+10t,&3<t\le 6\end{cases}`,
        '$$',
        'e a partícula 2 pela função horária $P_2(t)=6t$.',
        '',
        'Sabendo que a partícula 1 fica à frente da partícula 2 num determinado instante $t$ se $P_1(t)>P_2(t)$, é **correto** afirmar que a partícula 1 fica à frente da partícula 2 no intervalo:',
      ].join('\n'),
      alternatives: [String.raw`$0\le t\le 6$`, '$0<t<4$', '$3<t<4$', String.raw`$4<t\le 6$`],
    },
  ],
]);

const LETTERS = ['A', 'B', 'C', 'D'] as const satisfies readonly Letter[];

export function recoverUfmg2025(booklet: string, question: ExtractedQuestion): ExtractedQuestion {
  const verified =
    booklet === BOOKLET && !question.language ? transcriptions.get(question.number) : undefined;
  if (!verified) return question;
  return {
    ...question,
    statement: verified.statement,
    alternatives: LETTERS.map((letter, i) => ({ letter, text: verified.alternatives[i]! })),
    warnings: question.warnings?.filter(
      (warning) =>
        warning !== 'fórmula/símbolos: equação com termos ausentes' &&
        warning !== 'fórmula/símbolos: representação pode estar incompleta',
    ),
  };
}
