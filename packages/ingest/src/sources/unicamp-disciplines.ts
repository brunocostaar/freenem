type Range = readonly [first: number, last: number, subject: string];

// Comvest Simulado OnLine, Vestibular Unicamp, 1ª fase, caderno Q:
// https://www.comvest.unicamp.br/SimuladoOnLine/BackEnd/MontarVestibular.php
// Apenas questões com uma disciplina; numeração conferida com o gabarito Q de cada edição.
const RANGES: Partial<Record<number, readonly Range[]>> = {
  2017: [
    [1, 7, 'Português'],
    [8, 13, 'Literatura'],
    [14, 27, 'Matemática'],
    [39, 47, 'Biologia'],
    [48, 56, 'História'],
    [57, 65, 'Física'],
    [66, 74, 'Geografia'],
    [75, 83, 'Química'],
  ],
  2020: [
    [11, 19, 'Biologia'],
    [21, 29, 'Geografia'],
    [32, 44, 'Matemática'],
    [45, 53, 'Química'],
    [57, 63, 'Literatura'],
    [64, 69, 'Português'],
    [70, 78, 'Física'],
    [82, 90, 'História'],
  ],
  2022: [
    [1, 6, 'Literatura'],
    [7, 12, 'Português'],
    [13, 24, 'Matemática'],
    [33, 40, 'Química'],
    [41, 48, 'Geografia'],
    [49, 56, 'História'],
    [57, 64, 'Física'],
    [65, 72, 'Biologia'],
  ],
  2024: [
    [1, 6, 'Português'],
    [7, 12, 'Literatura'],
    [13, 19, 'História'],
    [20, 26, 'Química'],
    [27, 33, 'Geografia'],
    [34, 40, 'Física'],
    [41, 47, 'Biologia'],
    [48, 50, 'Sociologia'],
    [51, 53, 'Filosofia'],
    [54, 65, 'Matemática'],
  ],
  2026: [
    [8, 14, 'Física'],
    [15, 21, 'Geografia'],
    [22, 24, 'Sociologia'],
    [25, 27, 'Filosofia'],
    [28, 34, 'História'],
    [35, 41, 'Biologia'],
    [42, 53, 'Matemática'],
    [54, 59, 'Português'],
    [60, 65, 'Literatura'],
    [66, 72, 'Química'],
  ],
};

export function unicampBookletSubject(year: number, number: number): string | undefined {
  return RANGES[year]?.find(([first, last]) => number >= first && number <= last)?.[2];
}
